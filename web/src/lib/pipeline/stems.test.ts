import { describe, expect, test } from '@rstest/core';
import { STEM_NAME, STEM_ORDER, stemPathOf, stemsFromRow, teachable, type StemRow } from './stems';
import { SOURCES } from './types';

const row = (path: string, rms = -20, waveform = [0.5]): StemRow => ({
  path,
  rms_db: rms,
  waveform,
});

describe('naming the parts', () => {
  test('every source the separator can return has a name and a place in the order', () => {
    // A source with no label would reach the picker as a blank button.
    for (const source of SOURCES) {
      expect(STEM_NAME[source]).toBeTruthy();
      expect(STEM_ORDER).toContain(source);
    }
    expect(STEM_ORDER).toHaveLength(SOURCES.length);
  });

  test('drums are the only part a guitar cannot play', () => {
    const cannot = SOURCES.filter((s) => !teachable(s));
    expect(cannot).toEqual(['drums']);
  });
});

describe('reading stem_paths', () => {
  test('no column means no parts', () => {
    expect(stemsFromRow(null)).toEqual([]);
    expect(stemsFromRow(undefined)).toEqual([]);
    expect(stemsFromRow({})).toEqual([]);
  });

  test('parts come out in picker order, not the order the row stored them', () => {
    // The pipeline writes them sorted by name, which would put bass first.
    const stems = stemsFromRow({
      bass: row('b.wav'),
      drums: row('d.wav'),
      guitar: row('g.wav'),
    });
    expect(stems.map((s) => s.id)).toEqual(['guitar', 'bass', 'drums']);
  });

  test('a part carries its loudness and waveform through unchanged', () => {
    const stems = stemsFromRow({ guitar: row('g.wav', -14.2, [1, 0.5, 0.25]) });
    expect(stems[0].rmsDb).toBe(-14.2);
    expect(stems[0].waveform).toEqual([1, 0.5, 0.25]);
    expect(stems[0].name).toBe('Guitar');
  });

  test('a source this build has never heard of is skipped', () => {
    // A separator swapped in later could name a stem anything. One with no label
    // and no idea whether it is teachable is worse than one fewer option.
    const stems = stemsFromRow({ guitar: row('g.wav'), theremin: row('t.wav') });
    expect(stems.map((s) => s.id)).toEqual(['guitar']);
  });

  test('a part missing its waveform still draws as something', () => {
    const stems = stemsFromRow({ guitar: { path: 'g.wav' } as unknown as StemRow });
    expect(stems[0].waveform).toEqual([]);
    expect(stems[0].rmsDb).toBe(-120);
  });
});

describe('finding a part to play', () => {
  test('the path comes from the row', () => {
    const paths = { guitar: row(`u/j/stems/guitar.wav`) };
    expect(stemPathOf(paths, 'guitar')).toBe('u/j/stems/guitar.wav');
  });

  test('a part that is not there has no path', () => {
    expect(stemPathOf({ guitar: row('g.wav') }, 'vocals')).toBeNull();
    expect(stemPathOf(null, 'guitar')).toBeNull();
  });

  test('a stem id that is not a source is refused rather than looked up', () => {
    // The id reaches here from the screen. Nothing should be able to ask for a
    // key of the jsonb that is not one of the parts.
    expect(stemPathOf({ guitar: row('g.wav') }, 'constructor')).toBeNull();
    expect(stemPathOf({ guitar: row('g.wav') }, '__proto__')).toBeNull();
  });
});
