import { describe, expect, test } from '@rstest/core';
import { failedStageOf, jobFromRow, stageSeconds, stallSeconds, type JobRow } from './fromRow';
import { stageOf, type StageId } from './types';

const USER_JOB = '11111111-2222-3333-4444-555555555555';
const UPDATED = '2026-12-22T12:00:00.000Z';
const NOW = Date.parse(UPDATED);

function row(overrides: Partial<JobRow> = {}): JobRow {
  return {
    id: USER_JOB,
    status: 'extracting',
    title: 'ig_solo.mp4',
    source_path: `${USER_JOB}/${USER_JOB}/source.mp4`,
    audio_path: null,
    stem_paths: null,
    picked_stem: null,
    transcription: null,
    arrangement: null,
    error: null,
    duration_sec: '48.00',
    size_bytes: '12400000',
    created_at: '2026-12-22T11:59:00.000Z',
    updated_at: UPDATED,
    ...overrides,
  };
}

/** One entry of stem_paths. Only its presence matters to failedStageOf. */
const stemRow = (path: string) => ({ path, rms_db: -20, waveform: [] });

const statuses = (r: JobRow, now = NOW) =>
  Object.fromEntries(jobFromRow(r, { now }).stages.map((s) => [s.id, s.status])) as Record<StageId, string>;

describe('jobFromRow', () => {
  test('a job being extracted has the upload behind it and the rest ahead', () => {
    expect(statuses(row({ status: 'extracting' }))).toEqual({
      upload: 'done',
      extract: 'active',
      separate: 'waiting',
      pick: 'waiting',
      transcribe: 'waiting',
      arrange: 'waiting',
    });
  });

  test('a job waiting for a GPU has its audio and nothing running', () => {
    // "extracted" is the queue. A bar creeping along here would be inventing
    // work that has not started.
    const stages = statuses(row({ status: 'extracted', audio_path: 'a/b/audio.wav' }));
    expect(stages.extract).toBe('done');
    expect(stages.separate).toBe('waiting');
    expect(jobFromRow(row({ status: 'extracted' }), { now: NOW }).status).toBe('running');
  });

  test('a split clip is waiting on the learner, not on us', () => {
    const job = jobFromRow(row({ status: 'awaiting_pick' }), { now: NOW });
    expect(job.status).toBe('needs-pick');
    expect(stageOf(job, 'separate').status).toBe('done');
    expect(stageOf(job, 'pick').status).toBe('active');
    // Nothing is coming until they choose, so there is no time to report.
    expect(job.etaSec).toBe(0);
    expect(stageOf(job, 'pick').etaSec).toBeUndefined();
  });

  test('a job being transcribed is working on the picked part', () => {
    expect(statuses(row({ status: 'transcribing', picked_stem: 'guitar' }))).toEqual({
      upload: 'done',
      extract: 'done',
      separate: 'done',
      pick: 'done',
      transcribe: 'active',
      arrange: 'waiting',
    });
  });

  test('a job with its notes is waiting, not working', () => {
    // Queued for the arranger, the way `extracted` is queued for a GPU. A bar
    // that crept along would be claiming a stage is running when none is.
    const job = jobFromRow(row({ status: 'transcribed' }), { now: NOW });

    expect(statuses(row({ status: 'transcribed' }))).toEqual({
      upload: 'done',
      extract: 'done',
      separate: 'done',
      pick: 'done',
      transcribe: 'done',
      arrange: 'waiting',
    });
    expect(job.status).toBe('running');
  });

  test('a finished job has every stage behind it', () => {
    const job = jobFromRow(row({ status: 'ready', picked_stem: 'guitar' }), { now: NOW });
    expect(job.status).toBe('ready');
    expect(job.stages.every((s) => s.status === 'done' && s.percent === 100)).toBe(true);
    expect(job.pickedStemId).toBe('guitar');
  });

  test('a status we have never heard of is treated as a failure', () => {
    // Better a job that reads as broken than one that reads as fine. A value
    // outside the check constraint means something wrote to this row that we
    // do not understand.
    expect(jobFromRow(row({ status: 'reticulating' }), { now: NOW }).status).toBe('failed');
  });
});

describe('where a failure stopped', () => {
  test('no audio means extraction never finished', () => {
    expect(failedStageOf({ audio_path: null, stem_paths: null, picked_stem: null, transcription: null })).toBe('extract');
  });

  test('audio but no stems means the split stopped', () => {
    expect(failedStageOf({ audio_path: 'a.wav', stem_paths: null, picked_stem: null, transcription: null })).toBe('separate');
  });

  test('stems but no notes means transcription stopped', () => {
    expect(
      failedStageOf({ audio_path: 'a.wav', stem_paths: { guitar: stemRow('g.wav') }, picked_stem: 'guitar', transcription: null }),
    ).toBe('transcribe');
  });

  test('notes and no lesson means the arranger stopped', () => {
    expect(
      failedStageOf({ audio_path: 'a.wav', stem_paths: { guitar: stemRow('g.wav') }, picked_stem: 'guitar', transcription: { notes: [] } }),
    ).toBe('arrange');
  });

  test('the failed stage is marked, and the ones before it are not', () => {
    const job = jobFromRow(row({ status: 'failed', audio_path: 'a.wav' }), { now: NOW });
    expect(job.failedStage).toBe('separate');
    expect(stageOf(job, 'extract').status).toBe('done');
    expect(stageOf(job, 'separate').status).toBe('failed');
    expect(stageOf(job, 'transcribe').status).toBe('waiting');
    expect(job.etaSec).toBe(0);
  });

  test('a job that failed before anything ran marks the first stage', () => {
    const job = jobFromRow(row({ status: 'failed' }), { now: NOW });
    expect(job.failedStage).toBe('extract');
    expect(stageOf(job, 'upload').status).toBe('done');
    expect(stageOf(job, 'extract').status).toBe('failed');
  });
});

describe('progress', () => {
  test('an active stage fills as the clock moves', () => {
    const r = row({ status: 'separating', audio_path: 'a.wav' });
    const expected = stageSeconds(48, 'separate');
    const half = jobFromRow(r, { now: NOW + (expected / 2) * 1000 });
    expect(stageOf(half, 'separate').percent).toBeGreaterThan(40);
    expect(stageOf(half, 'separate').percent).toBeLessThan(55);
  });

  test('a stage that outruns its estimate stops short of done', () => {
    // The row is the only thing that may call a stage finished. An estimate
    // that reached 100 would have the screen promising what it cannot see.
    // Still inside the stall window: overrunning is not the same as dead.
    const r = row({ status: 'separating', audio_path: 'a.wav' });
    const late = jobFromRow(r, { now: NOW + 200_000 });
    expect(stageOf(late, 'separate').percent).toBe(94);
    expect(stageOf(late, 'separate').status).toBe('active');
    expect(stageOf(late, 'separate').etaSec).toBe(0);
  });

  test('a clock skewed behind the server does not run the bar backwards', () => {
    const r = row({ status: 'separating', audio_path: 'a.wav' });
    expect(stageOf(jobFromRow(r, { now: NOW - 30_000 }), 'separate').percent).toBe(0);
  });

  test('the time to a pick counts only the stages before it', () => {
    const job = jobFromRow(row({ status: 'extracting' }), { now: NOW });
    expect(job.etaSec).toBe(
      Math.round(stageSeconds(48, 'extract')) + Math.round(stageSeconds(48, 'separate')),
    );
  });

  test('after the pick, the time left runs to the finished lesson', () => {
    const job = jobFromRow(row({ status: 'transcribing', picked_stem: 'guitar' }), { now: NOW });
    expect(job.etaSec).toBe(
      Math.round(stageSeconds(48, 'transcribe')) + Math.round(stageSeconds(48, 'arrange')),
    );
  });

  test('a longer clip is given longer', () => {
    expect(stageSeconds(300, 'separate')).toBeGreaterThan(stageSeconds(30, 'separate'));
  });
});

describe('reading the columns', () => {
  test('numeric arrives as a string and is still a number here', () => {
    // PostgREST sends numeric as text to keep the digits it promised, so
    // duration_sec is "48.00" and not 48.
    const job = jobFromRow(row({ duration_sec: '48.00', size_bytes: '12400000' }), { now: NOW });
    expect(job.durationSec).toBe(48);
    expect(job.sizeBytes).toBe(12_400_000);
  });

  test('a clip whose length is not measured yet falls back to the browser s guess', () => {
    // Nothing writes duration_sec until extraction finishes, and the first
    // screen after an upload would otherwise say the clip is 0 seconds long.
    const job = jobFromRow(row({ duration_sec: null }), { now: NOW, durationHint: 61.4 });
    expect(job.durationSec).toBe(61);
  });

  test('with no length anywhere it reads zero rather than NaN', () => {
    expect(jobFromRow(row({ duration_sec: null }), { now: NOW }).durationSec).toBe(0);
  });

  test('a song and a video are told apart by the stored path', () => {
    expect(jobFromRow(row({ source_path: 'u/j/source.mp3' }), { now: NOW }).kind).toBe('audio');
    expect(jobFromRow(row({ source_path: 'u/j/source.mov' }), { now: NOW }).kind).toBe('video');
  });

  test('a row with no title still has something to put on a card', () => {
    expect(jobFromRow(row({ title: null }), { now: NOW }).title).toBe('Untitled clip');
  });

  test('created_at is passed through as the ISO string the screens expect', () => {
    expect(jobFromRow(row(), { now: NOW }).createdAt).toBe('2026-12-22T11:59:00.000Z');
  });
});

describe('a stage that stopped without saying so', () => {
  // A container can be preempted, time out, or be killed by a modal serve
  // reload. None of those run the error handling, so nothing ever writes
  // `failed` and the row claims to be working for good.

  const stuck = (overrides: Partial<JobRow> = {}) =>
    row({ status: 'separating', audio_path: 'a.wav', ...overrides });

  test('a silent stage is read as failed however the row describes itself', () => {
    const job = jobFromRow(stuck(), { now: NOW + 600_000 });

    expect(job.status).toBe('failed');
    expect(job.failedStage).toBe('separate');
    expect(stageOf(job, 'separate').status).toBe('failed');
  });

  test('the stage before the silence is still finished', () => {
    const job = jobFromRow(stuck(), { now: NOW + 600_000 });

    expect(stageOf(job, 'extract').status).toBe('done');
  });

  test('a job queued for a stage can go quiet too', () => {
    // `extracted` means something should have picked this up and did not. The
    // spawn went missing, which looks identical from here.
    const job = jobFromRow(stuck({ status: 'extracted' }), { now: NOW + 600_000 });

    expect(job.status).toBe('failed');
    expect(job.failedStage).toBe('separate');
  });

  test('a job that has its notes and never got arranged is stuck too', () => {
    // The same failure as `extracted`, one stage from the end. Until DAR-10
    // there was nothing for a job here to be waiting for, so it sat at
    // `transcribed` forever and the screen promised a lesson that was never
    // coming. Now it is a stage that can die, so it is a stage worth watching.
    const job = jobFromRow(
      stuck({
        status: 'transcribed',
        stem_paths: { guitar: stemRow('g.wav') },
        picked_stem: 'guitar',
        transcription: { note_count: 324 },
      }),
      { now: NOW + 600_000 },
    );

    expect(job.status).toBe('failed');
    expect(job.failedStage).toBe('arrange');
  });

  test('waiting on a person is not being stuck', () => {
    // A clip can sit on the picker for a week without anything being wrong.
    const job = jobFromRow(
      row({ status: 'awaiting_pick', audio_path: 'a.wav', stem_paths: { guitar: stemRow('g.wav') } }),
      { now: NOW + 7 * 24 * 3600_000 },
    );

    expect(job.status).toBe('needs-pick');
  });

  test('a finished job never goes stale', () => {
    // `ready` is the end of the line. It used to be `transcribed`, which was
    // only the end because there was no arranger; now that is a stage waiting
    // to run and a job sitting there for a week is one that never started.
    const job = jobFromRow(row({ status: 'ready' }), { now: NOW + 7 * 24 * 3600_000 });

    expect(job.status).toBe('ready');
  });

  test('a longer clip is given longer before it counts as dead', () => {
    const at = NOW + 400_000;

    expect(jobFromRow(stuck({ duration_sec: '20.00' }), { now: at }).status).toBe('failed');
    expect(jobFromRow(stuck({ duration_sec: '300.00' }), { now: at }).status).toBe('failed');
    // 400s is past both. 300s is past the short clip's patience and not the long one's.
    expect(jobFromRow(stuck({ duration_sec: '300.00' }), { now: NOW + 300_000 }).status).toBe('running');
  });

  test('the allowance covers a cold start, not just the work', () => {
    // A stage called dead while its image is still downloading would be
    // retried into exactly the same wait.
    expect(stallSeconds(0, 'separate')).toBeGreaterThanOrEqual(180);
    expect(stallSeconds(60, 'transcribe')).toBeGreaterThan(stageSeconds(60, 'transcribe'));
  });
});
