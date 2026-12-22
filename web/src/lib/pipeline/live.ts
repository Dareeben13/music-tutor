import type { KyInstance } from 'ky';
import type { SupabaseClient } from '@supabase/supabase-js';
import { asApiError } from '../api';
import { parseTab, TabUnreadable, type Tab } from '../lesson/tab';
import type { Lesson } from '../library/types';
import { ClipRejected, checkClip, checkDuration } from '../upload/validateClip';
import { JobError, type Durations } from './machine';
import { JOB_COLUMNS, jobFromRow, stageSeconds, type JobRow } from './fromRow';
import { stemPathOf, stemsFromRow, type StemRow } from './stems';
import { lessonFromJob } from './toLesson';
import { UploadFailed, uploadFile } from './uploadFile';
import type { Job, PipelineClient, Stem, UploadOptions, WorkStage } from './types';

// The real pipeline client: Supabase for reading and ky for the endpoints that
// do work. It is what createPipelineClient() returns once a project and an API
// URL are configured.
//
// Three services, split by what each is good at. The job row is read straight
// from Postgres, because RLS already scopes it to its owner and an endpoint in
// front of a select would add a hop and nothing else. The file goes straight to
// storage, because routing it through Modal would mean paying for the bytes
// twice. Only the steps that need the service key, create_job, start_job and
// pick_stem, go through the pipeline.

/** A job id is a uuid. The Library's sample lessons are not, and must not be queried. */
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

type CreateJobResponse = {
  job_id: string;
  /** Signed, and the only place the upload may go. Good for two hours. */
  upload_url: string;
  min_seconds: number;
  max_seconds: number;
};

export type LivePipelineOptions = {
  api: KyInstance;
  supabase: SupabaseClient;
  /** Where lessons go as jobs move along. */
  library?: { upsert(lesson: Lesson): void };
  /** Reads a clip's length in the browser, so a long one is refused before it goes up. */
  probeDuration?: (file: File) => Promise<number | null>;
  /** Swapped out in tests, which have no XMLHttpRequest worth driving. */
  upload?: typeof uploadFile;
  now?: () => number;
};

export class LivePipelineClient implements PipelineClient {
  private api: KyInstance;
  private supabase: SupabaseClient;
  private library?: LivePipelineOptions['library'];
  private probe?: (file: File) => Promise<number | null>;
  private upload: typeof uploadFile;
  private now: () => number;

  /** Set by createJob so the first screen after an upload knows the clip's length. */
  private durationHints = new Map<string, number>();

  /**
   * A job row changes about six times from upload to lesson, so there is little
   * to catch by asking faster. The stage bars in between are estimates that move
   * on their own, and the CSS transition on the fill carries them between reads.
   */
  readonly pollMs = 1_500;

  constructor(o: LivePipelineOptions) {
    this.api = o.api;
    this.supabase = o.supabase;
    this.library = o.library;
    this.probe = o.probeDuration;
    this.upload = o.upload ?? uploadFile;
    this.now = o.now ?? Date.now;
  }

  async createJob(file: File, { onProgress, signal }: UploadOptions = {}): Promise<Job> {
    const check = checkClip(file);
    if (!check.ok) throw new ClipRejected(check.problem);

    // Length is checked here and not in the drop zone because reading it means
    // loading the clip's metadata, which a drop handler cannot wait for. Getting
    // it wrong costs the whole upload, so it happens before the first request.
    const durationSec = await this.probe?.(file).catch(() => null);
    const tooLongOrShort = checkDuration(durationSec ?? null);
    if (tooLongOrShort) throw new ClipRejected(tooLongOrShort);

    const opened = await this.call<CreateJobResponse>('create_job', {
      filename: file.name,
      size_bytes: file.size,
    });

    // No token read here on purpose. The upload can run for minutes, and the
    // session token that was valid when it started is checked by storage only
    // once the last byte is in. The signed URL does not have that problem.
    try {
      await this.upload({ url: opened.upload_url, file, onProgress, signal });
    } catch (error) {
      // Storage has its own size cap, set per project, and it is the one that
      // counts. checkClip should have caught anything over it already, so a
      // 413 here means the two numbers have drifted apart. Say what happened
      // rather than blaming the connection: the learner waited out the whole
      // upload to get this, and "try again" is the one thing that will not work.
      if (error instanceof UploadFailed && error.status === 413) throw new ClipRejected('refused');
      throw error;
    }

    // start_job rather than the upload finishing is what sets the pipeline
    // going, so that a job whose upload died halfway cannot be mistaken for one
    // ready to process. The endpoint checks the file arrived before it spawns.
    await this.call('start_job', { job_id: opened.job_id });

    if (durationSec) this.durationHints.set(opened.job_id, durationSec);

    const job = await this.getJob(opened.job_id);
    if (!job) throw new JobError('The job was started but could not be read back.');
    return job;
  }

  async getJob(id: string): Promise<Job | null> {
    // A Library sample lesson has a slug for an id. Handing one to Postgres as a
    // uuid is an error, not an empty result, so it never gets that far.
    if (!UUID.test(id)) return null;

    const { data, error } = await this.supabase
      .from('jobs')
      .select(JOB_COLUMNS)
      .eq('id', id)
      .maybeSingle<JobRow>();

    // RLS turns somebody else's job into no rows rather than a refusal, so null
    // covers both "no such job" and "not yours", the same as the pipeline does.
    if (error) throw new JobError(error.message);
    if (!data) return null;

    const job = jobFromRow(data, { now: this.now(), durationHint: this.durationHints.get(id) });
    // Keeps the Library's cards moving while a job runs. The lessons API will
    // read these from the table itself one day (DAR-13); until then whoever
    // looked at the job last is what keeps the card honest.
    this.library?.upsert(lessonFromJob(job, [], durationsFor(job.durationSec)));
    return job;
  }

  async listStems(jobId: string): Promise<Stem[]> {
    // Empty for any job that has not been separated yet, which is every job
    // before awaiting_pick. The picker only asks once the row says the parts
    // are there, so an empty list here means the separator found nothing.
    return stemsFromRow(await this.stemRows(jobId));
  }

  async stemAudioUrl(jobId: string, stemId: string): Promise<string> {
    // The path comes out of the row rather than being rebuilt from the ids.
    // Every object in the bucket starts with its owner's user id, which this
    // side does not have to hand, and a guessed path is one storage refuses.
    const path = stemPathOf(await this.stemRows(jobId), stemId);
    if (!path) throw new JobError(`No audio for part ${stemId}`);

    // Signed rather than public: the bucket is private, and a learner's clip
    // should not be readable by anyone who can guess a uuid. An hour outlasts
    // any sitting at the picker and expires long before a link gets shared.
    const { data, error } = await this.supabase.storage.from('media').createSignedUrl(path, 3600);
    if (error || !data) throw new JobError(`No audio for part ${stemId}`);
    return data.signedUrl;
  }

  async lessonTab(jobId: string): Promise<Tab> {
    // The path comes off the row rather than being rebuilt from the ids, for
    // the same reason the stems' does: every object in the bucket starts with
    // its owner's user id, which this side does not have.
    const path = await this.tabPath(jobId);
    if (!path) throw new JobError('This lesson has not been built yet.');

    // Downloaded rather than signed and fetched. The file is small, it is read
    // once, and download goes through the session that RLS already scopes, so
    // there is no URL to leak and nothing to expire mid-lesson.
    const { data, error } = await this.supabase.storage.from('media').download(path);
    if (error || !data) throw new JobError('The lesson could not be opened.');

    try {
      return parseTab(JSON.parse(await data.text()));
    } catch (problem) {
      // A tab this build cannot read is worth saying plainly. It means the
      // arranger and this browser disagree about the file, which retrying will
      // not fix, so it does not pretend to be a network error.
      if (problem instanceof TabUnreadable) throw new JobError(problem.message);
      throw new JobError('The lesson could not be read.');
    }
  }

  /** Where the arranger put this job's tab, or null if it never ran. */
  private async tabPath(jobId: string): Promise<string | null> {
    if (!UUID.test(jobId)) return null;
    const { data, error } = await this.supabase
      .from('jobs')
      .select('arrangement')
      .eq('id', jobId)
      .maybeSingle<{ arrangement: { tab_path?: string } | null }>();
    if (error) throw new JobError(error.message);
    return data?.arrangement?.tab_path ?? null;
  }

  /** Just the stem_paths column, for the two methods that need the paths and nothing else. */
  private async stemRows(jobId: string): Promise<Record<string, StemRow> | null> {
    if (!UUID.test(jobId)) return null;
    const { data, error } = await this.supabase
      .from('jobs')
      .select('stem_paths')
      .eq('id', jobId)
      .maybeSingle<{ stem_paths: Record<string, StemRow> | null }>();
    if (error) throw new JobError(error.message);
    return data?.stem_paths ?? null;
  }

  async pickStem(jobId: string, stemId: string): Promise<void> {
    // Through the pipeline rather than straight into the row. Recording the
    // choice and starting the stage that reads it are one decision, and only
    // the service key can do the second half, so a browser writing picked_stem
    // on its own left a job that said a part had been picked and then sat
    // there. Migration 0009 took the column's grant away to match.
    await this.call<{ job_id: string }>('pick_stem', { job_id: jobId, stem: stemId });
  }

  async retryStage(jobId: string, stage: WorkStage): Promise<void> {
    // The stage is sent for the pipeline to check, not to obey. It works out
    // which stage to run from the row's outputs, and refuses if that is not
    // this one, because a screen acting on a poll from a minute ago would
    // otherwise re-run a stage that has since finished.
    await this.call<{ stage: string }>('retry_job', { job_id: jobId, stage });
  }

  // ---- plumbing ----

  /** One POST to the pipeline, with ky's error turned into something readable. */
  private async call<T>(path: string, body: unknown): Promise<T> {
    try {
      return await this.api.post(path, { json: body }).json<T>();
    } catch (error) {
      throw asApiError(error);
    }
  }
}

/**
 * The stage weights lessonFromJob uses to turn per-stage progress into one
 * number for a Library card. Milliseconds, because that is what the mock's
 * Durations are measured in.
 */
export function durationsFor(durationSec: number): Durations {
  return {
    extract: stageSeconds(durationSec, 'extract') * 1000,
    separate: stageSeconds(durationSec, 'separate') * 1000,
    transcribe: stageSeconds(durationSec, 'transcribe') * 1000,
    arrange: stageSeconds(durationSec, 'arrange') * 1000,
  };
}
