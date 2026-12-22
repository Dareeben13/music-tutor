import { kindOf } from '../upload/validateClip';
import type { StemRow } from './stems';
import { STAGES, type Job, type JobStatus, type StageId, type StageState, type WorkStage } from './types';

// Turning one row of public.jobs into the Job the screens read.
//
// Pure, and apart from the client, because this is where the awkwardness lives:
// the table records which stage a job has reached, and the screens want to draw
// how far through that stage it is. Those are not the same thing. What the row
// has is `status` and `updated_at`; everything below is built from those two.

/** The values of jobs.status, in the order a job passes through them. */
export const ROW_STATUSES = [
  'uploaded',
  'extracting',
  'extracted',
  'separating',
  'awaiting_pick',
  'transcribing',
  'transcribed',
  'arranging',
  'ready',
  'failed',
] as const;
export type RowStatus = (typeof ROW_STATUSES)[number];

export type JobRow = {
  id: string;
  status: string;
  title: string | null;
  source_path: string | null;
  audio_path: string | null;
  stem_paths: Record<string, StemRow> | null;
  picked_stem: string | null;
  transcription: unknown | null;
  arrangement: unknown | null;
  error: string | null;
  duration_sec: number | string | null;
  size_bytes: number | string | null;
  created_at: string;
  updated_at: string;
};

/** The columns getJob and subscribe ask PostgREST for. */
export const JOB_COLUMNS =
  'id,status,title,source_path,audio_path,stem_paths,picked_stem,transcription,arrangement,error,duration_sec,size_bytes,created_at,updated_at';

export function isRowStatus(value: string): value is RowStatus {
  return (ROW_STATUSES as readonly string[]).includes(value);
}

/**
 * The last stage each status has finished, as an index into STAGES, and the one
 * it is working on now.
 *
 * `uploaded` and `extracted` have no active stage on purpose. The first is a job
 * whose row exists but whose upload has not been confirmed, the second one that
 * has its audio and is queued for a GPU. Both are waiting rather than working,
 * and a stage bar that creeps along while nothing is happening is a lie the
 * screen would be telling on our behalf.
 */
const POSITION: Record<Exclude<RowStatus, 'failed'>, { doneThrough: number; active: StageId | null }> = {
  uploaded: { doneThrough: 0, active: null },
  extracting: { doneThrough: 0, active: 'extract' },
  extracted: { doneThrough: 1, active: null },
  separating: { doneThrough: 1, active: 'separate' },
  awaiting_pick: { doneThrough: 2, active: 'pick' },
  transcribing: { doneThrough: 3, active: 'transcribe' },
  // Has its notes and is queued for the arranger, exactly as `extracted` has
  // its audio and is queued for a GPU. Waiting rather than working, so no bar
  // moves (DAR-10).
  transcribed: { doneThrough: 4, active: null },
  arranging: { doneThrough: 4, active: 'arrange' },
  ready: { doneThrough: 5, active: null },
};

/**
 * Roughly how long each stage takes, for a clip of `durationSec`.
 *
 * Only used to move a progress bar between polls. Nothing decides anything on
 * them, and a stage that outruns its estimate stops at CREEP_CEILING rather than
 * claiming to be finished. `separate` is measured; the rest are still guesses
 * and want replacing once DAR-9 has run on real clips a few times.
 */
export function stageSeconds(durationSec: number, stage: WorkStage): number {
  const clip = Math.max(5, durationSec);
  switch (stage) {
    // ffmpeg reads far faster than real time; the cold start dominates.
    case 'extract':
      return 6 + clip / 20;
    // Demucs on a T4 ran between 0.05 and 0.11 of real time across the DAR-3
    // spike's clips, so the model is the small half of this. The constant is
    // the cold start, the audio coming down and the stems going back up. The
    // weights are baked into the image, which is what keeps it this low.
    case 'separate':
      return 20 + clip / 8;
    case 'transcribe':
      return 8 + clip / 6;
    // The search itself is milliseconds: 300-odd notes arrange in about 25 ms,
    // measured. This is the container starting and one small file each way, and
    // the image is the API's own so there is no layer to pull.
    case 'arrange':
      return 4;
  }
}

/**
 * Which stage each status is waiting on, for deciding a job has stopped without
 * saying so. Mirrors WATCHED in pipeline/musictutor/recovery.py, which is what
 * actually accepts or refuses the retry this produces a button for. The two
 * have to agree, or the screen offers one that is always turned down.
 *
 * A status that is not here is one where nothing is supposed to be running.
 * `awaiting_pick` waits on a person and can sit for a week without being stuck.
 */
const WATCHED: Partial<Record<RowStatus, WorkStage>> = {
  uploaded: 'extract',
  extracting: 'extract',
  extracted: 'separate',
  separating: 'separate',
  transcribing: 'transcribe',
  transcribed: 'arrange',
  arranging: 'arrange',
};

/** How far past its estimate a stage runs before it is presumed dead. */
const OVERRUN = 3;

/**
 * Added on top, flat, because none of the estimates include waiting for a
 * container. A cold start that has to pull the GPU image is minutes, and a
 * stage called dead while its image is still downloading would be retried into
 * the same wait.
 */
const COLD_START_SEC = 180;

/**
 * Seconds of silence before a stage is presumed to have died.
 *
 * A stage runs on a machine that can be preempted, time out, or be killed by a
 * `modal serve` reload. None of those run the error handling, so the row keeps
 * saying `separating` and no bar ever moves again. Past this, the screen stops
 * promising progress and offers the retry instead.
 */
export function stallSeconds(durationSec: number, stage: WorkStage): number {
  return stageSeconds(durationSec, stage) * OVERRUN + COLD_START_SEC;
}

/**
 * The furthest an estimated bar will fill. A stage is done when the row says so
 * and not a moment before, so the gap between here and 100 is where a slow
 * stage waits without the screen having promised anything.
 */
const CREEP_CEILING = 94;

function estimatePercent(elapsedSec: number, expectedSec: number): number {
  if (expectedSec <= 0) return 0;
  return Math.round(Math.min(CREEP_CEILING, (elapsedSec / expectedSec) * CREEP_CEILING));
}

/**
 * Which stage a failed job stopped in, read from how far its outputs got.
 *
 * The table has no column for this. Adding one would mean every stage
 * remembering to write it on the way down, including the ones that fail by
 * timing out and never write anything again. What a row cannot forget is which
 * outputs exist, and each stage has exactly one, so the first missing output is
 * the stage that did not finish.
 */
export function failedStageOf(row: Pick<JobRow, 'audio_path' | 'stem_paths' | 'picked_stem' | 'transcription'>): WorkStage {
  if (!row.audio_path) return 'extract';
  if (!row.stem_paths) return 'separate';
  if (!row.transcription) return 'transcribe';
  return 'arrange';
}

/** PostgREST sends numeric as a string, to keep the digits it promised. */
function num(value: number | string | null): number {
  if (value === null) return 0;
  const n = typeof value === 'string' ? Number.parseFloat(value) : value;
  return Number.isFinite(n) ? n : 0;
}

export type FromRowOptions = {
  /** Now, in ms. Injected so tests do not wait. */
  now?: number;
  /**
   * The clip's length as the browser measured it, for a job whose extract stage
   * has not written duration_sec yet. Without it the first screen a learner sees
   * after uploading says the clip is 0 seconds long.
   */
  durationHint?: number;
};

export function jobFromRow(row: JobRow, { now = Date.now(), durationHint }: FromRowOptions = {}): Job {
  const rowStatus: RowStatus = isRowStatus(row.status) ? row.status : 'failed';
  const durationSec = Math.round(num(row.duration_sec) || durationHint || 0);

  // updated_at moved when the row entered this status, so it is when the stage
  // now running started. The trigger in migration 0005 is what keeps that true.
  const elapsedSec = Math.max(0, (now - Date.parse(row.updated_at)) / 1000);

  // A job whose stage has gone quiet for longer than that stage can take is
  // read as failed, whatever the row says. Nothing is coming to write `failed`
  // on it: the container that would have is the thing that died.
  const watching = WATCHED[rowStatus];
  const stalled = watching !== undefined && elapsedSec > stallSeconds(durationSec, watching);
  const status: RowStatus = stalled ? 'failed' : rowStatus;

  const failedStage = status === 'failed' ? failedStageOf(row) : undefined;

  // A failed job is drawn as the stage before the failure having finished, and
  // the failure itself sitting on the stage that stopped.
  const failedIndex = failedStage ? STAGES.indexOf(failedStage) : -1;
  const { doneThrough, active } =
    status === 'failed' ? { doneThrough: failedIndex - 1, active: null } : POSITION[status];
  const activeIndex = active ? STAGES.indexOf(active) : -1;

  const stages: StageState[] = STAGES.map((id, i) => {
    if (i === failedIndex) {
      const expected = stageSeconds(durationSec, failedStage!);
      return { id, status: 'failed', percent: estimatePercent(elapsedSec, expected) };
    }
    if (i <= doneThrough) return { id, status: 'done', percent: 100 };
    if (i === activeIndex) {
      // "pick" is the learner's move, not the pipeline's: it has no progress to
      // report and no estimate to miss.
      if (id === 'pick') return { id, status: 'active', percent: 0 };
      const expected = stageSeconds(durationSec, id as WorkStage);
      return {
        id,
        status: 'active',
        percent: estimatePercent(elapsedSec, expected),
        etaSec: Math.max(0, Math.round(expected - elapsedSec)),
      };
    }
    return { id, status: 'waiting', percent: 0, ...(id === 'pick' ? {} : { etaSec: Math.round(stageSeconds(durationSec, id as WorkStage)) }) };
  });

  return {
    id: row.id,
    title: row.title ?? 'Untitled clip',
    kind: kindOf(row.source_path ?? row.title ?? ''),
    sizeBytes: num(row.size_bytes),
    durationSec,
    createdAt: row.created_at,
    status: jobStatusOf(status),
    stages,
    ...(failedStage ? { failedStage } : {}),
    etaSec: etaOf(stages, status),
    // The waveform is drawn from the audio, which nothing reads back yet. The
    // Library card falls back to a generated one, so leaving it out degrades
    // into a decoration rather than an empty box (DAR-7).
    ...(row.picked_stem ? { pickedStemId: row.picked_stem } : {}),
  };
}

function jobStatusOf(status: RowStatus): JobStatus {
  if (status === 'failed') return 'failed';
  if (status === 'awaiting_pick') return 'needs-pick';
  if (status === 'ready') return 'ready';
  return 'running';
}

/**
 * Seconds until the learner is needed again: the pick if one is coming, the
 * finished lesson if the pick already happened.
 */
function etaOf(stages: StageState[], status: RowStatus): number {
  if (status === 'failed' || status === 'ready' || status === 'awaiting_pick') return 0;
  const pickIndex = STAGES.indexOf('pick');
  const beforePick = stages.findIndex((s) => s.status === 'active' || s.status === 'waiting') < pickIndex;
  const upTo = beforePick ? pickIndex : STAGES.length;
  return stages
    .slice(0, upTo)
    .filter((s) => s.status === 'active' || s.status === 'waiting')
    .reduce((total, s) => total + (s.etaSec ?? 0), 0);
}
