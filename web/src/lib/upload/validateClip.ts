// Which files the upload screen takes (DAR-6). Checked in the browser before
// anything is sent, so a wrong file is turned away at once. The pipeline
// checks again; this only saves the learner a wasted upload.

/**
 * The largest file we take. 500 MB is the number on the "Home and upload"
 * board, and it holds about five minutes of phone video at 1080p. The pipeline
 * caps its download at the same figure (MAX_DOWNLOAD_BYTES in supa.py), so
 * nothing gets through here only to be refused after the upload.
 *
 * There is a third copy of this number that is not in the repository: the
 * global file size limit under Storage settings in the Supabase dashboard. It
 * is the only one that can actually stop an upload, and it has to be at least
 * this big. A free project cannot go above 50 MB, so a free project cannot
 * honour the figure below.
 */
export const MAX_UPLOAD_BYTES = 500 * 1024 * 1024;

/**
 * How long a clip may run. The same two numbers as MIN_SECONDS and MAX_SECONDS
 * in pipeline/musictutor/media.py, which is where they are enforced: extraction
 * measures the file and fails the job for anything outside them.
 *
 * They are repeated here so a learner finds out before the upload rather than
 * after it. A browser can read most clips' length from their metadata in a few
 * milliseconds, and when it cannot (some .mov and .m4a files) the check is
 * skipped and the pipeline has the last word.
 */
export const MIN_CLIP_SECONDS = 5;
export const MAX_CLIP_SECONDS = 300;

export type ClipKind = 'video' | 'audio';

/** Extensions we take, with the MIME types browsers report for them. */
const ACCEPTED: Record<string, { kind: ClipKind; types: string[] }> = {
  mp4: { kind: 'video', types: ['video/mp4'] },
  mov: { kind: 'video', types: ['video/quicktime'] },
  webm: { kind: 'video', types: ['video/webm', 'audio/webm'] },
  mp3: { kind: 'audio', types: ['audio/mpeg', 'audio/mp3'] },
  m4a: { kind: 'audio', types: ['audio/mp4', 'audio/x-m4a', 'audio/m4a', 'audio/aac'] },
  wav: { kind: 'audio', types: ['audio/wav', 'audio/x-wav', 'audio/wave', 'audio/vnd.wave'] },
};

/** For the file picker's accept attribute. */
export const ACCEPT_ATTR = [
  ...Object.keys(ACCEPTED).map((ext) => `.${ext}`),
  ...Object.values(ACCEPTED).flatMap((a) => a.types),
].join(',');

/** The formats line under the drop zone. */
export const FORMATS_LABEL = 'MP4, MOV, WEBM, MP3, M4A or WAV';

export type ClipFile = Pick<File, 'name' | 'size' | 'type'>;

export type ClipProblem = 'type' | 'size' | 'refused' | 'empty' | 'count' | 'short' | 'long';

export type ClipCheck = { ok: true; kind: ClipKind } | { ok: false; problem: ClipProblem };

/**
 * Thrown when a clip is turned away after the drop zone has already taken it,
 * which is where the length check happens: reading a clip's length needs the
 * browser to load its metadata, and that is not something a drop handler can
 * wait for.
 *
 * It carries the problem rather than a message so the screen shows the same
 * words as any other refusal, instead of "the upload stopped".
 */
export class ClipRejected extends Error {
  readonly problem: ClipProblem;
  constructor(problem: ClipProblem) {
    super(`Clip refused: ${problem}`);
    this.name = 'ClipRejected';
    this.problem = problem;
  }
}

export function extensionOf(name: string): string {
  const dot = name.lastIndexOf('.');
  return dot > 0 ? name.slice(dot + 1).toLowerCase() : '';
}

/**
 * The extension decides, because browsers leave the MIME type blank for some
 * of these (.m4a and .mov on several systems). With no extension, a known
 * MIME type is enough.
 */
export function checkClip(file: ClipFile): ClipCheck {
  const ext = extensionOf(file.name);
  const byExt = ACCEPTED[ext];
  const byType = ext ? undefined : Object.values(ACCEPTED).find((a) => a.types.includes(file.type.toLowerCase()));
  const accepted = byExt ?? byType;
  if (!accepted) return { ok: false, problem: 'type' };
  if (file.size === 0) return { ok: false, problem: 'empty' };
  if (file.size > MAX_UPLOAD_BYTES) return { ok: false, problem: 'size' };
  return { ok: true, kind: accepted.kind };
}

/**
 * Whether a filename or a storage path names a video or a song.
 *
 * Video is the fallback, because an extension this does not know came from the
 * pipeline's longer list (it takes .flac and .mkv among others) and the answer
 * decides nothing more than a word on a card.
 */
export function kindOf(name: string): ClipKind {
  return ACCEPTED[extensionOf(name)]?.kind ?? 'video';
}

/** A drop or a pick: one clip at a time. */
export function checkSelection(files: ArrayLike<ClipFile>): ClipCheck & { file?: ClipFile } {
  if (files.length !== 1) return { ok: false, problem: 'count' };
  const file = files[0];
  return { ...checkClip(file), file };
}

/**
 * Whether a clip's length is one we can work with, or null if it is fine.
 *
 * A browser that could not read the length passes null, and gets null back: an
 * unknown length is not a reason to refuse, it is a reason to let the pipeline
 * decide.
 */
export function checkDuration(seconds: number | null): ClipProblem | null {
  if (seconds === null || !Number.isFinite(seconds)) return null;
  if (seconds < MIN_CLIP_SECONDS) return 'short';
  if (seconds > MAX_CLIP_SECONDS) return 'long';
  return null;
}

/** 12_400_000 → "12.4 MB"; under 1 MB shows KB. */
export function fileSize(bytes: number): string {
  const mb = bytes / (1024 * 1024);
  if (mb >= 100) return `${Math.round(mb)} MB`;
  if (mb >= 1) return `${mb.toFixed(1)} MB`;
  return `${Math.max(1, Math.round(bytes / 1024))} KB`;
}

/** What went wrong, in plain words, for the drop zone. */
export function problemText(problem: ClipProblem, file?: ClipFile): { title: string; body: string } {
  switch (problem) {
    case 'type': {
      const ext = file ? extensionOf(file.name).toUpperCase() : '';
      return {
        title: 'We can’t use that kind of file',
        body: `${ext ? `${file!.name} is a ${ext} file. ` : ''}Try a video or song saved as ${FORMATS_LABEL}.`,
      };
    }
    case 'size':
      return {
        title: 'That file is too big',
        body: `${file!.name} is ${fileSize(file!.size)}. The limit is ${fileSize(MAX_UPLOAD_BYTES)}, so try a shorter clip.`,
      };
    case 'refused':
      return {
        title: 'That file is too big',
        body: `Storage turned ${file?.name ?? 'it'} away at ${fileSize(file?.size ?? 0)}. Try a shorter clip while we sort the limit out.`,
      };
    case 'empty':
      return { title: 'That file is empty', body: `${file?.name ?? 'It'} has nothing in it. Try saving it again, or pick another clip.` };
    case 'count':
      return { title: 'One clip at a time', body: 'Drop a single video or song. You can add the next one after this.' };
    case 'short':
      return {
        title: 'That clip is too short',
        body: `${file?.name ?? 'It'} runs under ${MIN_CLIP_SECONDS} seconds. There isn’t enough playing in it to build a lesson from.`,
      };
    case 'long':
      return {
        title: 'That clip is too long',
        body: `We can take up to ${MAX_CLIP_SECONDS / 60} minutes at a time. Trim it to the part you want to learn and try again.`,
      };
  }
}
