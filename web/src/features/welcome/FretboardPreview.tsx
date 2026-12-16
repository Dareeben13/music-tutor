import { useEffect, useState, type ReactNode } from 'react';
import { HIGH_FRET, LOW_FRET, RUN, WIDTH, fretMid, fretX, mirror, stringY } from './fretboard';

const FINGER_NAMES = ['Index', 'Middle', 'Ring', 'Little'] as const;
const STEP_MS = 420;
/** The run rests for a few beats lit up before it starts again. */
const LOOP = RUN.length + 3;

export function prefersReducedMotion(): boolean {
  return typeof window !== 'undefined' && !!window.matchMedia?.('(prefers-reduced-motion: reduce)').matches;
}

type Props = {
  eyebrow: string;
  title: string;
  foot?: string;
  leftHanded: boolean;
  /** Show the play and pause control. Hidden on the level step. */
  showPlay?: boolean;
  /** Extra content under the finger key, such as the first-phrase preview. */
  children?: ReactNode;
};

/** The right-hand stage on the welcome screens: a heading and a playing fretboard. */
export function FretboardStage({ eyebrow, title, foot, leftHanded, showPlay = true, children }: Props) {
  // With reduced motion the run starts still and fully lit; Play is still offered.
  const [playing, setPlaying] = useState(() => !prefersReducedMotion());
  const [idx, setIdx] = useState(0);

  useEffect(() => {
    if (!playing) return;
    const id = window.setInterval(() => setIdx((i) => (i + 1) % LOOP), STEP_MS);
    return () => window.clearInterval(id);
  }, [playing]);

  const frets = [];
  for (let n = LOW_FRET; n <= HIGH_FRET; n++) {
    frets.push({ n, x: mirror(fretX(n), leftHanded) - 2, labelX: mirror(fretMid(n), leftHanded) });
  }

  const label =
    `Fretboard, frets ${LOW_FRET} to ${HIGH_FRET}` +
    (leftHanded ? ', flipped for left-handed players' : '') +
    ', showing an A minor pentatonic run with finger numbers';

  return (
    <div className="stage-board">
      <div className="stage-board__top">
        <span className="eyebrow">{eyebrow}</span>
        {showPlay && (
        <button
          type="button"
          className="chip-button"
          aria-pressed={playing}
          onClick={() => {
            if (!playing) setIdx(0);
            setPlaying(!playing);
          }}
        >
          {playing ? (
            <svg width="18" height="18" viewBox="0 0 18 18" fill="currentColor" aria-hidden="true">
              <rect x="4.5" y="3.5" width="3" height="11" rx="1" />
              <rect x="10.5" y="3.5" width="3" height="11" rx="1" />
            </svg>
          ) : (
            <svg width="18" height="18" viewBox="0 0 18 18" fill="currentColor" aria-hidden="true">
              <path d="M5.5 3.2v11.6a.8.8 0 001.2.7l9-5.8a.8.8 0 000-1.4l-9-5.8a.8.8 0 00-1.2.7z" />
            </svg>
          )}
          {playing ? 'Pause' : 'Play the run'}
        </button>
        )}
      </div>
      <div className="stage-board__title">{title}</div>

      <div className="fretboard-preview__neck">
        <svg viewBox="0 0 640 260" width="100%" role="img" aria-label={label}>
          <defs>
            <linearGradient id="fp-wood" x1="0" y1="0" x2="0" y2="1">
              <stop offset="0" stopColor="#4A3426" />
              <stop offset="0.5" stopColor="#3D2B20" />
              <stop offset="1" stopColor="#33241A" />
            </linearGradient>
          </defs>
          <rect x="0" y="20" width={WIDTH} height="220" rx="18" fill="url(#fp-wood)" />
          {frets.map((f) => (
            <g key={f.n}>
              <rect x={f.x.toFixed(1)} y="20" width="4" height="220" rx="2" fill="#C9BBA4" opacity="0.85" />
              <text x={f.labelX.toFixed(1)} y="260" textAnchor="middle" className="fretboard-preview__fret-label">
                {f.n}
              </text>
            </g>
          ))}
          {[5, 7, 9].map((n) => (
            <circle key={n} cx={mirror(fretMid(n), leftHanded).toFixed(1)} cy="130" r="7" fill="#E8DCC4" opacity="0.32" />
          ))}
          {[0, 1, 2, 3, 4, 5].map((s) => (
            <rect
              key={s}
              x="0"
              y={(stringY(s) - (0.8 + s * 0.35)).toFixed(1)}
              width={WIDTH}
              height={(1.6 + s * 0.7).toFixed(1)}
              fill="#E6DDCF"
              opacity="0.9"
            />
          ))}
          {RUN.map(([s, fret, finger], i) => {
            const lit = !playing || i <= idx;
            const current = playing && i === idx;
            const x = mirror(fretMid(fret), leftHanded).toFixed(1);
            const y = stringY(s);
            return (
              <g
                key={i}
                className="fretboard-preview__dot spring"
                style={{ transform: `scale(${current ? 1.22 : lit ? 1 : 0.7})`, opacity: lit ? 1 : 0.28 }}
              >
                <circle cx={x} cy={y.toFixed(1)} r="15" fill={`var(--finger-${finger})`} />
                {current && <circle cx={x} cy={y.toFixed(1)} r="15" fill="none" stroke="#fff" strokeWidth="2.5" opacity="0.9" />}
                <text x={x} y={(y + 5).toFixed(1)} textAnchor="middle" className="fretboard-preview__dot-label">
                  {finger}
                </text>
              </g>
            );
          })}
        </svg>
      </div>

      <ul className="finger-key" aria-label="Finger colours">
        {FINGER_NAMES.map((name, i) => (
          <li key={name}>
            <span className="finger-key__dot" style={{ background: `var(--finger-${i + 1})` }} aria-hidden="true">
              {i + 1}
            </span>
            {name}
          </li>
        ))}
      </ul>
      {children}
      {foot && <p className="stage-board__foot">{foot}</p>}
    </div>
  );
}
