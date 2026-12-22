import { describe, expect, test } from '@rstest/core';
import type { TabNote } from './tab';
import {
  LOOK_AHEAD,
  aroundNow,
  handAt,
  indexAt,
  indexFrom,
  nextIndex,
  prevIndex,
  spotsAround,
  struckWith,
  techniqueOf,
  visibleNotes,
} from './timeline';

const at = (onset: number, over: Partial<TabNote> = {}): TabNote => ({
  pitch: 64,
  onset,
  durationSec: 0.2,
  confidence: 0.9,
  string: 1,
  fret: 5,
  finger: 1,
  ...over,
});

/** A note every quarter second, which is a brisk but ordinary run. */
const run = (count: number, over: Partial<TabNote> = {}) =>
  Array.from({ length: count }, (_, i) => at(i * 0.25, over));

describe('the note under the playhead', () => {
  const notes = run(5);

  test('it is the last note to have started', () => {
    expect(indexAt(notes, 0.6)).toBe(2);
    expect(indexAt(notes, 0.5)).toBe(2);
    expect(indexAt(notes, 0.49)).toBe(1);
  });

  test('before the first note there is no note, which is a real state', () => {
    // Clips open with count-ins, breaths and bars of drums.
    expect(indexAt(notes, -1)).toBe(-1);
    expect(indexAt(notes, 0)).toBe(0);
  });

  test('past the end it stays on the last note', () => {
    expect(indexAt(notes, 99)).toBe(4);
  });

  test('it finds the right note in a long clip', () => {
    const long = run(4000);

    expect(indexAt(long, 500.1)).toBe(2000);
  });
});

describe('stepping through notes', () => {
  test('next and previous walk one note at a time', () => {
    const notes = run(4);

    expect(nextIndex(notes, 1)).toBe(2);
    expect(prevIndex(notes, 1)).toBe(0);
  });

  test('the ends say so rather than wrapping round', () => {
    const notes = run(3);

    expect(nextIndex(notes, 2)).toBe(-1);
    expect(prevIndex(notes, 0)).toBe(-1);
  });

  test('a chord is one step, not six', () => {
    // Otherwise Next note presses six times on an open E and the learner
    // thinks it is stuck.
    const chord = [at(1, { string: 6 }), at(1.01, { string: 5 }), at(1.02, { string: 4 }), at(2)];

    expect(struckWith(chord, 1)).toEqual([0, 1, 2]);
    expect(nextIndex(chord, 0)).toBe(3);
    expect(prevIndex(chord, 3)).toBe(0);
  });

  test('indexFrom gives the next note that has not been played', () => {
    const notes = run(4);

    expect(indexFrom(notes, 0.3)).toBe(2);
    expect(indexFrom(notes, 0.5)).toBe(2);
    expect(indexFrom(notes, 99)).toBe(-1);
  });
});

describe('the lane of notes travelling to the NOW line', () => {
  test('a note arrives at the NOW line exactly when it is played', () => {
    const notes = [at(4)];

    expect(visibleNotes(notes, 4, 14)[0].left).toBeCloseTo(14, 6);
  });

  test('a note the full look-ahead away sits at the far edge', () => {
    const notes = [at(LOOK_AHEAD)];

    expect(visibleNotes(notes, 0, 14)[0].left).toBeCloseTo(100, 6);
  });

  test('notes beyond the look-ahead are not drawn at all', () => {
    const notes = [at(0), at(LOOK_AHEAD + 1)];

    expect(visibleNotes(notes, 0, 14).map((v) => v.index)).toEqual([0]);
  });

  test('a note that has just gone is still shown, marked as played', () => {
    const notes = [at(0)];
    const [note] = visibleNotes(notes, 0.5, 14);

    expect(note.played).toBe(true);
    expect(note.left).toBeLessThan(14);
  });

  test('a note long gone is dropped', () => {
    expect(visibleNotes([at(0)], 10, 14)).toEqual([]);
  });

  test('it does not walk the whole clip to draw four seconds of it', () => {
    // Sixty seconds at this density is the real case, and this runs on every
    // animation frame.
    const long = run(4000);

    expect(visibleNotes(long, 500, 14).length).toBeLessThan(30);
  });
});

describe('where the hand is', () => {
  test('it is the frets being played around now', () => {
    const notes = [at(1, { fret: 5 }), at(1.2, { fret: 8 }), at(60, { fret: 20 })];

    expect(handAt(notes, 1)).toEqual({ low: 5, high: 8 });
  });

  test('open strings do not move the hand', () => {
    const notes = [at(1, { fret: 0 }), at(1.2, { fret: 7 })];

    expect(handAt(notes, 1)).toEqual({ low: 7, high: 7 });
  });

  test('a stretch of open strings or silence has no hand position', () => {
    expect(handAt([at(1, { fret: 0 })], 1)).toBeNull();
    expect(handAt([at(30)], 1)).toBeNull();
  });

  test('the hand looks ahead further than it looks back', () => {
    // A learner needs to be moving before the note, not after it.
    const notes = [at(0, { fret: 3 }), at(1.4, { fret: 6 })];

    expect(handAt(notes, 0)).toEqual({ low: 3, high: 6 });
    expect(handAt(notes, 1.4)).toEqual({ low: 6, high: 6 });
  });

  test('a position change does not become one hand spread across both sides', () => {
    // The window holds notes either side of a shift. A band from the 3rd fret
    // to the 15th would be a reach nobody has, drawn as though somebody did.
    const notes = [at(0, { fret: 3 }), at(1.4, { fret: 15 })];

    expect(handAt(notes, 0)).toEqual({ low: 3, high: 3 });
    expect(handAt(notes, 1.4)).toEqual({ low: 15, high: 15 });
  });

  test('the band is never wider than a hand, whatever is in the window', () => {
    // Two notes four frets either side of the anchor are both in reach of it
    // and not of each other.
    const notes = [at(1, { fret: 5 }), at(1.1, { fret: 9 }), at(1.2, { fret: 13 })];
    const hand = handAt(notes, 1.1)!;

    expect(hand.high - hand.low).toBeLessThanOrEqual(4);
  });
});

describe('the neck around now', () => {
  test('a place used twice is drawn once', () => {
    const notes = [at(1, { fret: 5 }), at(1.1, { fret: 7 }), at(1.2, { fret: 5 })];

    expect(spotsAround(notes, 1).map((n) => n.fret)).toEqual([5, 7]);
  });

  test('the same fret on two strings is two places', () => {
    const notes = [at(1, { string: 1, fret: 5 }), at(1.1, { string: 2, fret: 5 })];

    expect(spotsAround(notes, 1)).toHaveLength(2);
  });

  test('a clip far from now puts nothing on the neck', () => {
    expect(aroundNow([at(40)], 1)).toEqual([]);
  });
});

describe('techniques', () => {
  test('a bend is marked, because the arranger measured it', () => {
    expect(techniqueOf(at(1, { bendSemitones: 2 }))).toBe('bend');
  });

  test('nothing else is claimed', () => {
    // A hammer-on and a picked note look identical in a transcription. Putting
    // HAMMER on the screen would be a coin toss dressed up as teaching.
    expect(techniqueOf(at(1))).toBeNull();
  });
});
