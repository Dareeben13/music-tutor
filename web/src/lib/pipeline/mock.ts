import type { AuthClient } from '../auth/types';
import type { Lesson } from '../library/types';
import { ClipRejected, checkClip, checkDuration, type ClipKind } from '../upload/validateClip';
import {
  deriveJob,
  DEV_DURATIONS,
  JobError,
  pickStem,
  recordAt,
  retryStage,
  startJob,
  stemsOf,
  type Durations,
  type FailPlan,
  type JobRecord,
  type NewJob,
  type StemSpec,
  type Target,
} from './machine';
import type { Tab } from '../lesson/tab';
import { mockTab } from './mockTab';
import { STEM_NAME, STEM_ORDER, teachable } from './stems';
import { encodeWav, envelope, normalise, rmsDb, synthStem } from './synth';
import { lessonFromJob } from './toLesson';
import type { Job, PipelineClient, Source, Stem, UploadOptions, WorkStage } from './types';

// A stand-in for the pipeline, for development and tests. Jobs walk through
// the stages on the clock (see ./machine.ts), are kept in storage per signed-in
// email so they carry on across reloads, can be told to fail a stage, and
// serve generated audio for each stem. Every change is written into the
// Library as a lesson.

type Storage = Pick<globalThis.Storage, 'getItem' | 'setItem' | 'removeItem'>;

const KEY_PREFIX = 'tutor.mock.jobs:';

/** Which parts a mock clip splits into, and how loud each is. 0 means not found. */
export type Mix = Partial<Record<Source, number>>;

/** A full band where the singer is only faint bleed: vocals come back near-silent, no piano. */
export const BAND_MIX: Mix = { guitar: 1, bass: 1, other: 1, drums: 1, vocals: 0.004 };
/** Four clear parts and nothing else, as on the picker board. */
export const FOUR_PARTS_MIX: Mix = { guitar: 1, bass: 1, other: 1, drums: 1 };

export type MockPipelineOptions = {
  storage: Storage;
  auth: Pick<AuthClient, 'getSession'>;
  /** Where lessons go as jobs move along. */
  library?: { upsert(lesson: Lesson): void; get(id: string): Promise<Lesson | null> };
  now?: () => number;
  durations?: Durations;
  /** How long a fake upload takes for a file of this size, in ms. */
  uploadMs?: (bytes: number) => number;
  /** Probes a file's length; the mock guesses from the size if this gives up. */
  probeDuration?: (file: File) => Promise<number | null>;
  /** Pushes changes on a timer. Tests turn it off and call tick(). */
  autoTick?: boolean;
  tickMs?: number;
};

function hash(s: string): number {
  let h = 2166136261;
  for (let i = 0; i < s.length; i++) h = Math.imul(h ^ s.charCodeAt(i), 16777619);
  return h >>> 0;
}

/** Makes the stems a mock clip will split into, with waveforms from their real samples. */
export function mockStems(seed: number, mix: Mix): { stems: StemSpec[]; waveform: number[] } {
  const sources = STEM_ORDER.filter((s) => (mix[s] ?? 0) > 0);
  const samples = sources.map((s) => synthStem(s, seed, mix[s]));
  const mixed = new Float32Array(samples[0]?.length ?? 0);
  for (const a of samples) for (let i = 0; i < a.length; i++) mixed[i] += a[i] / 2;
  const envs = normalise([envelope(mixed), ...samples.map((a) => envelope(a))]);
  return {
    waveform: envs[0],
    stems: sources.map((source, i) => ({
      id: source,
      source,
      name: STEM_NAME[source],
      waveform: envs[i + 1],
      rmsDb: Math.round(rmsDb(samples[i]) * 10) / 10,
      teachable: teachable(source),
      gain: mix[source]!,
    })),
  };
}

let idCounter = 0;
function newId(title: string): string {
  idCounter += 1;
  const slug = title.replace(/\.[^.]+$/, '').toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '').slice(0, 24) || 'clip';
  return `${slug}-${Date.now().toString(36)}${idCounter.toString(36)}`;
}

export class MockPipelineClient implements PipelineClient {
  private storage: Storage;
  private auth: Pick<AuthClient, 'getSession'>;
  private library?: MockPipelineOptions['library'];
  private now: () => number;
  readonly durations: Durations;
  private uploadMs: (bytes: number) => number;
  private probe?: (file: File) => Promise<number | null>;
  private autoTick: boolean;
  private tickMs: number;

  /**
   * Fast, because a mock stage lasts four to sixteen seconds and its bar is
   * worked out from the clock: how often a screen reads it is how smooth it
   * looks. Nothing leaves the browser, so the only cost is arithmetic.
   */
  readonly pollMs = 250;

  private last = new Map<string, string>();
  private timer: ReturnType<typeof setInterval> | null = null;
  private audio = new Map<string, string>();
  private nextFail: FailPlan | undefined;
  private nextMix: Mix | undefined;

  constructor(o: MockPipelineOptions) {
    this.storage = o.storage;
    this.auth = o.auth;
    this.library = o.library;
    this.now = o.now ?? Date.now;
    this.durations = o.durations ?? DEV_DURATIONS;
    this.uploadMs = o.uploadMs ?? ((b) => Math.min(4_000, Math.max(900, b / 4_000)));
    this.probe = o.probeDuration;
    this.autoTick = o.autoTick ?? true;
    this.tickMs = o.tickMs ?? 250;
    // Pick up jobs left running before a reload.
    this.ensureTicking();
  }

  // ---- PipelineClient ----

  async createJob(file: File, { onProgress, signal }: UploadOptions = {}): Promise<Job> {
    const check = checkClip(file);
    if (!check.ok) throw new ClipRejected(check.problem);
    if (!this.key()) throw new JobError('Sign in first');

    // Probed before the upload, as the real client does, so that a clip the
    // pipeline would turn away is turned away here too. Development that only
    // ever sees clips of the right length is development that never meets this.
    const probed = (await this.probe?.(file).catch(() => null)) ?? null;
    const tooLongOrShort = checkDuration(probed);
    if (tooLongOrShort) throw new ClipRejected(tooLongOrShort);

    const started = this.now();
    await fakeUpload(this.uploadMs(file.size), onProgress, signal);
    const durationSec = probed ?? guessDuration(file.size, check.kind);

    const seed = hash(file.name + file.size);
    const { stems, waveform } = mockStems(seed, this.nextMix ?? BAND_MIX);
    const base: NewJob = {
      id: newId(file.name),
      title: file.name,
      kind: check.kind,
      sizeBytes: file.size,
      durationSec: Math.round(durationSec),
      uploadSec: Math.max(1, Math.round((this.now() - started) / 1000)),
      seed,
      waveform,
      stems,
      failPlan: this.nextFail,
    };
    this.nextFail = undefined;
    this.nextMix = undefined;
    const rec = startJob(base, this.now(), this.durations);
    this.save(rec);
    this.tick();
    return this.derive(rec);
  }

  async getJob(id: string): Promise<Job | null> {
    const rec = await this.find(id);
    return rec ? this.derive(rec) : null;
  }

  async listStems(jobId: string): Promise<Stem[]> {
    const rec = await this.find(jobId);
    return rec ? stemsOf(rec, this.derive(rec)) : [];
  }

  async stemAudioUrl(jobId: string, stemId: string): Promise<string> {
    const rec = await this.find(jobId);
    const stem = rec?.stems.find((s) => s.id === stemId);
    if (!rec || !stem) throw new JobError(`No part ${stemId}`);
    const key = `${jobId}/${stemId}`;
    let url = this.audio.get(key);
    if (!url) {
      const wav = encodeWav(synthStem(stem.source, rec.seed, stem.gain));
      url = URL.createObjectURL(new Blob([wav], { type: 'audio/wav' }));
      this.audio.set(key, url);
    }
    return url;
  }

  async lessonTab(jobId: string): Promise<Tab> {
    const rec = await this.require(jobId);
    // Built from the same seed as the audio, so the dots on the neck land on
    // the notes coming out of the speakers.
    return mockTab(rec.seed);
  }

  async pickStem(jobId: string, stemId: string): Promise<void> {
    const rec = await this.require(jobId);
    this.save(pickStem(rec, stemId, this.now(), this.durations));
    this.tick();
  }

  async retryStage(jobId: string, stage: WorkStage): Promise<void> {
    const rec = await this.require(jobId);
    this.save(retryStage(rec, stage, this.now(), this.durations));
    this.tick();
  }

  // ---- Clock ----

  /**
   * Works out every job's state now and writes what changed into the Library.
   *
   * The screens do not come through here. They read getJob on React Query's
   * interval, which derives the same state from the same clock, so the only
   * reason this loop exists is the Library: its cards have to keep moving while
   * the learner is looking at a different screen entirely.
   */
  tick() {
    const recs = this.readAll();
    let running = false;
    for (const rec of recs) {
      const job = this.derive(rec);
      if (job.status === 'running' && rec.heldAt === undefined) running = true;
      const json = JSON.stringify(job);
      if (this.last.get(job.id) === json) continue;
      this.last.set(job.id, json);
      this.library?.upsert(lessonFromJob(job, stemsOf(rec, job), this.durations));
    }
    if (!running) this.stopTicking();
  }

  private ensureTicking() {
    if (!this.autoTick || this.timer) return;
    this.timer = setInterval(() => this.tick(), this.tickMs);
  }

  private stopTicking() {
    if (this.timer) clearInterval(this.timer);
    this.timer = null;
  }

  // ---- Dev and test controls ----

  /** The next upload fails at this stage, this far in (0 to 1). */
  devFailNext(stage: WorkStage, at = 0.41) {
    this.nextFail = { stage, at };
  }

  /** The next upload splits into these parts. */
  devMixNext(mix: Mix) {
    this.nextMix = mix;
  }

  /**
   * A job frozen at a given state, for the dev state bar. Retrying or picking
   * sets it running again from there.
   */
  devCreate(target: Target, { mix = BAND_MIX, title = 'ig_solo_screenrec.mp4', durationSec = 48, sizeBytes = 13_002_342, id }: { mix?: Mix; title?: string; durationSec?: number; sizeBytes?: number; id?: string } = {}): Job {
    const seed = hash(title);
    const { stems, waveform } = mockStems(seed, mix);
    const now = this.now();
    const rec: JobRecord = {
      ...recordAt({ id: id ?? newId(title), title, kind: 'video', sizeBytes, durationSec, uploadSec: 4, seed, waveform, stems }, target, now, this.durations),
      heldAt: now,
    };
    this.save(rec);
    this.tick();
    return this.derive(rec);
  }

  // ---- Storage ----

  private derive(rec: JobRecord): Job {
    return deriveJob(rec, this.now(), this.durations);
  }

  private key(): string | null {
    const email = this.auth.getSession()?.email;
    return email ? KEY_PREFIX + email.toLowerCase() : null;
  }

  private readAll(): JobRecord[] {
    const key = this.key();
    const raw = key ? this.storage.getItem(key) : null;
    if (!raw) return [];
    try {
      return JSON.parse(raw) as JobRecord[];
    } catch {
      return [];
    }
  }

  private save(rec: JobRecord) {
    const key = this.key();
    if (!key) return;
    const all = this.readAll().filter((r) => r.id !== rec.id);
    this.storage.setItem(key, JSON.stringify([...all, rec]));
    this.ensureTicking();
  }

  private async require(id: string): Promise<JobRecord> {
    const rec = await this.find(id);
    if (!rec) throw new JobError(`No job ${id}`);
    return rec;
  }

  /** A stored job, or one made up for a Library sample clip that has none. */
  private async find(id: string): Promise<JobRecord | null> {
    const rec = this.readAll().find((r) => r.id === id);
    if (rec) return rec;
    const adopted = await this.adopt(id);
    if (adopted) this.save(adopted);
    return adopted;
  }

  /**
   * The Library's sample lessons were never uploaded, so they have no job.
   * Give a processing or pick-a-part sample one at the same point, so its
   * card opens a working screen.
   */
  private async adopt(id: string): Promise<JobRecord | null> {
    const lesson = await this.library?.get(id);
    if (!lesson || (lesson.status !== 'processing' && lesson.status !== 'ready')) return null;
    const seed = hash(lesson.title);
    const mix: Mix =
      lesson.status === 'ready'
        ? Object.fromEntries(lesson.parts.map((p) => [p.instrument === 'keys' ? 'other' : p.instrument === 'other' ? 'drums' : p.instrument, 1]))
        : BAND_MIX;
    const { stems, waveform } = mockStems(seed, mix);
    const ext = lesson.title.split('.').pop() ?? '';
    const kind: ClipKind = ['mp3', 'm4a', 'wav'].includes(ext) ? 'audio' : 'video';
    const base: NewJob = { id, title: lesson.title, kind, sizeBytes: lesson.durationSec * 270_000, durationSec: lesson.durationSec, uploadSec: 5, seed, waveform, stems };
    const target: Target =
      lesson.status === 'ready'
        ? { stage: 'pick' }
        : { stage: ({ audio: 'extract', separating: 'separate', notes: 'transcribe', lesson: 'arrange' } as const)[lesson.stage], percent: lesson.percent };
    const rec = recordAt(base, target, this.now(), this.durations);
    return { ...rec, createdAt: Date.parse(lesson.uploadedAt) };
  }
}

/** Ticks progress from 0 to 1 over `ms`, or rejects with AbortError when aborted. */
function fakeUpload(ms: number, onProgress?: (f: number) => void, signal?: AbortSignal): Promise<void> {
  return new Promise((resolve, reject) => {
    // Declared up here because abort() can run before the interval is set, on a
    // signal that was already aborted when this was called. Reading `timer` in
    // that order is a ReferenceError, which the upload screen would then show as
    // a failed upload rather than a cancelled one.
    let timer: ReturnType<typeof setInterval> | undefined;
    const abort = () => {
      if (timer !== undefined) clearInterval(timer);
      reject(new DOMException('Upload cancelled', 'AbortError'));
    };
    if (signal?.aborted) return abort();
    const start = Date.now();
    onProgress?.(0);
    timer = setInterval(() => {
      const f = Math.min(1, (Date.now() - start) / Math.max(1, ms));
      onProgress?.(f);
      if (f >= 1) {
        clearInterval(timer);
        signal?.removeEventListener('abort', abort);
        resolve();
      }
    }, Math.min(80, Math.max(5, ms / 20)));
    signal?.addEventListener('abort', abort, { once: true });
  });
}

/** About 2 MB a minute for audio, 25 MB a minute for phone video. */
function guessDuration(bytes: number, kind: ClipKind): number {
  const perSec = kind === 'audio' ? 32_000 : 420_000;
  return Math.min(300, Math.max(20, bytes / perSec));
}
