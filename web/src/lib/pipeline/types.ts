// The upload, processing and part picker screens talk only to this interface
// (DAR-6, DAR-8, DAR-12). The mock in ./mock.ts backs it until the pipeline
// is ready. A real client replaces it in createPipelineClient() without
// touching the screens:
//
// - createJob uploads the file to the media bucket with progress, then inserts
//   a row in public.jobs and starts the pipeline.
// - getJob reads the row. React Query polls it (see ./context.tsx); the client
//   itself holds no subscriptions.
// - The row's status column maps onto the stages below: uploaded and extracting
//   are "extract", separating is "separate", awaiting_pick is "pick",
//   transcribing and arranging are the last two, ready is the end, and failed
//   is whichever stage was running.
// - listStems and stemAudioUrl read stem_paths and sign the storage URLs.
// - lessonTab downloads the tab the arranger wrote, for the lesson player.
// - pickStem writes picked_stem and starts transcription; retryStage reruns one
//   stage from its input.

import type { Tab } from '../lesson/tab';
import type { ClipKind } from '../upload/validateClip';

/** The pipeline's stages, in order (DAR-12). "pick" waits on the learner. */
export const STAGES = ['upload', 'extract', 'separate', 'pick', 'transcribe', 'arrange'] as const;
export type StageId = (typeof STAGES)[number];

/** Stages the pipeline runs by itself, and so can fail and be retried. */
export type WorkStage = Exclude<StageId, 'upload' | 'pick'>;
export const WORK_STAGES: WorkStage[] = ['extract', 'separate', 'transcribe', 'arrange'];

export type StageStatus = 'waiting' | 'active' | 'done' | 'failed';

export type StageState = {
  id: StageId;
  status: StageStatus;
  /** 0 to 100 within this stage. For a failed stage, where it stopped. */
  percent: number;
  /** Seconds the stage took, once done. */
  tookSec?: number;
  /** The pipeline's estimate of seconds left in this stage, or for a waiting stage how long it will take. */
  etaSec?: number;
};

/**
 * The whole job, as the screens see it.
 * - running: a stage is working
 * - needs-pick: split, waiting for the learner to pick a part
 * - failed: a stage stopped; see `failedStage`
 * - ready: the lesson is built
 */
export type JobStatus = 'running' | 'needs-pick' | 'failed' | 'ready';

/** The sources the separator looks for. A source it didn't find has no stem. */
export const SOURCES = ['guitar', 'bass', 'piano', 'other', 'drums', 'vocals'] as const;
export type Source = (typeof SOURCES)[number];

export type Job = {
  /** Also the lesson's id in the Library. */
  id: string;
  /** The uploaded file's name. */
  title: string;
  kind: ClipKind;
  sizeBytes: number;
  durationSec: number;
  /** ISO time the upload finished. */
  createdAt: string;
  status: JobStatus;
  /** Every stage in STAGES order. */
  stages: StageState[];
  failedStage?: WorkStage;
  /** Seconds until the learner is needed again: the split before a pick, the lesson after. */
  etaSec: number;
  /** Loudness of the whole clip, 0 to 1 per bar, once the audio is out. */
  waveform?: number[];
  pickedStemId?: string;
};

export type Stem = {
  id: string;
  source: Source;
  /** What to call it, such as "Keys and pads" for "other". */
  name: string;
  /** Loudness, 0 to 1 per bar, on the same scale for every stem of a clip. */
  waveform: number[];
  /** Average loudness in dBFS. Near-silent stems are collapsed in the picker. */
  rmsDb: number;
  /** False for parts that can't be taught on guitar, such as drums. */
  teachable: boolean;
};

export type UploadOptions = {
  /** Called with 0 to 1 as the file goes up. */
  onProgress?: (fraction: number) => void;
  signal?: AbortSignal;
};

export interface PipelineClient {
  /** Uploads the file and starts its job. Resolves once the upload is done. */
  createJob(file: File, options?: UploadOptions): Promise<Job>;
  /** The job, or null if there is none with that id for this learner. */
  getJob(id: string): Promise<Job | null>;
  /** The parts found, once the split is done. Empty before that. */
  listStems(jobId: string): Promise<Stem[]>;
  /** A URL the browser can play for one stem. */
  stemAudioUrl(jobId: string, stemId: string): Promise<string>;
  /**
   * The arranger's tab for a finished job, which is the lesson (DAR-13).
   *
   * Separate from getJob because it is a file rather than a column and it is
   * read once, where the row is polled. Only a job with status "ready" has one.
   */
  lessonTab(jobId: string): Promise<Tab>;
  /** Sends the picked stem on to transcription. */
  pickStem(jobId: string, stemId: string): Promise<void>;
  /** Runs a failed stage again from its input. */
  retryStage(jobId: string, stage: WorkStage): Promise<void>;
  /**
   * How often a running job is worth re-reading, in milliseconds. Left to
   * ./context.tsx when a client has no view on it.
   *
   * The two clients differ by more than taste. The mock works a job's state out
   * from the clock, so how often it is read is how smooth its bars look. The
   * real one reads a row that changes a handful of times in a minute, where the
   * same rate would be a lot of queries to watch nothing happen.
   */
  readonly pollMs?: number;
}

export function stageOf(job: Job, id: StageId): StageState {
  return job.stages.find((s) => s.id === id)!;
}
