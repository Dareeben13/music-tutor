import { phraseLabel, type Phrase } from '../../lib/lesson/phrase';

// The phrases of a solo, as a row to pick from (DAR-15).
//
// This is the navigation a lesson has that a tab does not. Handing somebody a
// three minute solo and a play button asks them to work out where to start;
// this says it, marks the one to start on, and loops whichever they pick, which
// is what a teacher does in the first two minutes of a lesson.
//
// Playing order left to right, because that is the order the music is in and
// any other order makes the strip unreadable against the loop bar under it. The
// practice order is a badge on the easiest one instead.

type Props = {
  phrases: readonly Phrase[];
  /** Which one the playhead is in, or -1. */
  current: number;
  /** Which one to begin with, from the pipeline's practice order. */
  begin: number;
  onPick: (index: number) => void;
};

export function PhraseStrip({ phrases, current, begin, onPick }: Props) {
  if (phrases.length === 0) return null;

  return (
    <section className="phrases" aria-label="Phrases">
      <div className="phrases__head">
        <h3 className="phrases__title">
          {phrases.length} {phrases.length === 1 ? 'phrase' : 'phrases'}
        </h3>
        <p className="phrases__hint">Pick one to loop it.</p>
      </div>

      <ul className="phrases__row">
        {phrases.map((phrase, i) => (
          <li key={phrase.index}>
            <button
              type="button"
              className={[
                'phrases__chip press',
                `phrases__chip--${phrase.band}`,
                i === current ? 'phrases__chip--current' : '',
                i === begin ? 'phrases__chip--begin' : '',
              ]
                .filter(Boolean)
                .join(' ')}
              aria-current={i === current ? 'true' : undefined}
              aria-label={phraseLabel(phrase, phrases.length)}
              onClick={() => onPick(i)}
            >
              <span className="phrases__number">{phrase.index + 1}</span>
              <span className="phrases__band">{phrase.band}</span>
              {i === begin && <span className="phrases__begin">Start here</span>}
            </button>
          </li>
        ))}
      </ul>

      {current >= 0 && <PhraseNote phrase={phrases[current]} />}
    </section>
  );
}

/**
 * What is hard about the phrase being played, and how slowly to take it.
 *
 * The tempo is advice until DAR-14 can actually play a clip slowly. Saying it
 * anyway is worth more than saying nothing: a learner with a DAW or a YouTube
 * speed control can act on it today, and it is the single most useful thing a
 * teacher says about a hard phrase.
 */
function PhraseNote({ phrase }: { phrase: Phrase }) {
  const percent = Math.round(phrase.practiceTempo * 100);
  return (
    <div className="phrases__note" role="status">
      <p className="phrases__why">{phrase.why.join(' ')}</p>
      <p className="phrases__tempo">
        {percent >= 100 ? 'Up to speed once you know it.' : `Practise it at about ${percent}% speed.`}
      </p>
    </div>
  );
}
