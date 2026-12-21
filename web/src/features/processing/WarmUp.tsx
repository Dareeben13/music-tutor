import { useState } from 'react';
import { pluck } from '../../lib/audio/pluck';
import { finger } from '../flow/WaveBars';

// "While you wait": one finger per fret on the low E string, frets 5 to 8.
// Tap the glowing dot, play that note, move to the next finger. From the
// processing board.

const NAMES = ['', 'Index', 'Middle', 'Ring', 'Pinky'];
const FW = 100 / 5;

export function WarmUp() {
  const [current, setCurrent] = useState(0);
  const [rounds, setRounds] = useState(0);

  const text =
    rounds > 0
      ? `Nice, that’s ${rounds} ${rounds === 1 ? 'round' : 'rounds'}. Keep going, or move up to the A string in your head and play it there.`
      : 'Low E string, frets 5 to 8. Tap the glowing dot, play that note on your guitar, and work across one finger per fret. Your hand will be ready for the solo.';

  return (
    <section aria-label="Warm-up while you wait" className="warmup">
      <div className="warmup__kicker">WHILE YOU WAIT</div>
      <div className="warmup__title">Warm up: one finger per fret</div>
      <div className="warmup__neck">
        {[0, 1, 2, 3, 4, 5].map((f) => (
          <div key={f} className="warmup__fret" style={{ left: `${f * FW}%` }} />
        ))}
        {[0, 1, 2, 3, 4, 5].map((s) => {
          const h = 1.2 + s * 0.45;
          return <div key={s} className={`warmup__string${s >= 3 ? ' is-wound' : ''}`} style={{ top: 14 + s * 17, height: h, marginTop: -h / 2 }} />;
        })}
        {[1, 2, 3, 4].map((k) => {
          const on = k - 1 === current;
          return (
            <button
              key={k}
              type="button"
              className={`warmup__dot spring${on ? ' is-on' : ''}`}
              style={{ left: `${(k - 0.5) * FW}%`, ['--c' as string]: finger(k) }}
              aria-label={`${NAMES[k]} finger, low E string, fret ${k + 4}${on ? '. Play it.' : ''}`}
              onClick={() => {
                pluck(40 + k + 4);
                if (!on) return;
                setCurrent((current + 1) % 4);
                if (current === 3) setRounds(rounds + 1);
              }}
            >
              {k}
            </button>
          );
        })}
      </div>
      <p className="warmup__text" aria-live="polite">
        {text}
      </p>
    </section>
  );
}
