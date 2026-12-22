import { useState } from 'react';
import { PATHS, lessonPath, partsPath } from '../../app/routes';
import { useReportScreenState } from '../../app/screenState';
import { clipLength } from '../../lib/library/time';
import { useJob, useRetryStage, useStems } from '../../lib/pipeline/context';
import { arrangeParts, SOURCE_FINGER } from '../../lib/pipeline/parts';
import { stageOf, type Job, type Source, type Stem } from '../../lib/pipeline/types';
import { Link } from '../../lib/router';
import { FlowHeader } from '../flow/FlowHeader';
import { WaveBars, finger } from '../flow/WaveBars';
import { NoJob } from '../flow/NoJob';
import { FAILED_DETAIL, ROWS, ROW_TITLE, flowStep, headline, phaseOf, rowDetail, type Row } from './processingText';
import { WarmUp } from './WarmUp';

// "Splitting your clip into parts": each stage ticks off as it finishes, with
// a failed state and Try again (DAR-7, DAR-12, DAR-20). Built from the
// "Processing · splitting" board, Cream theme. The job runs on the pipeline,
// not in this page, so leaving and coming back picks it up where it is.

export function ProcessingScreen({ lessonId }: { lessonId: string }) {
  const job = useJob(lessonId);
  const stems = useStems(job);
  useReportScreenState(job ? `processing-${phaseOf(job)}` : null);

  if (job === undefined) return <div className="app" />;
  if (job === null) return <NoJob />;
  return <Processing job={job} stems={stems} />;
}

function Processing({ job, stems }: { job: Job; stems: Stem[] | undefined }) {
  const phase = phaseOf(job);
  const text = headline(job, stems);
  return (
    <div className="app">
      <FlowHeader current={phase === 'ready' ? 3 : flowStep(job)} />
      <main className="flow">
        <div className="flow__eyebrow">
          {job.title} · {clipLength(job.durationSec)}
        </div>
        <h1 className="screen-title" aria-live="polite">
          {text.title}
        </h1>
        <p className="screen-lede">{text.sub}</p>
        {phase === 'pick' && (
          <Link to={partsPath(job.id)} className="button button--primary button--tall flow__cta press">
            Pick a part
            <Chevron />
          </Link>
        )}
        {phase === 'ready' && (
          <Link to={lessonPath(job.id)} className="button button--primary button--tall flow__cta press">
            Start learning
            <Chevron />
          </Link>
        )}

        <Lanes job={job} stems={stems} />

        <div className="flow__row">
          <section aria-label="Stages" className="stages">
            <ol>
              {ROWS.map((row) => (
                <StageRow key={row} job={job} row={row} stems={stems} />
              ))}
            </ol>
          </section>
          <WarmUp />
        </div>
      </main>
    </div>
  );
}

export function Chevron() {
  return (
    <svg width="16" height="16" viewBox="0 0 18 18" fill="none" stroke="currentColor" strokeWidth="2.2" strokeLinecap="round" aria-hidden="true">
      <path d="M7 4l5 5-5 5" />
    </svg>
  );
}

function StageRow({ job, row, stems }: { job: Job; row: Row; stems: Stem[] | undefined }) {
  const retryStage = useRetryStage();
  const [retrying, setRetrying] = useState(false);
  const [refused, setRefused] = useState('');
  const s = stageOf(job, row);
  const detail = rowDetail(job, row, stems);

  const retry = async () => {
    if (row === 'upload') return;
    setRetrying(true);
    setRefused('');
    try {
      await retryStage(job.id, row);
    } catch (error) {
      // The pipeline turns a retry down for reasons worth reading: this stage
      // has since finished, or it could still be working and running it twice
      // would be the same bytes paid for twice. A button that re-enabled with
      // nothing said would look broken rather than careful.
      setRefused(error instanceof Error ? error.message : 'That did not work. Try again in a moment.');
    } finally {
      setRetrying(false);
    }
  };

  return (
    <li className={`stage is-${s.status}`}>
      <span className="stage__dot">
        {s.status === 'done' && (
          <svg width="12" height="12" viewBox="0 0 12 12" fill="none" stroke="currentColor" strokeWidth="2.2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
            <path d="M2.5 6.5l2.3 2.3L9.5 3.5" />
          </svg>
        )}
        {s.status === 'active' && <span className="stage__pulse" />}
        {s.status === 'failed' && (
          <svg width="12" height="12" viewBox="0 0 12 12" fill="none" stroke="currentColor" strokeWidth="2.2" strokeLinecap="round" aria-hidden="true">
            <path d="M6 2.5v4.5M6 9.6v.1" />
          </svg>
        )}
      </span>
      <div className="stage__body">
        <div className="stage__line">
          <span className="stage__title">
            {ROW_TITLE[row]}
            <span className="visually-hidden">
              {{ done: ', done', active: ', working', waiting: ', not started', failed: ', stopped' }[s.status]}
            </span>
          </span>
          <span className="stage__detail num">{detail}</span>
        </div>
        {s.status === 'active' && (
          <div className="stage__bar" role="progressbar" aria-label={ROW_TITLE[row]} aria-valuemin={0} aria-valuemax={100} aria-valuenow={s.percent}>
            <div className="stage__fill spring-size" style={{ width: `${s.percent}%` }} />
          </div>
        )}
        {s.status === 'failed' && row !== 'upload' && (
          <>
            <p className="stage__why">{refused || FAILED_DETAIL[row]}</p>
            <div className="stage__actions">
              <button type="button" className="button button--primary stage__button press" onClick={() => void retry()} disabled={retrying}>
                Try again
              </button>
              <Link to={PATHS.upload} className="button button--secondary stage__button press">
                Upload another clip
              </Link>
            </div>
          </>
        )}
      </div>
    </li>
  );
}

// ---- The clip splitting into lanes ----

type Lane = { key: string; name: string; finger: 1 | 2 | 3 | 4; values: number[] };

/** Before the split is done we don't know the parts, so the lanes show what we listen for, as the board does. */
const LISTENING_FOR: { source: Source; name: string; shape: (i: number) => number }[] = [
  { source: 'guitar', name: 'Guitar', shape: (i) => 0.35 + 0.65 * Math.abs(Math.sin(i * 0.55) * Math.cos(i * 0.17)) },
  { source: 'bass', name: 'Bass', shape: (i) => 0.3 + 0.35 * Math.abs(Math.sin(i * 0.21)) },
  { source: 'other', name: 'Keys and pads', shape: (i) => 0.18 + 0.22 * Math.abs(Math.sin(i * 0.09)) },
  { source: 'drums', name: 'Drums', shape: (i) => (i % 4 === 0 ? 0.9 : i % 2 === 0 ? 0.45 : 0.2) },
];
const N = 90;
const mixShape = Array.from({ length: N }, (_, i) => 0.25 + 0.75 * Math.abs(Math.sin(i * 0.37) * Math.cos(i * 0.11)));

function Lanes({ job, stems }: { job: Job; stems: Stem[] | undefined }) {
  const phase = phaseOf(job);
  const lanes: Lane[] = stems
    ? arrangeParts(stems).audible.map((s) => ({ key: s.id, name: s.name, finger: SOURCE_FINGER[s.source], values: s.waveform }))
    : LISTENING_FOR.map((l) => ({
        key: l.source,
        name: l.name,
        finger: SOURCE_FINGER[l.source],
        // The board's shapes are already display heights; undo the lift WaveBars adds.
        values: Array.from({ length: N }, (_, i) => Math.pow(Math.max(0, (l.shape(i) - 0.15) / 0.85), 2)),
      }));

  // How far the playhead has got: through the split before a pick, through the lesson after.
  const separate = stageOf(job, 'separate');
  const postPick = !!job.pickedStemId;
  const head = postPick
    ? (stageOf(job, 'transcribe').percent + stageOf(job, 'arrange').percent) / 200
    : separate.percent / 100;
  const showHead = phase !== 'pick' && phase !== 'ready';
  const failed = phase === 'failed';

  const fill = (lane: Lane) => (i: number, n: number) => {
    const done = i / n <= head || phase === 'pick' || phase === 'ready';
    if (postPick && lane.key !== job.pickedStemId) return done ? finger(lane.finger, 0.3) : 'var(--hand)';
    return done ? finger(lane.finger, failed ? 0.45 : 0.85) : 'var(--hand)';
  };
  const mix = job.waveform ?? Array.from({ length: N }, (_, i) => Math.pow((mixShape[i] - 0.15) / 0.85, 2));
  const pct = Math.floor(head * 100);

  return (
    <section aria-label="Your clip splitting into parts" className="lanes">
      <div className="lanes__inner">
        <div className="lane lane--mix">
          <div className="lane__name">Your clip</div>
          <WaveBars values={mix} max={34} fill={() => 'color-mix(in srgb, var(--faint) 50%, transparent)'} className="lane__bars" />
        </div>
        {lanes.map((l) => (
          <div key={l.key} className={`lane${postPick && l.key === job.pickedStemId ? ' is-picked' : ''}`}>
            <div className="lane__name">
              <span className="lane__dot" style={{ background: finger(l.finger) }} />
              {l.name}
            </div>
            <WaveBars values={l.values} max={30} fill={fill(l)} className="lane__bars" />
          </div>
        ))}
        {showHead && (
          <>
            <div className="lanes__head spring-left" style={{ left: `calc(132px + (100% - 132px) * ${head.toFixed(4)})` }} aria-hidden="true" />
            <span className="lanes__pct num spring-left" style={{ left: `calc(132px + (100% - 132px) * ${head.toFixed(4)})` }} aria-hidden="true">
              {pct}%
            </span>
          </>
        )}
      </div>
    </section>
  );
}
