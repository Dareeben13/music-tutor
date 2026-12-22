import { describe, expect, test } from '@rstest/core';
import type { SupabaseClient } from '@supabase/supabase-js';
import type { KyInstance } from 'ky';
import { ApiError } from '../api';
import { ClipRejected } from '../upload/validateClip';
import { LivePipelineClient } from './live';
import type { JobRow } from './fromRow';
import type { uploadFile } from './uploadFile';

const JOB = '11111111-2222-3333-4444-555555555555';
const PATH = `${JOB}/${JOB}/source.mp4`;
const SUPABASE_URL = 'https://project.supabase.co';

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
    error: null,
    duration_sec: null,
    size_bytes: '12000000',
    created_at: '2026-12-22T11:59:00.000Z',
    updated_at: '2026-12-22T12:00:00.000Z',
    ...overrides,
  };
}

type Call = { path: string; body: unknown };

function setup({
  row = jobRow(),
  rowError = null as { message: string } | null,
  token = 'at-1' as string | null,
  apiError = null as unknown,
  duration = 48 as number | null,
  signedUrl = 'https://signed.example/guitar.wav',
} = {}) {
  const calls: Call[] = [];
  const uploads: Parameters<typeof uploadFile>[0][] = [];
  const updates: Record<string, unknown>[] = [];

  const api = {
    post(path: string, options: { json: unknown }) {
      calls.push({ path, body: options.json });
      return {
        json: async () => {
          if (apiError) throw apiError;
          return { job_id: JOB, bucket: 'media', path: PATH, min_seconds: 5, max_seconds: 300 };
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
        createSignedUrl: async () => ({ data: signedUrl ? { signedUrl } : null, error: signedUrl ? null : { message: 'nope' } }),
      }),
    },
  } as unknown as SupabaseClient;

  const client = new LivePipelineClient({
    api,
    supabase,
    supabaseUrl: SUPABASE_URL,
    auth: { accessToken: async () => token },
    probeDuration: async () => duration,
    upload: async (args) => {
      uploads.push(args);
      args.onProgress?.(1);
    },
    now: () => Date.parse('2026-12-22T12:00:00.000Z'),
  });

  return { client, calls, uploads, updates };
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

  test('the file goes where create_job said and nowhere else', async () => {
    // The browser never invents a path: the storage policies key off the first
    // folder, so a path of our own choosing is one we could not read back.
    const { client, uploads } = setup();
    await client.createJob(clip());
    expect(uploads[0].bucket).toBe('media');
    expect(uploads[0].path).toBe(PATH);
    expect(uploads[0].supabaseUrl).toBe(SUPABASE_URL);
    expect(uploads[0].accessToken).toBe('at-1');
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

  test('signing out mid-upload stops it rather than uploading anonymously', async () => {
    const { client, uploads } = setup({ token: null });
    await expect(client.createJob(clip())).rejects.toThrow(/Sign in first/);
    expect(uploads).toEqual([]);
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

describe('what the pipeline cannot do yet', () => {
  test('there are no stems to list until the separator writes them', async () => {
    const { client } = setup();
    expect(await client.listStems(JOB)).toEqual([]);
  });

  test('picking a part records the choice', async () => {
    const { client, updates } = setup();
    await client.pickStem(JOB, 'guitar');
    expect(updates).toEqual([{ picked_stem: 'guitar' }]);
  });

  test('a stem url is signed, because the bucket is private', async () => {
    const { client } = setup();
    expect(await client.stemAudioUrl(JOB, 'guitar')).toBe('https://signed.example/guitar.wav');
  });

  test('a stem with no audio behind it says so', async () => {
    const { client } = setup({ signedUrl: '' });
    await expect(client.stemAudioUrl(JOB, 'guitar')).rejects.toThrow(/No audio/);
  });

  test('retrying a stage says it is not built rather than doing nothing', async () => {
    // A button that silently fails is worse than one that explains itself.
    const { client } = setup();
    await expect(client.retryStage(JOB, 'separate')).rejects.toThrow(/does not exist yet/);
  });
});
