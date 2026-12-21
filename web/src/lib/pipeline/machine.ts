import type { ClipKind } from '../upload/validateClip';
import { type Job, type JobStatus, type Source, type StageState, type Stem, type WorkStage } from './types';

// The mock pipeline's state machine. A job is stored as a schedule (when each
// stage started, and where it is set to fail) and its state is worked out from
// the clock, so it keeps going while the learner is away, survives a reload,
// and can be tested at any moment without timers.

/** How long each stage takes in the mock, in milliseconds. */
export type Durations = Record<WorkStage, number>;

export const DEV_DURATIONS: Durations = { extract: 4_000, separate: 16_000, transcribe: 9_000, arrange: 4_000 };

export type Run = {
  /** When the stage started, in ms since the epoch. */
  start: number;
  /** Fails once it gets this far, 0 to 1. */
  failAt?: number;
};

export type StemSpec = Stem & { gain: number };

export type FailPlan = { stage: WorkStage; at: number };

export type JobRecord = {
  id: string;
  title: string;
  kind: ClipKind;
  sizeBytes: number;
  durationSec: number;
  /** When the upload finished, in ms. */
  createdAt: number;
  uploadSec: number;
  /** Seed for the generated stem audio. */
  seed: number;
  waveform: number[];
  /** What the split will find. Shown only once the separate stage is done. */
  stems: StemSpec[];
  runs: Partial<Record<WorkStage, Run>>;
  pickedStemId?: string;
  /** A stage set to fail the next time it is scheduled. */
  failPlan?: FailPlan;
  /** Dev only: the clock stops here for this job, so a state can be looked at. */
  heldAt?: number;
};

const PRE_PICK: WorkStage[] = ['extract', 'separate'];
const POST_PICK: WorkStage[] = ['transcribe', 'arrange'];

function run(stage: WorkStage, start: number, plan: FailPlan | undefined): Run {
  return plan?.stage === stage ? { start, failAt: plan.at } : { start };
}

/** Lays out stages back to back from `start`, applying the fail plan once. */
function schedule(rec: JobRecord, stages: WorkStage[], start: number, d: Durations): JobRecord {
  const runs = { ...rec.runs };
  let failPlan = rec.failPlan;
  let t = start;
  for (const s of stages) {
    runs[s] = run(s, t, failPlan);
    if (failPlan?.stage === s) failPlan = undefined;
    t += d[s];
  }
  return { ...rec, runs, failPlan };
}

export type NewJob = Omit<JobRecord, 'runs' | 'createdAt' | 'pickedStemId' | 'heldAt'>;

/** A job whose upload just finished: audio extraction starts now. */
export function startJob(job: NewJob, now: number, d: Durations): JobRecord {
  return schedule({ ...job, createdAt: now, runs: {} }, PRE_PICK, now, d);
}

/** The job as the screens see it, at time `now`. */
export function deriveJob(rec: JobRecord, now: number, d: Durations): Job {
  const t = rec.heldAt ?? now;
  const stages: StageState[] = [{ id: 'upload', status: 'done', percent: 100, tookSec: rec.uploadSec }];
  let prevDone = true;
  let failedStage: WorkStage | undefined;

  for (const id of ['extract', 'separate', 'pick', 'transcribe', 'arrange'] as const) {
    if (id === 'pick') {
      const status: StageState['status'] = !prevDone ? 'waiting' : rec.pickedStemId ? 'done' : 'active';
      stages.push({ id, status, percent: status === 'done' ? 100 : 0 });
      prevDone = status === 'done';
      continue;
    }
    const r = rec.runs[id];
    const dur = d[id];
    if (!prevDone || !r) {
      stages.push({ id, status: 'waiting', percent: 0, etaSec: dur / 1000 });
      prevDone = false;
      continue;
    }
    const frac = Math.max(0, (t - r.start) / dur);
    if (r.failAt !== undefined && frac >= r.failAt) {
      stages.push({ id, status: 'failed', percent: Math.floor(r.failAt * 100) });
      failedStage = id;
      prevDone = false;
    } else if (frac >= 1) {
      stages.push({ id, status: 'done', percent: 100, tookSec: Math.round(dur / 1000) });
    } else {
      stages.push({ id, status: 'active', percent: Math.floor(frac * 100), etaSec: ((1 - frac) * dur) / 1000 });
      prevDone = false;
    }
  }

  const byId = Object.fromEntries(stages.map((s) => [s.id, s]));
  const status: JobStatus = failedStage
    ? 'failed'
    : byId.pick.status === 'active'
      ? 'needs-pick'
      : byId.arrange.status === 'done'
        ? 'ready'
        : 'running';

  // Seconds until the learner is needed: the rest of the split, or the rest of the lesson.
  const leg = byId.pick.status === 'done' ? POST_PICK : PRE_PICK;
  const etaSec = status === 'running' ? Math.ceil(leg.reduce((sum, s) => sum + (byId[s].status === 'done' ? 0 : (byId[s].etaSec ?? 0)), 0)) : 0;

  return {
    id: rec.id,
    title: rec.title,
    kind: rec.kind,
    sizeBytes: rec.sizeBytes,
    durationSec: rec.durationSec,
    createdAt: new Date(rec.createdAt).toISOString(),
    status,
    stages,
    failedStage,
    etaSec,
    waveform: byId.extract.status === 'done' ? rec.waveform : undefined,
    pickedStemId: rec.pickedStemId,
  };
}

/** The parts found, once the split is done. */
export function stemsOf(rec: JobRecord, job: Job): Stem[] {
  const separate = job.stages.find((s) => s.id === 'separate')!;
  return separate.status === 'done' ? rec.stems.map(({ gain: _gain, ...stem }) => stem) : [];
}

/** The whole job's progress, 0 to 100, weighted by how long each stage takes. */
export function overallPercent(job: Job, d: Durations): number {
  const total = Object.values(d).reduce((a, b) => a + b, 0);
  let done = 0;
  for (const s of job.stages) {
    if (s.id === 'upload' || s.id === 'pick') continue;
    done += (d[s.id] * s.percent) / 100;
  }
  return Math.round((done / total) * 100);
}

export class JobError extends Error {}

/** Runs a failed stage again from now, and moves the stages after it along. */
export function retryStage(rec: JobRecord, stage: WorkStage, now: number, d: Durations): JobRecord {
  const job = deriveJob(rec, now, d);
  if (job.failedStage !== stage) throw new JobError(`The ${stage} stage hasn't failed`);
  const leg = PRE_PICK.includes(stage) ? PRE_PICK : POST_PICK;
  const fresh = { ...rec, heldAt: undefined };
  return schedule(fresh, leg.slice(leg.indexOf(stage)), now, d);
}

/** Records the learner's pick and starts transcription. */
export function pickStem(rec: JobRecord, stemId: string, now: number, d: Durations): JobRecord {
  const job = deriveJob(rec, now, d);
  if (job.status !== 'needs-pick') throw new JobError('This job is not waiting for a pick');
  if (!rec.stems.some((s) => s.id === stemId && s.teachable)) throw new JobError(`No part ${stemId} to learn`);
  return schedule({ ...rec, pickedStemId: stemId, heldAt: undefined }, POST_PICK, now, d);
}

/** Where a dev or adopted job should be: a stage and how far into it. */
export type Target =
  | { stage: WorkStage; percent: number; failed?: boolean }
  | { stage: 'pick' }
  | { stage: 'done' };

/**
 * A job laid out so that at `now` it is exactly at `target`. Earlier stages
 * finished back to back just before. Used by the dev state bar, and to give
 * the Library's sample clips a job.
 */
export function recordAt(base: NewJob, target: Target, now: number, d: Durations, pickedStemId?: string): JobRecord {
  const order: WorkStage[] = [...PRE_PICK, ...POST_PICK];
  let upTo: number; // stages before this index are done
  let cur: Run | undefined;
  let curEnd: number; // when the stage before `upTo` ended

  if (target.stage === 'pick' || target.stage === 'done') {
    upTo = target.stage === 'pick' ? 2 : 4;
    curEnd = now - 1000;
  } else {
    upTo = order.indexOf(target.stage);
    const p = target.percent / 100;
    // A failed stage started a moment longer ago, so it is past its fail point.
    const start = now - p * d[target.stage] - (target.failed ? 1 : 0);
    cur = target.failed ? { start, failAt: p } : { start };
    curEnd = start;
  }

  const runs: Partial<Record<WorkStage, Run>> = {};
  if (cur) runs[order[upTo]] = cur;
  let t = curEnd;
  for (let i = upTo - 1; i >= 0; i--) {
    t -= d[order[i]];
    runs[order[i]] = { start: t };
  }
  const picked = upTo > 2 || (cur && upTo === 2) ? (pickedStemId ?? base.stems.find((s) => s.teachable)?.id) : undefined;
  return { ...base, createdAt: Math.min(t, now) - 1000, runs, pickedStemId: picked };
}

/** Source of the stem the learner picked, if any. */
export function pickedSource(rec: JobRecord): Source | undefined {
  return rec.stems.find((s) => s.id === rec.pickedStemId)?.source;
}
