import { useEffect, useMemo, useRef, useState, type DragEvent } from 'react';
import { PATHS, lessonPath, processingPath } from '../../app/routes';
import { useReportScreenState } from '../../app/screenState';
import { useLessons } from '../../lib/library/context';
import { sortLessons } from '../../lib/library/filters';
import type { InProgressLesson } from '../../lib/library/types';
import { usePipeline } from '../../lib/pipeline/context';
import { Link, useRouter } from '../../lib/router';
import {
  ACCEPT_ATTR,
  ClipRejected,
  FORMATS_LABEL,
  MAX_UPLOAD_BYTES,
  checkSelection,
  fileSize,
  problemText,
  type ClipFile,
  type ClipProblem,
} from '../../lib/upload/validateClip';
import { AppHeader } from '../shell/AppHeader';

// Home: "What do you want to learn next?" with one large drop zone (DAR-6).
// Built from the "Home and upload" board, Cream theme. The streak card and
// chip wait on the habit features, as in the Library.

export type UploadDevState =
  | { kind: 'rejected'; problem: ClipProblem; file?: ClipFile }
  | { kind: 'uploading'; file: ClipFile; fraction: number };

type Zone =
  | { kind: 'idle' }
  | { kind: 'rejected'; problem: ClipProblem; file?: ClipFile }
  | { kind: 'uploading'; file: ClipFile; fraction: number; held?: boolean }
  | { kind: 'failed'; file: File };

// Decorative fretboard behind the zone: [string, % across, finger].
const DOTS: [number, number, 1 | 2 | 3 | 4][] = [
  [1, 10, 1],
  [3, 18, 3],
  [0, 24, 3],
  [2, 78, 2],
  [4, 84, 4],
  [5, 74, 1],
];

function greeting(hour: number) {
  if (hour < 12) return 'Good morning';
  if (hour < 18) return 'Good afternoon';
  return 'Good evening';
}

export function UploadScreen({ devState }: { devState?: UploadDevState }) {
  const client = usePipeline();
  const { navigate } = useRouter();
  const [zone, setZone] = useState<Zone>(() =>
    devState?.kind === 'uploading' ? { ...devState, held: true } : (devState ?? { kind: 'idle' }),
  );
  const [drag, setDrag] = useState(false);
  const dragDepth = useRef(0);
  const input = useRef<HTMLInputElement>(null);
  const upload = useRef<AbortController | null>(null);
  const hello = useMemo(() => greeting(new Date().getHours()), []);

  useReportScreenState(
    ({ idle: 'upload', rejected: 'upload-rejected', uploading: 'uploading', failed: 'upload-failed' } as const)[zone.kind],
  );

  // Closing the tab mid-upload loses it, so ask first. Leaving after is fine.
  const uploading = zone.kind === 'uploading' && !zone.held;
  useEffect(() => {
    if (!uploading) return;
    const warn = (e: BeforeUnloadEvent) => e.preventDefault();
    window.addEventListener('beforeunload', warn);
    return () => window.removeEventListener('beforeunload', warn);
  }, [uploading]);

  // A file dropped just outside the zone would otherwise replace the page with it.
  useEffect(() => {
    const stop = (e: globalThis.DragEvent) => e.preventDefault();
    window.addEventListener('dragover', stop);
    window.addEventListener('drop', stop);
    return () => {
      window.removeEventListener('dragover', stop);
      window.removeEventListener('drop', stop);
    };
  }, []);

  // Moving to another screen in the app lets the upload finish; it shows up in the Library.
  useEffect(() => () => void (upload.current = null), []);

  async function start(file: File) {
    const ctrl = new AbortController();
    upload.current = ctrl;
    setZone({ kind: 'uploading', file, fraction: 0 });
    try {
      const job = await client.createJob(file, {
        signal: ctrl.signal,
        onProgress: (fraction) => upload.current === ctrl && setZone({ kind: 'uploading', file, fraction }),
      });
      if (upload.current === ctrl) navigate(processingPath(job.id));
    } catch (e) {
      if (upload.current !== ctrl) return;
      upload.current = null;
      // Three different endings. A clip turned away for what it is reads the
      // same as one the drop zone refused, because it is the same refusal: the
      // length is simply not known until the browser has loaded its metadata.
      // Only a clip that failed on the way up is worth offering to retry, and a
      // cancelled one goes quietly back to an empty zone.
      if (e instanceof ClipRejected) setZone({ kind: 'rejected', problem: e.problem, file });
      else if ((e as Error).name === 'AbortError') setZone({ kind: 'idle' });
      else setZone({ kind: 'failed', file });
    }
  }

  function take(files: FileList | File[]) {
    const check = checkSelection(files);
    if (!check.ok) {
      setZone({ kind: 'rejected', problem: check.problem, file: check.file });
      return;
    }
    void start(check.file as File);
  }

  const busy = zone.kind === 'uploading';
  const onDragEnter = (e: DragEvent) => {
    e.preventDefault();
    if (busy) return;
    dragDepth.current += 1;
    setDrag(true);
  };
  const onDragOver = (e: DragEvent) => {
    e.preventDefault();
    e.dataTransfer.dropEffect = busy ? 'none' : 'copy';
  };
  const onDragLeave = () => {
    dragDepth.current = Math.max(0, dragDepth.current - 1);
    if (dragDepth.current === 0) setDrag(false);
  };
  const onDrop = (e: DragEvent) => {
    e.preventDefault();
    dragDepth.current = 0;
    setDrag(false);
    if (!busy) take(e.dataTransfer.files);
  };

  const choose = () => input.current?.click();
  const cancel = () => {
    upload.current?.abort();
  };

  return (
    <div className="app">
      <AppHeader />
      <main className="home">
        <div className="home__hello">{hello}</div>
        <h1 className="screen-title">What do you want to learn next?</h1>
        <p className="screen-lede">
          Drop in a video or song. We split out every instrument, you pick a part, and we teach it to you on guitar, one
          finger at a time.
        </p>

        <section
          aria-label="Upload a clip"
          className={`drop-zone spring${drag ? ' is-drag' : ''}${zone.kind === 'rejected' || zone.kind === 'failed' ? ' is-error' : ''}`}
          onDragEnter={onDragEnter}
          onDragOver={onDragOver}
          onDragLeave={onDragLeave}
          onDrop={onDrop}
        >
          <div className="drop-zone__art" aria-hidden="true">
            {[0, 1, 2, 3, 4, 5].map((s) => (
              <div key={s} className="drop-zone__string" style={{ top: `${16 + s * 13.6}%`, height: `${1 + s * 0.4}px` }} />
            ))}
            {DOTS.map(([s, x, f], i) => (
              <div
                key={i}
                className="drop-zone__dot spring"
                style={{ left: `${x}%`, top: `${16 + s * 13.6}%`, background: `var(--finger-${f})` }}
              >
                {f}
              </div>
            ))}
            <div className="drop-zone__glow" />
          </div>

          <input
            ref={input}
            type="file"
            accept={ACCEPT_ATTR}
            className="visually-hidden"
            tabIndex={-1}
            aria-hidden="true"
            onChange={(e) => {
              if (e.target.files) take(e.target.files);
              e.target.value = '';
            }}
          />

          {zone.kind === 'uploading' ? (
            <Uploading file={zone.file} fraction={zone.fraction} onCancel={cancel} />
          ) : (
            <ZoneMessage zone={zone} drag={drag} onChoose={choose} onRetry={zone.kind === 'failed' ? () => void start(zone.file) : undefined} />
          )}
        </section>
        <p className="home__hint">
          Works best with one song, 30 seconds to 5 minutes long. Splitting it up takes about 5 minutes, and you can leave
          while it runs.
        </p>

        <PickUp />
      </main>
    </div>
  );
}

function UploadIcon() {
  return (
    <svg width="24" height="24" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
      <path d="M12 16V5M7 10l5-5 5 5M5 19h14" />
    </svg>
  );
}

function ZoneMessage({
  zone,
  drag,
  onChoose,
  onRetry,
}: {
  zone: Exclude<Zone, { kind: 'uploading' }>;
  drag: boolean;
  onChoose: () => void;
  onRetry?: () => void;
}) {
  const problem =
    zone.kind === 'rejected'
      ? problemText(zone.problem, zone.file)
      : zone.kind === 'failed'
        ? { title: 'The upload stopped', body: `${zone.file.name} didn’t finish uploading. Check your connection and try again.` }
        : null;

  return (
    <>
      <div className={`drop-zone__icon${problem ? ' is-error' : ''}`}>
        {problem ? (
          <svg width="22" height="22" viewBox="0 0 12 12" fill="none" stroke="currentColor" strokeWidth="1.6" strokeLinecap="round" aria-hidden="true">
            <path d="M6 2.5v4.5M6 9.4v.1" />
          </svg>
        ) : (
          <UploadIcon />
        )}
      </div>
      <div className="drop-zone__text" role={problem ? 'alert' : undefined}>
        <div className="drop-zone__title">{problem ? problem.title : drag ? 'Let go to upload' : 'Drop a video or song here'}</div>
        <div className="drop-zone__sub">
          {problem ? problem.body : `${FORMATS_LABEL} · up to ${fileSize(MAX_UPLOAD_BYTES)}`}
        </div>
      </div>
      <div className="drop-zone__actions">
        {onRetry && (
          <button type="button" className="button button--primary button--tall press" onClick={onRetry}>
            Try again
          </button>
        )}
        <button
          type="button"
          className={`button ${onRetry ? 'button--secondary' : 'button--primary'} button--tall press`}
          onClick={onChoose}
        >
          {problem ? 'Choose another file' : 'Choose a file'}
        </button>
      </div>
    </>
  );
}

function Uploading({ file, fraction, onCancel }: { file: ClipFile; fraction: number; onCancel: () => void }) {
  const pct = Math.floor(fraction * 100);
  return (
    <>
      <div className="drop-zone__icon is-busy">
        <UploadIcon />
      </div>
      <div className="drop-zone__text">
        <div className="drop-zone__title" title={file.name}>
          Uploading {file.name}
        </div>
        <div className="drop-zone__sub num" aria-live="polite">
          {fileSize(file.size * fraction)} of {fileSize(file.size)} · keep this tab open until it’s up
        </div>
      </div>
      <div className="upload-bar">
        <div className="upload-bar__track" role="progressbar" aria-label={`Uploading ${file.name}`} aria-valuemin={0} aria-valuemax={100} aria-valuenow={pct}>
          <div className="upload-bar__fill spring-size" style={{ width: `${pct}%` }} />
        </div>
        <span className="upload-bar__pct num">{pct}%</span>
      </div>
      <button type="button" className="button button--secondary press" onClick={onCancel}>
        Cancel
      </button>
    </>
  );
}

/** "Pick up where you left off": the lesson practised most recently, if any. */
function PickUp() {
  const lessons = useLessons();
  if (lessons.status !== 'ready') return null;
  const latest = sortLessons(lessons.lessons).find((l): l is InProgressLesson => l.status === 'in-progress');
  if (!latest) return null;
  const { rings } = latest;
  const next =
    rings.learn < 1 ? 'Next: step through every note' : rings.slow < 1 ? 'Next: play it along twice at 70%' : 'Next: play it along twice at 85%';
  return (
    <>
      <div className="home__section-head">
        <h2 className="section-title">Pick up where you left off</h2>
        <Link to={PATHS.library} className="home__all">
          All lessons
          <svg width="14" height="14" viewBox="0 0 18 18" fill="none" stroke="currentColor" strokeWidth="2.2" strokeLinecap="round" aria-hidden="true">
            <path d="M7 4l5 5-5 5" />
          </svg>
        </Link>
      </div>
      <section aria-label="Continue your lesson" className="continue-card">
        <BigRings rings={[rings.learn, rings.slow, rings.full]} />
        <div className="continue-card__text">
          <div className="continue-card__title">
            {latest.title} · {latest.part.name}
          </div>
          <div className="continue-card__meta">
            Phrase {Math.min(latest.phraseCount, latest.phrasesCleared + 1)} of {latest.phraseCount} · {latest.key}
          </div>
          <div className="continue-card__next">{next}</div>
        </div>
        <Link to={lessonPath(latest.id)} className="button button--primary continue-card__go press" aria-label={`Continue ${latest.title}`}>
          Continue
        </Link>
      </section>
    </>
  );
}

function BigRings({ rings }: { rings: number[] }) {
  return (
    <svg width="64" height="64" viewBox="0 0 64 64" aria-hidden="true" className="ring-stack">
      {[27, 18, 9].map((r, i) => {
        const c = 2 * Math.PI * r;
        const p = Math.min(1, Math.max(0, rings[i]));
        return (
          <g key={r} stroke={`var(--finger-${i + 1})`}>
            <circle cx="32" cy="32" r={r} fill="none" strokeWidth="7" strokeOpacity="0.18" />
            {p > 0 && (
              <circle className="ring-stack__arc" cx="32" cy="32" r={r} fill="none" strokeWidth="7" strokeLinecap="round" strokeDasharray={c.toFixed(1)} strokeDashoffset={(c * (1 - p)).toFixed(1)} />
            )}
          </g>
        );
      })}
    </svg>
  );
}
