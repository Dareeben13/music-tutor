import { describe, expect, test } from '@rstest/core';
import type { SupabaseClient } from '@supabase/supabase-js';
import type { KyInstance } from 'ky';
import { ApiError } from '../api';
import { ClipRejected } from '../upload/validateClip';
import { LivePipelineClient } from './live';
import type { JobRow } from './fromRow';
import { UploadFailed, type uploadFile } from './uploadFile';

const JOB = '11111111-2222-3333-4444-555555555555';
const PATH = `${JOB}/${JOB}/source.mp4`;
const UPLOAD_URL = `https://project.supabase.co/storage/v1/object/upload/sign/media/${PATH}?token=tk-1`;

/** A File that reports a size without holding that many bytes. */
function clip(name = 'solo.mp4', size = 12_000_000, type = 'video/mp4'): File {
  const file = new File([new Uint8Array(8)], name, { type });
  Object.defineProperty(file, 'size', { value: size });
  return file;
}

function jobRow(overrides: Partial<JobRow> = {}): JobRow {
  return {
    id: JOB,
    status: 'extracting',
    title: 'solo.mp4',
    source_path: PATH,
    audio_path: null,
    stem_paths: null,
    picked_stem: null,
    transcription: null,
    arrangement: null,
    error: null,
    duration_sec: null,
    size_bytes: '12000000',
    created_at: '2026-12-22T11:59:00.000Z',
    updated_at: '2026-12-22T12:00:00.000Z',
    ...overrides,
  };
}

/** A job the separator has finished with, as the row records it. */
function separated(): Partial<JobRow> {
  return {
    status: 'awaiting_pick',
    audio_path: `${JOB}/${JOB}/audio.wav`,
    duration_sec: '48.00',
    stem_paths: {
      guitar: { path: `${JOB}/${JOB}/stems/guitar.wav`, rms_db: -14.2, waveform: [1, 0.5] },
      bass: { path: `${JOB}/${JOB}/stems/bass.wav`, rms_db: -22.8, waveform: [0.3, 0.2] },
      drums: { path: `${JOB}/${JOB}/stems/drums.wav`, rms_db: -18.1, waveform: [0.6, 0.6] },
    },
  };
}

type Call = { path: string; body: unknown };

function setup({
  row = jobRow(),
  rowError = null as { message: string } | null,
  apiError = null as unknown,
  uploadError = null as unknown,
  duration = 48 as number | null,
  signedUrl = 'https://signed.example/guitar.wav',
} = {}) {
  const calls: Call[] = [];
  const uploads: Parameters<typeof uploadFile>[0][] = [];
  const updates: Record<string, unknown>[] = [];
  const signed: string[] = [];

  const api = {
    post(path: string, options: { json: unknown }) {
      calls.push({ path, body: options.json });
      return {
        json: async () => {
          if (apiError) throw apiError;
          return { job_id: JOB, upload_url: UPLOAD_URL, min_seconds: 5, max_seconds: 300 };
        },
      };
    },
  } as unknown as KyInstance;

  const supabase = {
    from() {
      return {
        select: () => ({ eq: () => ({ maybeSingle: async () => ({ data: row, error: rowError }) }) }),
        update: (fields: Record<string, unknown>) => {
          updates.push(fields);
          return { eq: async () => ({ error: rowError }) };
        },
      };
    },
    storage: {
      from: () => ({
        createSignedUrl: async (path: string) => {
          signed.push(path);
          return { data: signedUrl ? { signedUrl } : null, error: signedUrl ? null : { message: 'nope' } };
        },
      }),
    },
  } as unknown as SupabaseClient;

  const client = new LivePipelineClient({
    api,
    supabase,
    probeDuration: async () => duration,
    upload: async (args) => {
      uploads.push(args);
      if (uploadError) throw uploadError;
      args.onProgress?.(1);
    },
    now: () => Date.parse('2026-12-22T12:00:00.000Z'),
  });

  return { client, calls, uploads, updates, signed };
}

describe('starting a job', () => {
  test('it opens the job, uploads, then starts it, in that order', async () => {
    const { client, calls, uploads } = setup();
    await client.createJob(clip());

    expect(calls.map((c) => c.path)).toEqual(['create_job', 'start_job']);
    expect(calls[0].body).toEqual({ filename: 'solo.mp4', size_bytes: 12_000_000 });
    expect(calls[1].body).toEqual({ job_id: JOB });
    expect(uploads).toHaveLength(1);
  });

  test('the file goes to the signed url create_job handed back', async () => {
    // The browser neither invents a path nor signs anything. create_job picked
    // both, which is what keeps the upload inside the folder the storage
    // policies will let its owner read back.
    const { client, uploads } = setup();
    await client.createJob(clip());
    expect(uploads[0].url).toBe(UPLOAD_URL);
    // Nothing on the upload carries a session token any more. That is the
    // point: storage checks a bearer only once the body is in, and a long
    // upload outlives the token that started it.
    expect(Object.keys(uploads[0])).not.toContain('accessToken');
  });

  test('progress is passed through to the caller', async () => {
    const { client } = setup();
    const seen: number[] = [];
    await client.createJob(clip(), { onProgress: (f) => seen.push(f) });
    expect(seen).toEqual([1]);
  });

  test('a clip we cannot read is refused before any request', async () => {
    const { client, calls } = setup();
    await expect(client.createJob(clip('tab.pdf', 1_000, 'application/pdf'))).rejects.toThrow(ClipRejected);
    expect(calls).toEqual([]);
  });

  test('a clip over the size limit is refused before any request', async () => {
    const { client, calls } = setup();
    await expect(client.createJob(clip('huge.mp4', 900 * 1024 * 1024))).rejects.toThrow(ClipRejected);
    expect(calls).toEqual([]);
  });

  test('a clip too long is refused before the upload, not after it', async () => {
    // The whole point of reading the length here. The pipeline would refuse
    // this too, but only once the bytes had already been paid for.
    const { client, calls, uploads } = setup({ duration: 7 * 60 });
    await expect(client.createJob(clip())).rejects.toMatchObject({ problem: 'long' });
    expect(calls).toEqual([]);
    expect(uploads).toEqual([]);
  });

  test('a clip too short is refused the same way', async () => {
    const { client, calls } = setup({ duration: 2 });
    await expect(client.createJob(clip())).rejects.toMatchObject({ problem: 'short' });
    expect(calls).toEqual([]);
  });

  test('a length the browser could not read is left to the pipeline', async () => {
    // Some .mov and .m4a files tell the browser nothing. Refusing those would
    // turn a readable clip away for a reason that is not about the clip.
    const { client, calls } = setup({ duration: null });
    await client.createJob(clip());
    expect(calls.map((c) => c.path)).toEqual(['create_job', 'start_job']);
  });

  test('a clip storage says is too big reads as a refusal, not a dropped connection', async () => {
    // checkClip should have caught this first. When it does not, the two size
    // limits have drifted apart, and the learner has just waited out a whole
    // upload: "check your connection and try again" is the one piece of
    // advice that cannot help them.
    const { client } = setup({ uploadError: new UploadFailed(413, 'Payload too large') });
    await expect(client.createJob(clip())).rejects.toMatchObject({
      name: 'ClipRejected',
      problem: 'refused',
    });
  });

  test('any other upload failure stays an upload failure', async () => {
    const { client } = setup({ uploadError: new UploadFailed(0, 'could not reach storage') });
    await expect(client.createJob(clip())).rejects.toThrow(UploadFailed);
  });

  test('a refusal from the pipeline arrives as its own error', async () => {
    const { client } = setup({ apiError: new Error('nope') });
    await expect(client.createJob(clip())).rejects.toThrow(ApiError);
  });

  test('the clip length the browser measured carries into the first screen', async () => {
    // duration_sec is null until extraction finishes, so without the hint the
    // processing screen opens saying the clip runs 0 seconds.
    const { client } = setup({ duration: 61.4, row: jobRow({ duration_sec: null }) });
    const job = await client.createJob(clip());
    expect(job.durationSec).toBe(61);
  });
});

describe('reading a job', () => {
  test('a job comes back as the screens expect it', async () => {
    const { client } = setup({ row: jobRow({ status: 'extracting', duration_sec: '48.00' }) });
    const job = await client.getJob(JOB);
    expect(job).toMatchObject({ id: JOB, title: 'solo.mp4', status: 'running', durationSec: 48 });
  });

  test('a Library sample is never handed to Postgres as a uuid', async () => {
    // Sample lessons have slugs for ids. eq('id', 'board-sample') on a uuid
    // column is an error from the database, not an empty result.
    const { client } = setup();
    expect(await client.getJob('board-sample')).toBeNull();
  });

  test('someone else s job is no job at all', async () => {
    // RLS answers with no rows rather than a refusal, which is the same thing
    // the pipeline's endpoints say on purpose.
    const { client } = setup({ row: null as unknown as JobRow });
    expect(await client.getJob(JOB)).toBeNull();
  });

  test('a database error is raised rather than read as a missing job', async () => {
    const { client } = setup({ rowError: { message: 'connection lost' } });
    await expect(client.getJob(JOB)).rejects.toThrow(/connection lost/);
  });
});

describe('the parts of a separated job', () => {
  test('a job with no stems yet has nothing to list', async () => {
    const { client } = setup();
    expect(await client.listStems(JOB)).toEqual([]);
  });

  test('the row becomes the parts the picker draws', async () => {
    const { client } = setup({ row: jobRow(separated()) });
    const stems = await client.listStems(JOB);

    expect(stems.map((s) => s.id)).toEqual(['guitar', 'bass', 'drums']);
    expect(stems[0]).toEqual({
      id: 'guitar',
      source: 'guitar',
      name: 'Guitar',
      waveform: [1, 0.5],
      rmsDb: -14.2,
      teachable: true,
    });
  });

  test('drums come back marked as something a guitar cannot play', async () => {
    const { client } = setup({ row: jobRow(separated()) });
    const stems = await client.listStems(JOB);
    expect(stems.find((s) => s.id === 'drums')?.teachable).toBe(false);
  });

  test('a part the separator did not find is simply absent', async () => {
    // The pipeline drops anything under the silence floor, so a solo guitar clip
    // has no vocals entry rather than a silent one.
    const { client } = setup({ row: jobRow(separated()) });
    const stems = await client.listStems(JOB);
    expect(stems.map((s) => s.id)).not.toContain('vocals');
  });

  test('a stem url is signed for the path the row gives, not one built here', async () => {
    // Every object starts with its owner's user id, which this side does not
    // have. A path assembled from the job id alone is one storage refuses.
    const { client, signed } = setup({ row: jobRow(separated()) });
    expect(await client.stemAudioUrl(JOB, 'guitar')).toBe('https://signed.example/guitar.wav');
    expect(signed).toEqual([`${JOB}/${JOB}/stems/guitar.wav`]);
  });

  test('asking for a part that is not in the row says so without signing anything', async () => {
    const { client, signed } = setup({ row: jobRow(separated()) });
    await expect(client.stemAudioUrl(JOB, 'vocals')).rejects.toThrow(/No audio/);
    expect(signed).toEqual([]);
  });

  test('a stem storage will not sign says so too', async () => {
    const { client } = setup({ row: jobRow(separated()), signedUrl: '' });
    await expect(client.stemAudioUrl(JOB, 'guitar')).rejects.toThrow(/No audio/);
  });

  test('picking a part goes through the pipeline, not into the row', async () => {
    // Writing picked_stem from here left a job that said a part had been
    // chosen with nothing reading it. Migration 0009 took the grant away.
    const { client, calls, updates } = setup();
    await client.pickStem(JOB, 'guitar');
    expect(calls).toEqual([{ path: 'pick_stem', body: { job_id: JOB, stem: 'guitar' } }]);
    expect(updates).toEqual([]);
  });

  test('a pick the pipeline refuses is an error, not a silent no-op', async () => {
    const { client } = setup({ apiError: new Error('This job is ready, so there is nothing to pick.') });
    await expect(client.pickStem(JOB, 'guitar')).rejects.toThrow();
  });

  test('retrying a stage asks the pipeline to run it again', async () => {
    const { client, calls } = setup();
    await client.retryStage(JOB, 'separate');
    expect(calls).toEqual([{ path: 'retry_job', body: { job_id: JOB, stage: 'separate' } }]);
  });

  test('a retry the pipeline refuses is an error, not a silent no-op', async () => {
    // It refuses a stage that has since finished, and a stage that could still
    // be working. Both have to reach the person looking at the button.
    const { client } = setup({ apiError: new Error('This job is separating. Give it a moment.') });
    await expect(client.retryStage(JOB, 'separate')).rejects.toThrow();
  });
});
