import { useEffect, useRef } from 'react';
import { dotLabel } from '../../lib/lesson/describe';
import { inLoop, type Loop } from '../../lib/lesson/loop';
import {
  STRING_SHORT,
  fretCentre,
  fretLines,
  fretMarks,
  handBand,
  inlays,
  stringTop,
  stringWeight,
  type Neck,
} from '../../lib/lesson/neck';
import type { TabNote } from '../../lib/lesson/tab';
import { spotsAround, techniqueOf, visibleNotes, type Hand } from '../../lib/lesson/timeline';

// The fretboard fretboard (DAR-13): notes travelling to a NOW line above a neck
// that shows where the hand goes.
//
// Everything is placed as a percentage of the fretboard, so one element scales and
// the dots stay on their frets. Laid out with positioned elements rather than
// SVG because every dot is a button a learner taps to hear its note, and a
// button is a button.

/** Where the NOW line sits across the runway. Most of the runway is what is coming. */
export const NOW_AT = 15;

type Props = {
  notes: readonly TabNote[];
  neck: Neck;
  now: number;
  hand: Hand | null;
  /** Index of the note under the playhead, or -1 before the first. */
  current: number;
  loop: Loop | null;
  onPickNote: (index: number) => void;
};

export function LessonStage({ notes, neck, now, hand, current, loop, onPickNote }: Props) {
  const runway = visibleNotes(notes, now, NOW_AT);
  const spots = spotsAround(notes, now);
  const here = current >= 0 ? notes[current] : null;
  const band = hand ? handBand(neck, hand.low, hand.high) : null;
  const view = useRef<HTMLDivElement | null>(null);
  const mark = useRef<HTMLSpanElement | null>(null);

  // Keep the hand on screen.
  //
  // A neck runs from the nut to past the 12th fret, which does not fit a phone,
  // so the fretboard scrolls sideways. Left alone it opens at the nut, and a clip
  // played up at the 12th would tell the learner to put a finger somewhere they
  // cannot see. Only moves when the hand has gone out of view, so it does not
  // drag the neck back while someone is looking around it.
  useEffect(() => {
    const window_ = view.current;
    const band_ = mark.current;
    if (!window_ || !band_) return;
    if (window_.scrollWidth <= window_.clientWidth) return;

    const seen = window_.getBoundingClientRect();
    const at = band_.getBoundingClientRect();
    const left = at.left - seen.left + window_.scrollLeft;
    const right = at.right - seen.left + window_.scrollLeft;
    // Room for the string names on one side and the next fret or two on the other.
    const margin = 72;

    let to: number | null = null;
    if (left - margin < window_.scrollLeft) to = left - margin;
    else if (right + margin > window_.scrollLeft + window_.clientWidth) to = right + margin - window_.clientWidth;
    if (to === null) return;

    const still = globalThis.matchMedia?.('(prefers-reduced-motion: reduce)').matches;
    window_.scrollTo({ left: Math.max(0, to), behavior: still ? 'auto' : 'smooth' });
  }, [band?.left, band?.width]);

  return (
    <section className="fretboard" aria-label="Fretboard">
      <div className="fretboard__window" ref={view}>
        <div className="fretboard__scroll">
          <div className="runway" aria-hidden="true">
          {[1, 2, 3, 4, 5, 6].map((s) => (
            <span key={s} className="runway__line" style={{ top: `${stringTop(s)}%` }} />
          ))}
          <span className="runway__now" style={{ left: `${NOW_AT}%` }} />
          <span className="runway__now-label" style={{ left: `${NOW_AT}%` }}>
            NOW
          </span>
          {runway.map(({ index, note, left, played }) => (
            <span
              key={index}
              className={`runway__pill${played ? ' runway__pill--played' : ''}${index === current ? ' runway__pill--current' : ''}`}
              style={{
                left: `${left}%`,
                top: `${stringTop(note.string)}%`,
                background: `var(--finger-${note.finger})`,
                opacity: inLoop(note, loop) ? undefined : 0.22,
              }}
            >
              {note.fret}
            </span>
          ))}
        </div>

          <div className="neck">
          <div className="neck__wood" />
          {band && (
            <>
              <span
                ref={mark}
                className="neck__band spring"
                style={{ left: `${band.left}%`, width: `${band.width}%` }}
                aria-hidden="true"
              />
              <span className="neck__band-label spring" style={{ left: `${band.left}%` }}>
                Hand position · {hand!.low === hand!.high ? `fret ${hand!.low}` : `frets ${hand!.low}–${hand!.high}`}
              </span>
            </>
          )}
          {inlays(neck).map(({ fret, left, double }) =>
            double ? (
              <span key={fret}>
                <span className="neck__inlay" style={{ left: `${left}%`, top: '30%' }} />
                <span className="neck__inlay" style={{ left: `${left}%`, top: '74%' }} />
              </span>
            ) : (
              <span key={fret} className="neck__inlay" style={{ left: `${left}%`, top: '52%' }} />
            ),
          )}
          {fretLines(neck).map(({ fret, left }) => (
            <span
              key={fret}
              className={`neck__fret${fret === 0 ? ' neck__fret--nut' : ''}`}
              style={{ left: `${left}%` }}
            />
          ))}
          {[1, 2, 3, 4, 5, 6].map((s) => (
            <span
              key={s}
              className={`neck__string${s >= 4 ? ' neck__string--wound' : ''}${here?.string === s ? ' neck__string--lit' : ''}`}
              style={{
                top: `${stringTop(s)}%`,
                height: `${stringWeight(s)}px`,
                ...(here?.string === s ? { boxShadow: `0 0 10px var(--finger-${here.finger})` } : {}),
              }}
            />
          ))}
          {[1, 2, 3, 4, 5, 6].map((s) => (
            <span
              key={s}
              className={`neck__string-name${here?.string === s ? ' neck__string-name--lit' : ''}`}
              style={{ top: `${stringTop(s)}%` }}
            >
              {STRING_SHORT[s - 1]}
            </span>
          ))}
          {fretMarks(neck).map(({ fret, left }) => (
            <span key={fret} className="neck__fret-number num" style={{ left: `${left}%` }}>
              {fret}
            </span>
          ))}
          {spots.map((note) => (
            <Dot
              key={`${note.string}-${note.fret}`}
              note={note}
              neck={neck}
              current={!!here && here.string === note.string && here.fret === note.fret}
              onPick={() => onPickNote(notes.indexOf(note))}
            />
          ))}
          </div>
        </div>
      </div>

      <ul className="finger-key finger-key--board" aria-label="Finger colours">
        {['Index', 'Middle', 'Ring', 'Little'].map((name, i) => (
          <li key={name}>
            <span className="finger-key__dot" style={{ background: `var(--finger-${i + 1})` }} aria-hidden="true">
              {i + 1}
            </span>
            {name}
          </li>
        ))}
        <li className="finger-key__hint">Tap a dot to hear it</li>
      </ul>
    </section>
  );
}

function Dot({
  note,
  neck,
  current,
  onPick,
}: {
  note: TabNote;
  neck: Neck;
  current: boolean;
  onPick: () => void;
}) {
  const left = fretCentre(neck, note.fret);
  const colour = `var(--finger-${note.finger})`;
  // Under 0.7 is what DAR-28 measured as the point where the transcriber is
  // guessing. Dashed rather than warned about: being unsure is normal here.
  const unsure = note.confidence < 0.7;

  return (
    <>
      <button
        type="button"
        className={`dot press${current ? ' dot--current' : ''}${unsure ? ' dot--unsure' : ''}`}
        style={{
          left: `${left}%`,
          top: `${stringTop(note.string)}%`,
          background: colour,
          borderColor: unsure ? colour : undefined,
        }}
        aria-label={dotLabel(note)}
        aria-current={current ? 'true' : undefined}
        onClick={onPick}
      >
        {note.finger === 0 ? '○' : note.finger}
      </button>
      {current && techniqueOf(note) === 'bend' && (
        <span
          className={`dot__tag${note.string <= 2 ? ' dot__tag--below' : ''}`}
          style={{ left: `${left}%`, top: `${stringTop(note.string)}%`, background: colour }}
        >
          BEND
        </span>
      )}
    </>
  );
}
