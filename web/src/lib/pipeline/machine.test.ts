import { describe, expect, test } from '@rstest/core';
import { deriveJob, JobError, overallPercent, pickStem, recordAt, retryStage, startJob, stemsOf, type Durations, type NewJob } from './machine';
import { BAND_MIX, mockStems } from './mock';
import { stageOf, type Job } from './types';

const D: Durations = { extract: 4_000, separate: 10_000, transcribe: 6_000, arrange: 2_000 };
const T0 = Date.UTC(2026, 11, 16, 15);
const { stems, waveform } = mockStems(7, BAND_MIX);
const base: NewJob = { id: 'j1', title: 'solo.mp4', kind: 'video', sizeBytes: 12_000_000, durationSec: 48, uploadSec: 3, seed: 7, waveform, stems };

const statuses = (job: Job) => Object.fromEntries(job.stages.map((s) => [s.id, s.status]));

const last = <T,>(xs: T[]): T => xs[xs.length - 1];

describe('job state machine', () => {
  test('a new job walks extract → separate, then waits for a pick', () => {
    const rec = startJob(base, T0, D);
    let job = deriveJob(rec, T0 + 1_000, D);
    expect(job.status).toBe('running');
    expect(statuses(job)).toEqual({ upload: 'done', extract: 'active', separate: 'waiting', pick: 'waiting', transcribe: 'waiting', arrange: 'waiting' });
    expect(stageOf(job, 'extract').percent).toBe(25);
    expect(job.etaSec).toBe(13); // 3 s of extract left plus 10 s of separate
    expect(job.waveform).toBeUndefined();

    job = deriveJob(rec, T0 + 4_000 + 4_100, D);
    expect(statuses(job)).toMatchObject({ extract: 'done', separate: 'active' });
    expect(stageOf(job, 'extract').tookSec).toBe(4);
    expect(stageOf(job, 'separate').percent).toBe(41);
    expect(job.waveform).toEqual(waveform);
    expect(stemsOf(rec, job)).toEqual([]);

    job = deriveJob(rec, T0 + 14_000, D);
    expect(job.status).toBe('needs-pick');
    expect(statuses(job)).toMatchObject({ separate: 'done', pick: 'active', transcribe: 'waiting' });
    expect(job.etaSec).toBe(0);
    expect(stemsOf(rec, job).map((s) => s.source)).toEqual(['guitar', 'bass', 'other', 'vocals', 'drums']);
  });

  test('it stays waiting for a pick however long the learner takes', () => {
    const rec = startJob(base, T0, D);
    expect(deriveJob(rec, T0 + 3_600_000, D).status).toBe('needs-pick');
  });

  test('picking sends the stem on to transcription, then the lesson is built', () => {
    const rec = pickStem(startJob(base, T0, D), 'guitar', T0 + 20_000, D);
    let job = deriveJob(rec, T0 + 23_000, D);
    expect(job.status).toBe('running');
    expect(job.pickedStemId).toBe('guitar');
    expect(statuses(job)).toMatchObject({ pick: 'done', transcribe: 'active', arrange: 'waiting' });
    expect(stageOf(job, 'transcribe').percent).toBe(50);
    expect(job.etaSec).toBe(5);

    job = deriveJob(rec, T0 + 27_000, D);
    expect(statuses(job)).toMatchObject({ transcribe: 'done', arrange: 'active' });
    job = deriveJob(rec, T0 + 28_001 + 2_000, D);
    expect(job.status).toBe('ready');
    expect(overallPercent(job, D)).toBe(100);
  });

  test('a pick is refused before the split, twice, or for a part that can’t be taught', () => {
    const rec = startJob(base, T0, D);
    expect(() => pickStem(rec, 'guitar', T0 + 1_000, D)).toThrow(JobError);
    expect(() => pickStem(rec, 'drums', T0 + 20_000, D)).toThrow(/No part drums/);
    expect(() => pickStem(rec, 'nope', T0 + 20_000, D)).toThrow(JobError);
    const picked = pickStem(rec, 'bass', T0 + 20_000, D);
    expect(() => pickStem(picked, 'guitar', T0 + 21_000, D)).toThrow(JobError);
  });

  test('a stage set to fail stops where it was told to, and nothing after it starts', () => {
    const rec = startJob({ ...base, failPlan: { stage: 'separate', at: 0.41 } }, T0, D);
    expect(rec.failPlan).toBeUndefined(); // used up
    expect(deriveJob(rec, T0 + 4_000 + 4_000, D).status).toBe('running');
    const job = deriveJob(rec, T0 + 60_000, D);
    expect(job.status).toBe('failed');
    expect(job.failedStage).toBe('separate');
    expect(stageOf(job, 'separate')).toMatchObject({ status: 'failed', percent: 41 });
    expect(statuses(job)).toMatchObject({ extract: 'done', pick: 'waiting', transcribe: 'waiting' });
    expect(job.etaSec).toBe(0);
  });

  test('retrying a failed stage runs it again from now, and only a failed stage can be retried', () => {
    const rec = startJob({ ...base, failPlan: { stage: 'separate', at: 0.41 } }, T0, D);
    expect(() => retryStage(rec, 'separate', T0 + 1_000, D)).toThrow(JobError);
    expect(() => retryStage(rec, 'extract', T0 + 60_000, D)).toThrow(JobError);

    const retried = retryStage(rec, 'separate', T0 + 60_000, D);
    let job = deriveJob(retried, T0 + 65_000, D);
    expect(job.status).toBe('running');
    expect(stageOf(job, 'separate')).toMatchObject({ status: 'active', percent: 50 });
    job = deriveJob(retried, T0 + 70_000, D);
    expect(job.status).toBe('needs-pick');
  });

  test('a failed extract moves the split along when retried', () => {
    const rec = startJob({ ...base, failPlan: { stage: 'extract', at: 0.5 } }, T0, D);
    expect(deriveJob(rec, T0 + 30_000, D).failedStage).toBe('extract');
    const retried = retryStage(rec, 'extract', T0 + 30_000, D);
    expect(retried.runs.separate?.start).toBe(T0 + 34_000);
    expect(deriveJob(retried, T0 + 44_000, D).status).toBe('needs-pick');
  });

  test('a failure planned for transcription waits for the pick', () => {
    const rec = startJob({ ...base, failPlan: { stage: 'transcribe', at: 0.3 } }, T0, D);
    expect(rec.failPlan).toEqual({ stage: 'transcribe', at: 0.3 });
    const picked = pickStem(rec, 'guitar', T0 + 20_000, D);
    const job = deriveJob(picked, T0 + 30_000, D);
    expect(job.failedStage).toBe('transcribe');
    expect(stageOf(job, 'transcribe').percent).toBe(30);
    expect(deriveJob(retryStage(picked, 'transcribe', T0 + 30_000, D), T0 + 38_001, D).status).toBe('ready');
  });

  test('recordAt lays a job out at any stage', () => {
    const at = (t: Parameters<typeof recordAt>[1]) => deriveJob(recordAt(base, t, T0, D), T0, D);
    expect(stageOf(at({ stage: 'extract', percent: 60 }), 'extract')).toMatchObject({ status: 'active', percent: 60 });
    expect(stageOf(at({ stage: 'separate', percent: 38 }), 'separate')).toMatchObject({ status: 'active', percent: 38 });
    expect(at({ stage: 'pick' }).status).toBe('needs-pick');
    const transcribing = at({ stage: 'transcribe', percent: 20 });
    expect(transcribing.pickedStemId).toBe('guitar');
    expect(stageOf(transcribing, 'transcribe')).toMatchObject({ status: 'active', percent: 20 });
    expect(last(at({ stage: 'arrange', percent: 70 }).stages)).toMatchObject({ status: 'active', percent: 70 });
    expect(at({ stage: 'done' }).status).toBe('ready');
    const failed = at({ stage: 'separate', percent: 41, failed: true });
    expect(failed.failedStage).toBe('separate');
    expect(stageOf(failed, 'separate').percent).toBe(41);
  });

  test('a held job stays put, and a retry sets it going again', () => {
    const rec = { ...recordAt(base, { stage: 'separate', percent: 41, failed: true }, T0, D), heldAt: T0 };
    expect(deriveJob(rec, T0 + 3_600_000, D).status).toBe('failed');
    const running = { ...recordAt(base, { stage: 'separate', percent: 41 }, T0, D), heldAt: T0 };
    expect(stageOf(deriveJob(running, T0 + 3_600_000, D), 'separate').percent).toBe(41);
    const retried = retryStage(rec, 'separate', T0 + 5_000, D);
    expect(retried.heldAt).toBeUndefined();
    expect(deriveJob(retried, T0 + 20_000, D).status).toBe('needs-pick');
  });
});
