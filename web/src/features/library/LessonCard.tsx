import { cardText, STAGE_DESCRIPTION } from '../../lib/library/card';
import type { Instrument, Lesson, Rings, Waveform } from '../../lib/library/types';
import { Link } from '../../lib/router';

// One card per clip, in the four states on the board: in progress (rings and
// "x of y phrases"), cleared, ready to pick a part, and still processing.

/** Finger colour for a part's waveform: guitar ring, bass middle, keys index. */
const INSTRUMENT_FINGER: Record<Instrument, 1 | 2 | 3 | 4> = { guitar: 3, bass: 2, keys: 1, other: 4 };

export function LessonCard({ lesson, now }: { lesson: Lesson; now: number }) {
  const text = cardText(lesson, now);
  const { action } = text;

  return (
    <article className="lesson-card lift" data-status={lesson.status}>
      <LessonWaves lesson={lesson} />
      <div className="lesson-card__body">
        <div className="lesson-card__head">
          <h2 className="lesson-card__title" title={lesson.title}>
            {lesson.title}
          </h2>
          <div className="lesson-card__meta">{text.meta}</div>
        </div>
        <div className="lesson-card__row">
          {lesson.status === 'in-progress' && <RingStack rings={lesson.rings} />}
          {lesson.status === 'cleared' && <RingStack rings={{ learn: 1, slow: 1, full: 1 }} />}
          {lesson.status === 'processing' && (
            <div
              className="job-bar"
              role="progressbar"
              aria-label={STAGE_DESCRIPTION[lesson.stage]}
              aria-valuemin={0}
              aria-valuemax={100}
              aria-valuenow={lesson.percent}
            >
              <div className="job-bar__fill spring-size" style={{ width: `${lesson.percent}%` }} />
            </div>
          )}
          <span className={`lesson-card__status${lesson.status === 'cleared' ? ' is-cleared' : ''}`}>{text.status}</span>
          {action.kind === 'pick' ? (
            <Link to={action.to} className="button button--primary lesson-card__pick press" aria-label={action.ariaLabel}>
              {action.label}
            </Link>
          ) : (
            <Link to={action.to} className="button button--secondary lesson-card__open press" aria-label={action.ariaLabel}>
              {action.label}
              <svg width="14" height="14" viewBox="0 0 18 18" fill="none" stroke="currentColor" strokeWidth="2.2" strokeLinecap="round" aria-hidden="true">
                <path d="M7 4l5 5-5 5" />
              </svg>
            </Link>
          )}
        </div>
        <div className="lesson-card__when">{text.when}</div>
      </div>
    </article>
  );
}

function Bars({ waveform, max, amp, color }: { waveform: Waveform; max: number; amp: number; color: (i: number) => string }) {
  return (
    <div className="wave" style={{ height: max === 74 ? 80 : 20 }}>
      {waveform.map((v, i) => (
        <span key={i} style={{ height: Math.max(2, Math.round(max * v * amp)), background: color(i) }} />
      ))}
    </div>
  );
}

function finger(n: number, alpha: number) {
  return `color-mix(in srgb, var(--finger-${n}) ${Math.round(alpha * 100)}%, transparent)`;
}

function LessonWaves({ lesson }: { lesson: Lesson }) {
  let waves;
  switch (lesson.status) {
    case 'ready':
      // One thin wave per part found, each in its part's colour.
      waves = lesson.parts.map((p, i) => (
        <Bars key={i} waveform={p.waveform} max={20} amp={[1, 0.6, 0.4][i] ?? 0.4} color={() => finger(INSTRUMENT_FINGER[p.instrument], 0.8)} />
      ));
      break;
    case 'processing': {
      // Filled up to how far the job has got.
      const done = Math.round((lesson.waveform.length * lesson.percent) / 100);
      waves = <Bars waveform={lesson.waveform} max={74} amp={1} color={(i) => (i < done ? finger(2, 0.8) : 'var(--hand)')} />;
      break;
    }
    case 'cleared':
      waves = <Bars waveform={lesson.waveform} max={74} amp={1} color={() => finger(1, 0.9)} />;
      break;
    case 'in-progress':
      waves = (
        <Bars waveform={lesson.waveform} max={74} amp={1} color={() => finger(INSTRUMENT_FINGER[lesson.part.instrument], 0.78)} />
      );
      break;
  }
  return (
    <div className="lesson-card__stage" aria-hidden="true">
      {waves}
    </div>
  );
}

/** The current phrase's three rings: Learn it, Play slow, Full speed. */
export function RingStack({ rings }: { rings: Rings }) {
  const defs: [number, number, number][] = [
    [11, rings.learn, 1],
    [7.5, rings.slow, 2],
    [4, rings.full, 3],
  ];
  return (
    <svg className="ring-stack" width="30" height="30" viewBox="0 0 30 30" aria-hidden="true">
      {defs.map(([r, p, f]) => {
        const c = 2 * Math.PI * r;
        const progress = Math.min(1, Math.max(0, p));
        return (
          <g key={r} stroke={`var(--finger-${f})`}>
            <circle cx="15" cy="15" r={r} fill="none" strokeWidth="3" strokeOpacity="0.18" />
            {progress > 0 && (
              <circle
                className="ring-stack__arc"
                cx="15"
                cy="15"
                r={r}
                fill="none"
                strokeWidth="3"
                strokeLinecap="round"
                strokeDasharray={c.toFixed(1)}
                strokeDashoffset={(c * (1 - progress)).toFixed(1)}
              />
            )}
          </g>
        );
      })}
    </svg>
  );
}
