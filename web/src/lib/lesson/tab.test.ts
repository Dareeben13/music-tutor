import { describe, expect, test } from '@rstest/core';
import { TabUnreadable, fretRange, parseTab, tabEnd } from './tab';

const note = (over: Record<string, unknown> = {}) => ({
  pitch: 64,
  onset: 1,
  duration: 0.3,
  confidence: 0.9,
  string: 1,
  fret: 0,
  finger: 0,
  ...over,
});

const file = (over: Record<string, unknown> = {}) => ({
  model: 'fretboard-dp-1',
  tuning: [64, 59, 55, 50, 45, 40],
  max_fret: 24,
  stem: 'guitar',
  shifts: 3,
  notes: [note()],
  dropped: [],
  ...over,
});

describe('reading a tab file', () => {
  test('a file from the arranger comes through whole', () => {
    const tab = parseTab(file({ notes: [note({ string: 2, fret: 5, finger: 1, bend: 2 })] }));

    expect(tab.stem).toBe('guitar');
    expect(tab.shifts).toBe(3);
    expect(tab.notes).toHaveLength(1);
    expect(tab.notes[0]).toMatchObject({ string: 2, fret: 5, finger: 1, bendSemitones: 2 });
  });

  test('a note with no bend has none, rather than a zero', () => {
    // The stage asks `if (note.bendSemitones)`, and a 0 that is present reads
    // the same as absent there but not in a test or a tab export.
    expect(parseTab(file()).notes[0].bendSemitones).toBeUndefined();
    expect(parseTab(file({ notes: [note({ bend: 0 })] })).notes[0].bendSemitones).toBeUndefined();
  });

  test('a note that makes no sense is dropped and the rest play', () => {
    const tab = parseTab(
      file({
        notes: [note(), note({ string: 9 }), note({ fret: -1 }), note({ pitch: 'x', onset: 'x' }), note({ fret: 7 })],
      }),
    );

    expect(tab.notes).toHaveLength(2);
    expect(tab.notes.map((n) => n.fret)).toEqual([0, 7]);
  });

  test('a fret past the end of the neck is refused', () => {
    expect(parseTab(file({ max_fret: 12, notes: [note(), note({ fret: 20 })] })).notes).toHaveLength(1);
  });

  test('notes come back in playing order whatever order they arrived in', () => {
    const tab = parseTab(
      file({ notes: [note({ onset: 3 }), note({ onset: 1 }), note({ onset: 2, pitch: 60 }), note({ onset: 2, pitch: 72 })] }),
    );

    expect(tab.notes.map((n) => n.onset)).toEqual([1, 2, 2, 3]);
    // Within one chord, the top note first, which is the order a tab is read in.
    expect(tab.notes[1].pitch).toBe(72);
  });

  test('a file with nothing playable in it is an error, not an empty lesson', () => {
    // The two look identical on screen and mean completely different things.
    expect(() => parseTab(file({ notes: [] }))).toThrow(TabUnreadable);
    expect(() => parseTab(file({ notes: [note({ string: 0 })] }))).toThrow(TabUnreadable);
    expect(() => parseTab('not a tab')).toThrow(TabUnreadable);
    expect(() => parseTab(null)).toThrow(TabUnreadable);
  });

  test('a tab written before the arranger assigned fingers still plays', () => {
    const { finger, ...noFinger } = note({ fret: 5 });
    void finger;
    const tab = parseTab(file({ notes: [noFinger] }));

    expect(tab.notes[0].finger).toBe(1);
  });

  test('an open string with no finger field is still open', () => {
    const { finger, ...noFinger } = note({ fret: 0 });
    void finger;
    expect(parseTab(file({ notes: [noFinger] })).notes[0].finger).toBe(0);
  });

  test('a tuning that is not six strings falls back to standard', () => {
    expect(parseTab(file({ tuning: [64, 59] })).tuning).toEqual([64, 59, 55, 50, 45, 40]);
    expect(parseTab(file({ tuning: 'E standard' })).tuning).toEqual([64, 59, 55, 50, 45, 40]);
  });

  test('a note with no length gets a short one rather than being invisible', () => {
    expect(parseTab(file({ notes: [note({ duration: 0 })] })).notes[0].durationSec).toBeGreaterThan(0);
  });

  test('numbers that arrive as strings are read as numbers', () => {
    // Postgres hands back numeric as a JSON string, and this file has been
    // through a column before now.
    const tab = parseTab(file({ notes: [note({ onset: '2.5', fret: '7', string: '3' })] }));

    expect(tab.notes[0]).toMatchObject({ onset: 2.5, fret: 7, string: 3 });
  });

  test('dropped notes come through with their reasons', () => {
    const tab = parseTab(
      file({ dropped: [{ pitch: 60, onset: 1, duration: 0.2, reason: 'octave_double' }, { nonsense: true }] }),
    );

    expect(tab.dropped).toHaveLength(1);
    expect(tab.dropped[0].reason).toBe('octave_double');
  });
});

describe('what the tab covers', () => {
  test('the clip ends when the last note stops ringing', () => {
    const tab = parseTab(file({ notes: [note({ onset: 1, duration: 0.5 }), note({ onset: 2, duration: 1.5 })] }));

    expect(tabEnd(tab)).toBe(3.5);
  });

  test('the fret range ignores open strings, which are not a hand position', () => {
    const tab = parseTab(file({ notes: [note({ fret: 0 }), note({ fret: 5 }), note({ fret: 8 })] }));

    expect(fretRange(tab)).toEqual({ low: 5, high: 8 });
  });

  test('a tab played entirely on open strings has no low fret', () => {
    expect(fretRange(parseTab(file({ notes: [note({ fret: 0 })] })))).toEqual({ low: 0, high: 0 });
  });
});
