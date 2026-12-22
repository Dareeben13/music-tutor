import { useEffect, useRef, useState, type KeyboardEvent } from 'react';
import { processingPath } from '../../app/routes';
import { useReportScreenState } from '../../app/screenState';
import { levelName } from '../../lib/levels';
import { useJob, usePickStem, usePipeline, useStems } from '../../lib/pipeline/context';
import {
  PART_DESCRIPTION,
  SOURCE_FINGER,
  arrangeParts,
  defaultPick,
  dockTitle,
  nextPick,
  type PickerParts,
} from '../../lib/pipeline/parts';
import { stageOf, type Job, type Source, type Stem } from '../../lib/pipeline/types';
import { readPreferences } from '../../lib/preferences';
import { useRouter } from '../../lib/router';
import { FlowHeader } from '../flow/FlowHeader';
import { NoJob } from '../flow/NoJob';
import { WaveBars, finger } from '../flow/WaveBars';
import { Chevron } from '../processing/ProcessingScreen';
import { aboutText } from '../processing/processingText';
import { useStemPlayer } from './useStemPlayer';

// "Which part do you want to learn?" (DAR-8). Each part the clip split into,
// with Listen and its waveform; near-silent parts collapse under a
// disclosure. Picking one sends it on to transcription. Built from the "Part
// picker" board, Cream theme.

export function PickerScreen({ lessonId }: { lessonId: string }) {
  const job = useJob(lessonId);
  const stems = useStems(job);
  const { navigate } = useRouter();
  const waiting = job?.status === 'needs-pick';

  // Only a split clip waiting for a pick has parts to choose; anything else shows its progress.
  useEffect(() => {
    if (job && !waiting) navigate(processingPath(job.id), { replace: true });
  }, [job, waiting, navigate]);

  const parts = stems ? arrangeParts(stems) : null;
  useReportScreenState(parts ? (parts.quiet.length ? 'picker-quiet' : 'picker') : null);

  if (job === null) return <NoJob />;
  if (!job || !waiting || !parts) return <div className="app" />;
  return <Picker job={job} parts={parts} />;
}

const stripExt = (name: string) => name.replace(/\.[^.]+$/, '');

function Picker({ job, parts }: { job: Job; parts: PickerParts }) {
  const client = usePipeline();
  const pickStem = usePickStem();
  const { navigate } = useRouter();
  const player = useStemPlayer(client, job.id);
  const [selected, setSelected] = useState<string | null>(() => defaultPick(parts, job.pickedStemId));
  const [showQuiet, setShowQuiet] = useState(false);
  const [sending, setSending] = useState(false);
  const [error, setError] = useState(false);
  const radios = useRef(new Map<string, HTMLButtonElement>());

  const all = [...parts.audible, ...parts.quiet];
  const order = showQuiet ? all : parts.audible;
  const chosen = all.find((s) => s.id === selected) ?? null;
  const eta = (stageOf(job, 'transcribe').etaSec ?? 0) + (stageOf(job, 'arrange').etaSec ?? 0);
  const level = levelName(readPreferences().level);

  const onKey = (e: KeyboardEvent) => {
    const step = e.key === 'ArrowDown' || e.key === 'ArrowRight' ? 1 : e.key === 'ArrowUp' || e.key === 'ArrowLeft' ? -1 : 0;
    if (!step) return;
    e.preventDefault();
    const next = nextPick(order, selected, step);
    if (next) {
      setSelected(next);
      radios.current.get(next)?.focus();
    }
  };

  const start = async () => {
    if (!selected) return;
    player.stop();
    setSending(true);
    setError(false);
    try {
      await pickStem(job.id, selected);
      navigate(processingPath(job.id));
    } catch {
      setSending(false);
      setError(true);
    }
  };

  const row = (stem: Stem, quiet = false) => (
    <PartRow
      key={stem.id}
      stem={stem}
      quiet={quiet}
      recommended={stem.id === parts.recommendedId}
      selected={stem.id === selected}
      // With nothing chosen, the first pickable part takes the Tab stop.
      tabStop={selected ? stem.id === selected : stem.id === nextPick(order, null, 1)}
      listening={player.playing === stem.id}
      position={player.playing === stem.id ? player.position : 0}
      failed={player.failed === stem.id}
      onPick={() => setSelected(stem.id)}
      onListen={() => void player.toggle(stem.id)}
      radioRef={(el) => (el ? radios.current.set(stem.id, el) : radios.current.delete(stem.id))}
    />
  );

  return (
    <div className="app">
      <FlowHeader current={2} />
      <main className="flow flow--picker">
        <div className="flow__eyebrow">
          {stripExt(job.title)} · split into {parts.audible.length} {parts.audible.length === 1 ? 'part' : 'parts'}
        </div>
        <h1 className="screen-title" id="picker-title">
          Which part do you want to learn?
        </h1>
        <p className="screen-lede">Tap Listen to hear any part on its own. Whatever you pick, you’ll learn it on guitar.</p>

        <div className="parts" role="radiogroup" aria-labelledby="picker-title" onKeyDown={onKey}>
          {parts.audible.map((s) => row(s))}
          {showQuiet && parts.quiet.map((s) => row(s, true))}
        </div>

        {(parts.missingNote || parts.quiet.length > 0) && (
          <p className="parts__note">
            {parts.missingNote}
            {parts.quiet.length > 0 && (
              <button type="button" className="parts__more" aria-expanded={showQuiet} onClick={() => setShowQuiet(!showQuiet)}>
                {showQuiet
                  ? `Hide ${parts.quiet.length === 1 ? 'the near-silent part' : 'near-silent parts'}`
                  : `Show ${parts.quiet.length} near-silent ${parts.quiet.length === 1 ? 'part' : 'parts'}`}
              </button>
            )}
          </p>
        )}
      </main>

      <div className="dock glass">
        <div className="dock__text">
          <div className="dock__title">{chosen ? dockTitle(chosen) : 'Pick a part to learn'}</div>
          <div className="dock__meta" role={error ? 'alert' : undefined}>
            {error ? 'That didn’t go through. Try again in a moment.' : `${level} · notes written out in ${aboutText(eta).toLowerCase()}`}
          </div>
        </div>
        <button type="button" className="button button--primary button--tall dock__go press" disabled={!selected || sending} onClick={() => void start()}>
          Start learning
          <Chevron />
        </button>
      </div>
    </div>
  );
}

type RowProps = {
  stem: Stem;
  quiet: boolean;
  recommended: boolean;
  selected: boolean;
  tabStop: boolean;
  listening: boolean;
  position: number;
  failed: boolean;
  onPick: () => void;
  onListen: () => void;
  radioRef: (el: HTMLButtonElement | null) => void;
};

function PartRow({ stem, quiet, recommended, selected, tabStop, listening, position, failed, onPick, onListen, radioRef }: RowProps) {
  const f = SOURCE_FINGER[stem.source];
  const lit = selected || listening;
  const fill = (i: number, n: number) =>
    listening ? (i / n <= position ? finger(f) : finger(f, 0.35)) : lit ? finger(f, 0.75) : 'var(--wave)';
  const desc = quiet ? 'Almost silent in this clip. Listen to check before you pick it.' : PART_DESCRIPTION[stem.source];

  return (
    <div className={`part spring${selected ? ' is-selected' : ''}${!stem.teachable ? ' is-disabled' : ''}${quiet ? ' is-quiet' : ''}`} style={{ ['--c' as string]: finger(f) }}>
      <button
        ref={radioRef}
        type="button"
        role="radio"
        aria-checked={selected}
        aria-disabled={!stem.teachable || undefined}
        aria-label={stem.teachable ? `${stem.name}${recommended ? ', loudest part' : ''}. ${desc}` : `${stem.name}, can’t be learned on guitar`}
        tabIndex={tabStop && stem.teachable ? 0 : -1}
        className="part__pick"
        onClick={() => stem.teachable && onPick()}
      >
        <span className="part__icon" aria-hidden="true">
          <PartIcon source={stem.source} />
        </span>
        <span className="part__text">
          <span className="part__name-row">
            <span className="part__name">{stem.name}</span>
            {recommended && <span className="part__badge">Loudest part</span>}
          </span>
          <span className="part__desc">{desc}</span>
        </span>
        <span className="part__radio" aria-hidden="true">
          {selected && (
            <svg width="13" height="13" viewBox="0 0 12 12" fill="none" stroke="currentColor" strokeWidth="2.2" strokeLinecap="round" strokeLinejoin="round">
              <path d="M2.5 6.5l2.3 2.3L9.5 3.5" />
            </svg>
          )}
        </span>
      </button>
      <div className="part__wave">
        <WaveBars values={stem.waveform} max={40} fill={fill} />
        {listening && <span className="part__head" style={{ left: `${position * 100}%` }} />}
      </div>
      <button type="button" className={`part__listen${listening ? ' is-on' : ''}`} aria-pressed={listening} aria-label={`Listen to ${stem.name}`} onClick={onListen}>
        {listening ? (
          <svg width="14" height="14" viewBox="0 0 14 14" fill="currentColor" aria-hidden="true">
            <rect x="3" y="2.5" width="3" height="9" rx="1" />
            <rect x="8" y="2.5" width="3" height="9" rx="1" />
          </svg>
        ) : (
          <svg width="14" height="14" viewBox="0 0 14 14" fill="currentColor" aria-hidden="true">
            <path d="M4 2.6v8.8a.6.6 0 00.9.5l7-4.4a.6.6 0 000-1L4.9 2.1a.6.6 0 00-.9.5z" />
          </svg>
        )}
        {listening ? 'Pause' : 'Listen'}
      </button>
      {failed && (
        <p className="part__error" role="alert">
          Couldn’t play this part. Try again in a moment.
        </p>
      )}
    </div>
  );
}

function PartIcon({ source }: { source: Source }) {
  const common = { width: 28, height: 28, viewBox: '0 0 28 28', fill: 'none', stroke: 'currentColor', strokeWidth: 1.9, strokeLinecap: 'round' as const, strokeLinejoin: 'round' as const };
  switch (source) {
    case 'guitar':
      return (
        <svg {...common}>
          <path d="M17 11l7-7M21.5 2.5l4 4" />
          <path d="M12.5 9.5c-2-1-4.6-.6-6.2 1-1 1-1 2.3-1.8 3.1-.8.8-2.3.9-3 2.4-1 2.2.4 5.5 3.3 7.2 2.6 1.6 5.5 1.4 6.6-.6.7-1.3.4-2.5 1.2-3.3.8-.8 2.2-.9 3.2-1.9 1.6-1.6 2-4.2 1-6.2" />
          <circle cx="11" cy="17" r="1.6" />
        </svg>
      );
    case 'bass':
      return (
        <svg {...common}>
          <path d="M15 13l9-9M22 2l4 4" />
          <path d="M11 12c-2-1-4.5-.4-5.8 1.2-.9 1-.8 2.4-1.6 3.2-.8.8-2.2 1-2.8 2.4-.9 2.1.5 5 3.1 6.4 2.4 1.3 5 1 5.9-.9.6-1.2.3-2.4 1-3.2.8-.8 2.1-1 3-2 1.4-1.5 1.7-3.8.8-5.6" />
        </svg>
      );
    case 'drums':
      return (
        <svg {...common}>
          <ellipse cx="14" cy="11" rx="10" ry="4" />
          <path d="M4 11v8c0 2.2 4.5 4 10 4s10-1.8 10-4v-8M8 3l5 7M20 3l-5 7" />
        </svg>
      );
    case 'vocals':
      return (
        <svg {...common}>
          <rect x="10" y="3" width="8" height="14" rx="4" />
          <path d="M6 13a8 8 0 0016 0M14 21v4M10 25h8" />
        </svg>
      );
    default:
      return (
        <svg {...common}>
          <rect x="3" y="6" width="22" height="16" rx="3" />
          <path d="M9 6v16M14 6v16M19 6v16" />
          <path d="M7 6v8h4V6M17 6v8h4V6" fill="currentColor" />
        </svg>
      );
  }
}
