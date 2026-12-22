import { describe, expect, test } from '@rstest/core';
import { actionFor, chordLine, clock, dotLabel, droppedReason, fingerOf, noteName, ordinal, placeOf, positionLine } from './describe';
import type { TabNote } from './tab';

const note = (over: Partial<TabNote> = {}): TabNote => ({
  pitch: 69,
  onset: 1,
  durationSec: 0.2,
  confidence: 0.9,
  string: 1,
  fret: 5,
  finger: 1,
  ...over,
});

describe('naming things', () => {
  test('ordinals read the way a teacher says them', () => {
    expect([1, 2, 3, 4, 11, 12, 13, 21, 22].map(ordinal)).toEqual([
      '1st', '2nd', '3rd', '4th', '11th', '12th', '13th', '21st', '22nd',
    ]);
  });

  test('a pitch gets a note name', () => {
    expect(noteName(69)).toBe('A');
    expect(noteName(60)).toBe('C');
  });

  test('a place on the neck is said the way it is said out loud', () => {
    expect(placeOf(note({ string: 1, fret: 5 }))).toBe('high E string, 5th fret');
    expect(placeOf(note({ string: 6, fret: 12 }))).toBe('low E string, 12th fret');
  });

  test('an open string is open, not the 0th fret', () => {
    expect(placeOf(note({ string: 2, fret: 0 }))).toBe('B string, open');
    expect(fingerOf(0)).toBe('Open string');
  });

  test('fingers are named, not numbered, because a colour alone means nothing', () => {
    expect(fingerOf(1)).toBe('Index finger');
    expect(fingerOf(4)).toBe('Little finger');
  });
});

describe('what to do with the note', () => {
  test('an ordinary note is picked once', () => {
    expect(actionFor(note(), null, 'beginner')).toBe('Pick it once.');
  });

  test('a bend names the fret it has to reach', () => {
    // Playing the target first is how anyone gets a bend in tune.
    expect(actionFor(note({ fret: 8, bendSemitones: 2 }), null, 'beginner')).toBe(
      'Pick it, then push the string up until it sounds like the 10th fret.',
    );
  });

  test('an intermediate is told the name of the thing, not the mechanics', () => {
    expect(actionFor(note({ fret: 8, bendSemitones: 2 }), null, 'intermediate')).toBe(
      'Bend it until it sounds like the 10th fret.',
    );
  });

  test('the same spot twice is named, because it reads as a mistake otherwise', () => {
    const before = note({ string: 2, fret: 7 });

    expect(actionFor(note({ string: 2, fret: 7 }), before, 'beginner')).toBe('Same spot again. Pick it once more.');
  });

  test('a jump to another string says which string', () => {
    const before = note({ string: 1, fret: 5 });

    expect(actionFor(note({ string: 3, fret: 5 }), before, 'beginner')).toBe(
      'Hop over to the G string and pick it once.',
    );
  });

  test('an open string says to keep a finger off it', () => {
    expect(actionFor(note({ fret: 0 }), null, 'beginner')).toContain('No finger on it');
  });
});

describe('where you are in the clip', () => {
  test('the count says what is coming next', () => {
    expect(positionLine(11, 311, note({ string: 2, fret: 7 }))).toBe('Note 12 of 311 · next: B string, 7th');
  });

  test('the last note says it is the last one', () => {
    expect(positionLine(310, 311, null)).toBe('Note 311 of 311 · last one');
  });

  test('a chord is named by the notes in it, each said once', () => {
    // An open E is six strings and three note names. Reading back "E B E G#
    // B E" tells a learner nothing they can use.
    expect(chordLine([note({ pitch: 40 }), note({ pitch: 47 }), note({ pitch: 52 })])).toBe('3 notes together · E B');
  });

  test('the clock is minutes and seconds', () => {
    expect([0, 9, 64, 605].map(clock)).toEqual(['0:00', '0:09', '1:04', '10:05']);
    expect(clock(-3)).toBe('0:00');
  });
});

describe('owning up to notes that are missing', () => {
  test('each reason is said in words a learner can act on', () => {
    expect(droppedReason('octave_double', 4)).toContain('an octave apart');
    expect(droppedReason('out_of_range', 1)).toContain('standard tuning');
    expect(droppedReason('unreachable', 2)).toContain('no string left free');
    expect(droppedReason('bend', 1)).toContain('as a bend');
  });

  test('one note is a note and two are notes', () => {
    expect(droppedReason('bend', 1)).toContain('1 note ');
    expect(droppedReason('bend', 3)).toContain('3 notes ');
  });

  test('a reason nobody has seen before still says something', () => {
    expect(droppedReason('something_new', 2)).toBe('2 notes left out.');
  });
});

describe('what a screen reader hears', () => {
  test('a dot says where it is, which finger, and what it sounds', () => {
    // Colour never carries meaning alone, so the finger is in the words too.
    expect(dotLabel(note({ string: 1, fret: 5, finger: 1, pitch: 69 }))).toBe(
      'high E string, 5th fret, Index finger. A. Play it.',
    );
  });

  test('an open string does not claim a finger', () => {
    expect(dotLabel(note({ fret: 0, finger: 0 }))).toContain('played open');
  });
});
