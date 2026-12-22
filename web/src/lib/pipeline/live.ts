import type { KyInstance } from 'ky';
import type { SupabaseClient } from '@supabase/supabase-js';
import { asApiError } from '../api';
import type { AuthClient } from '../auth/types';
import type { Lesson } from '../library/types';
import { ClipRejected, checkClip, checkDuration } from '../upload/validateClip';
import { JobError, type Durations } from './machine';
import { JOB_COLUMNS, jobFromRow, stageSeconds, type JobRow } from './fromRow';
import { lessonFromJob } from './toLesson';
import { uploadFile } from './uploadFile';
import type { Job, PipelineClient, Stem, UploadOptions, WorkStage } from './types';

// The real pipeline client: Supabase for reading and ky for the endpoints that
// do work. It is what createPipelineClient() returns once a project and an API
// URL are configured.
//
// Three services, split by what each is good at. The job row is read straight
// from Postgres, because RLS already scopes it to its owner and an endpoint in
// front of a select would add a hop and nothing else. The file goes straight to
// storage, because routing it through Modal would mean paying for the bytes
// twice. Only the two steps that need the service key, create_job and start_job,
// go through the pipeline.
//
// What is not here yet is everything after extraction. DAR-7 separates the
// stems, DAR-9 transcribes, and until they exist a real job stops at
// "extracted": listStems has nothing to list and retryStage has no endpoint to
// call. Those methods say so rather than pretending.

/** A job id is a uuid. The Library's sample lessons are not, and must not be queried. */
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

type CreateJobResponse = {
  job_id: string;
  bucket: string;
  path: string;
  min_seconds: number;
  max_seconds: number;
};

export type LivePipelineOptions = {
  api: KyInstance;
  supabase: SupabaseClient;
  auth: Pick<AuthClient, 'accessToken'>;
  /** The project URL, for the storage upload. */
  supabaseUrl: string;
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
  private auth: Pick<AuthClient, 'accessToken'>;
  private supabaseUrl: string;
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
    this.auth = o.auth;
    this.supabaseUrl = o.supabaseUrl;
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

    const accessToken = await this.token();
    await this.upload({
      supabaseUrl: this.supabaseUrl,
      bucket: opened.bucket,
      path: opened.path,
      file,
      accessToken,
      onProgress,
      signal,
    });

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

  async listStems(_jobId: string): Promise<Stem[]> {
    // DAR-7 writes stem_paths. Until it does, a job never reaches awaiting_pick,
    // so nothing asks this and an empty list is the honest answer.
    return [];
  }

  async stemAudioUrl(jobId: string, stemId: string): Promise<string> {
    const { data, error } = await this.supabase.storage
      .from('media')
      .createSignedUrl(`${jobId}/stems/${stemId}.wav`, 3600);
    if (error || !data) throw new JobError(`No audio for part ${stemId}`);
    return data.signedUrl;
  }

  async pickStem(jobId: string, stemId: string): Promise<void> {
    // picked_stem is the one column a learner may write (migration 0007). What
    // it cannot do is move the row on to transcribing, which needs the service
    // key, so this records the choice and DAR-8's endpoint will act on it.
    const { error } = await this.supabase.from('jobs').update({ picked_stem: stemId }).eq('id', jobId);
    if (error) throw new JobError(error.message);
  }

  async retryStage(_jobId: string, stage: WorkStage): Promise<void> {
    // Deliberately not faked. A retry has to re-run a stage from its input,
    // which only the pipeline can do, and a button that silently did nothing
    // would be worse than one that says why (DAR-7).
    throw new JobError(`Retrying the ${stage} stage needs an endpoint that does not exist yet.`);
  }

  // ---- plumbing ----

  private async token(): Promise<string> {
    const token = await this.auth.accessToken();
    if (!token) throw new JobError('Sign in first');
    return token;
  }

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
