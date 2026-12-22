import { actionFor, chordLine, fingerOf, placeOf, positionLine } from '../../lib/lesson/describe';
import type { Finger, TabNote } from '../../lib/lesson/tab';
import type { Level } from '../../lib/preferences';

// What to do with the note under the playhead, in words and on a hand (DAR-13).
//
// The hand picture carries the same colour as the dot on the neck, which is
// the whole point of one colour per finger: the learner looks at the neck, sees
// sage, and the hand beside it says sage is the index finger. Colour never
// carries it alone, so the finger is also written out.

type Props = {
  note: TabNote | null;
  /** The other notes struck with it, if it is a chord. */
  chord: TabNote[];
  before: TabNote | null;
  next: TabNote | null;
  index: number;
  total: number;
  level: Level;
};

export function NoteCard({ note, chord, before, next, index, total, level }: Props) {
  if (!note) {
    return (
      <section className="note-card" aria-live="polite">
        <Hand finger={0} />
        <div className="note-card__body">
          <p className="note-card__kicker">Before the first note</p>
          <h2 className="note-card__what">Press play, or step forward</h2>
          <p className="note-card__action">
            {total} notes in this part. Nothing has been played yet.
          </p>
        </div>
      </section>
    );
  }

  const isChord = chord.length > 1;

  return (
    <section className="note-card" aria-live="polite">
      <Hand finger={note.finger} />
      <div className="note-card__body">
        <p className="note-card__kicker">{positionLine(index, total, next)}</p>
        <h2 className="note-card__what">
          {isChord ? (
            chordLine(chord)
          ) : (
            <>
              <span style={{ color: `var(--ink-${note.finger || 1})` }}>{fingerOf(note.finger)}</span> ·{' '}
              {placeOf(note)}
            </>
          )}
        </h2>
        <p className="note-card__action">
          {isChord ? 'Hold the shape and strike them together.' : actionFor(note, before, level)}
        </p>
        {note.confidence < 0.7 && (
          // DAR-18 turns this into something you can answer. Until then it is
          // said quietly, because an unsure note is normal and not an error.
          <p className="note-card__unsure">Not sure I caught this one.</p>
        )}
      </div>
    </section>
  );
}

/** A hand with the finger in use raised and coloured. Straight from the board. */
function Hand({ finger }: { finger: Finger }) {
  const label = finger === 0 ? 'Open string, no finger' : `Use your ${fingerOf(finger).toLowerCase()}`;
  const fingers = [
    { x: 13, y: 10, w: 9, h: 36, n: 1 },
    { x: 24, y: 4, w: 9, h: 42, n: 2 },
    { x: 35, y: 8, w: 9, h: 38, n: 3 },
    { x: 46, y: 17, w: 8, h: 29, n: 4 },
  ];

  return (
    <svg className="note-card__hand" width="72" height="80" viewBox="0 0 64 72" role="img" aria-label={label}>
      <rect x="2" y="37" width="9" height="24" rx="4.5" transform="rotate(-30 6 49)" fill="var(--hand)" />
      <rect x="12" y="34" width="41" height="34" rx="15" fill="var(--hand)" />
      {fingers.map((f) => (
        <rect
          key={f.n}
          className="spring"
          x={f.x}
          y={f.y}
          width={f.w}
          height={f.h}
          rx={f.w / 2}
          fill={f.n === finger ? `var(--finger-${f.n})` : 'var(--hand)'}
          style={{ transform: f.n === finger ? 'translateY(-5px)' : 'none' }}
        />
      ))}
    </svg>
  );
}
