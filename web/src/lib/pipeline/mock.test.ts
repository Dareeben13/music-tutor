import { describe, expect, test } from '@rstest/core';
import { memoryStorage } from '../../test/memoryStorage';
import { MockAuthClient } from '../auth/mock';
import { MockLibraryStore } from '../library/mock';
import type { Durations } from './machine';
import { FOUR_PARTS_MIX, MockPipelineClient } from './mock';
import { stageOf } from './types';

const D: Durations = { extract: 1_000, separate: 4_000, transcribe: 2_000, arrange: 1_000 };

function setup() {
  let t = Date.UTC(2026, 11, 16, 15);
  const storage = memoryStorage();
  const auth = new MockAuthClient({ storage });
  auth.devSignIn('sam@example.com', true);
  const now = () => t;
  const library = new MockLibraryStore({ storage, auth, now });
  library.devReplace([]);
  const make = () => new MockPipelineClient({ storage, auth, library, now, durations: D, uploadMs: () => 10, autoTick: false });
  const client = make();
  return { client, library, storage, auth, make, advance: (ms: number) => (t += ms), now };
}

const clip = (name = 'solo.mp4') => new File([new Uint8Array(8)], name, { type: '' });
function sized(name: string, size: number) {
  const f = clip(name);
  Object.defineProperty(f, 'size', { value: size });
  return f;
}

const last = <T,>(xs: T[]): T => xs[xs.length - 1];

describe('MockPipelineClient', () => {
  test('an upload reports progress and creates a job that is extracting', async () => {
    const { client } = setup();
    const seen: number[] = [];
    const job = await client.createJob(sized('ig_solo.mp4', 13_000_000), { onProgress: (f) => seen.push(f) });
    expect(seen[0]).toBe(0);
    expect(last(seen)).toBe(1);
    expect(job.title).toBe('ig_solo.mp4');
    expect(job.kind).toBe('video');
    expect(job.status).toBe('running');
    expect(stageOf(job, 'upload').status).toBe('done');
    expect(stageOf(job, 'extract').status).toBe('active');
    expect(await client.getJob(job.id)).toEqual(job);
  });

  test('a cancelled upload rejects and makes no job', async () => {
    const { client, library } = setup();
    const slow = new MockPipelineClient({ ...{ storage: memoryStorage(), auth: { getSession: () => ({ email: 'a@b.co', onboarded: true }) } }, uploadMs: () => 1_000, autoTick: false });
    const ctrl = new AbortController();
    const p = slow.createJob(sized('a.mp4', 1000), { signal: ctrl.signal });
    ctrl.abort();
    await expect(p).rejects.toMatchObject({ name: 'AbortError' });
    expect(await library.list()).toEqual([]);
    // The same refusal the real client gives, so the screen shows the same
    // words whichever one it is talking to.
    await expect(client.createJob(sized('notes.pdf', 1000))).rejects.toMatchObject({
      name: 'ClipRejected',
      problem: 'type',
    });
  });

  test('each read sees the job further along, and the Library follows it', async () => {
    const { client, library, advance } = setup();
    const job = await client.createJob(sized('gig.mov', 5_000_000));

    client.tick();
    expect((await library.get(job.id))?.status).toBe('processing');
    expect(await library.get(job.id)).toMatchObject({ stage: 'audio', title: 'gig.mov' });

    advance(2_000);
    client.tick();
    const splitting = await client.getJob(job.id);
    expect(splitting!.stages.find((s) => s.id === 'separate')!.status).toBe('active');
    expect(await library.get(job.id)).toMatchObject({ status: 'processing', stage: 'separating' });

    advance(4_000);
    client.tick();
    expect((await client.getJob(job.id))!.status).toBe('needs-pick');
    const ready = await library.get(job.id);
    expect(ready?.status).toBe('ready');
    // Vocals came back near-silent, so the card counts four parts.
    expect(ready?.status === 'ready' && ready.parts.map((p) => p.name)).toEqual(['Guitar', 'Bass', 'Keys and pads', 'Drums']);

    const stems = await client.listStems(job.id);
    expect(stems.map((s) => s.source)).toEqual(['guitar', 'bass', 'other', 'vocals', 'drums']);
    await client.pickStem(job.id, 'bass');
    expect((await client.getJob(job.id))!.pickedStemId).toBe('bass');
    expect(await library.get(job.id)).toMatchObject({ status: 'processing', stage: 'notes' });

    advance(3_001);
    client.tick();
    expect((await client.getJob(job.id))!.status).toBe('ready');
    expect(await library.get(job.id)).toMatchObject({ status: 'in-progress', part: { name: 'Bass line, on guitar', instrument: 'bass' }, phrasesCleared: 0 });

    // Nothing left to move: the loop that keeps the Library fed stops itself.
    advance(1_000);
    client.tick();
    expect((await client.getJob(job.id))!.status).toBe('ready');
  });

  test('told to fail, it stops at that stage; a retry carries on', async () => {
    const { client, library, advance } = setup();
    client.devFailNext('separate', 0.41);
    const job = await client.createJob(sized('gig.mov', 5_000_000));
    advance(10_000);
    let now = (await client.getJob(job.id))!;
    expect(now.failedStage).toBe('separate');
    expect(stageOf(now, 'separate').percent).toBe(41);
    client.tick();
    expect(await library.get(job.id)).toMatchObject({ status: 'processing', stage: 'separating', failed: true });

    await client.retryStage(job.id, 'separate');
    now = (await client.getJob(job.id))!;
    expect(now.status).toBe('running');
    expect((await library.get(job.id)) as object).not.toHaveProperty('failed');
    advance(4_000);
    expect((await client.getJob(job.id))!.status).toBe('needs-pick');
    // The plan was used up: the next upload runs clean.
    const next = await client.createJob(sized('b.mov', 5_000_000));
    advance(10_000);
    expect((await client.getJob(next.id))!.status).toBe('needs-pick');
  });

  test('jobs keep going while nobody watches, and survive a reload', async () => {
    const { client, make, advance } = setup();
    const job = await client.createJob(sized('a.mp4', 1000));
    advance(60_000);
    const again = make();
    expect((await again.getJob(job.id))!.status).toBe('needs-pick');
  });

  test('each learner sees only their own jobs', async () => {
    const { client, auth } = setup();
    const job = await client.createJob(sized('a.mp4', 1000));
    auth.devSignIn('ada@example.com', true);
    expect(await client.getJob(job.id)).toBeNull();
  });

  test('stems play as generated WAV audio', async () => {
    const { client, advance } = setup();
    const created: string[] = [];
    const original = URL.createObjectURL;
    URL.createObjectURL = (b: Blob) => {
      created.push(b.type);
      return `blob:${created.length}`;
    };
    try {
      const job = await client.createJob(sized('a.mp4', 1000));
      advance(10_000);
      const url = await client.stemAudioUrl(job.id, 'guitar');
      expect(url).toBe('blob:1');
      expect(await client.stemAudioUrl(job.id, 'guitar')).toBe(url); // cached
      expect(created).toEqual(['audio/wav']);
      await expect(client.stemAudioUrl(job.id, 'piano')).rejects.toThrow();
    } finally {
      URL.createObjectURL = original;
    }
  });

  test('a Library sample clip gets a job at the same point', async () => {
    const { client, library } = setup();
    library.devReplace(library.devSamples());
    const hall = (await client.getJob('live-hall'))!;
    expect(hall.title).toBe('live_at_the_hall.webm');
    expect(stageOf(hall, 'separate')).toMatchObject({ status: 'active', percent: 35 });
    const coffee = (await client.getJob('coffee-shop'))!;
    expect(coffee.status).toBe('needs-pick');
    expect((await client.listStems('coffee-shop')).map((s) => s.name)).toEqual(['Guitar', 'Bass', 'Keys and pads']);
    expect(await client.getJob('ig-solo')).toBeNull();
  });

  test('dev jobs are frozen at a state and can carry a given mix', async () => {
    const { client, advance } = setup();
    const job = client.devCreate({ stage: 'pick' }, { mix: FOUR_PARTS_MIX });
    advance(3_600_000);
    expect((await client.getJob(job.id))!.status).toBe('needs-pick');
    expect((await client.listStems(job.id)).map((s) => s.source)).toEqual(['guitar', 'bass', 'other', 'drums']);
  });
});
