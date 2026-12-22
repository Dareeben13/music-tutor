import { describe, expect, test } from '@rstest/core';
import { fretCentre, fretLine, fretMarks, handBand, inlays, neckFor, stringTop } from './neck';
import { parseTab, type Tab } from './tab';

const tabWith = (frets: number[], maxFret = 24): Tab =>
  parseTab({
    tuning: [64, 59, 55, 50, 45, 40],
    max_fret: maxFret,
    stem: 'guitar',
    shifts: 0,
    notes: frets.map((fret, i) => ({
      pitch: 64,
      onset: i * 0.2,
      duration: 0.2,
      confidence: 0.9,
      string: 1,
      fret,
      finger: fret === 0 ? 0 : 1,
    })),
    dropped: [],
  });

const right = { lastFret: 12, leftHanded: false };

describe('how much neck to draw', () => {
  test('a clip that never leaves the nut still gets a recognisable neck', () => {
    // Twelve frets with their inlays is what a guitarist reads position from.
    expect(neckFor(tabWith([1, 2, 3])).lastFret).toBe(12);
  });

  test('a clip that climbs gets the neck it needs, and one fret of air', () => {
    expect(neckFor(tabWith([5, 17])).lastFret).toBe(18);
  });

  test('the neck never runs past the end of the arranger’s own neck', () => {
    expect(neckFor(tabWith([24], 24)).lastFret).toBe(24);
  });
});

describe('where the frets fall', () => {
  test('the nut is at the start and the last fret at the end', () => {
    expect(fretLine(right, 0)).toBe(0);
    expect(fretLine(right, 12)).toBeCloseTo(100, 6);
  });

  test('frets crowd together as they climb, which is what makes a neck look real', () => {
    const first = fretLine(right, 1) - fretLine(right, 0);
    const last = fretLine(right, 12) - fretLine(right, 11);

    expect(first).toBeGreaterThan(last * 1.5);
  });

  test('the 12th fret of a 24 fret neck sits at half the string', () => {
    // The octave is the midpoint of the string, so on a neck drawn to the 24th
    // the 12th belongs two thirds of the way along, not halfway.
    const long = { lastFret: 24, leftHanded: false };

    expect(fretLine(long, 12) / fretLine(long, 24)).toBeCloseTo(0.5 / 0.75, 6);
  });

  test('a finger goes between the wires, not on them', () => {
    const centre = fretCentre(right, 5);

    expect(centre).toBeGreaterThan(fretLine(right, 4));
    expect(centre).toBeLessThan(fretLine(right, 5));
  });

  test('an open string sits behind the nut, where the hand is not', () => {
    expect(fretCentre(right, 0)).toBeLessThan(0);
  });
});

describe('left-handed', () => {
  const left = { lastFret: 12, leftHanded: true };

  test('the nut moves to the other end', () => {
    expect(fretLine(left, 0)).toBe(100);
    expect(fretLine(left, 12)).toBeCloseTo(0, 6);
  });

  test('every fret is the mirror of its right-handed place', () => {
    for (const fret of [1, 5, 7, 12]) {
      expect(fretCentre(left, fret)).toBeCloseTo(100 - fretCentre(right, fret), 6);
    }
  });

  test('the strings do not flip, because a left-handed guitar is strung the same way round', () => {
    // Mirroring the neck puts the low E back at the bottom of the picture. The
    // strings are in the same order either way; only the frets run backwards.
    expect(stringTop(1)).toBeLessThan(stringTop(6));
  });
});

describe('the markings a player reads position from', () => {
  test('inlays sit where a guitar has them', () => {
    expect(inlays(right).map((i) => i.fret)).toEqual([3, 5, 7, 9, 12]);
  });

  test('the 12th is the double dot', () => {
    expect(inlays(right).find((i) => i.fret === 12)?.double).toBe(true);
    expect(inlays(right).find((i) => i.fret === 5)?.double).toBe(false);
  });

  test('a long neck repeats the pattern above the octave', () => {
    expect(inlays({ lastFret: 24, leftHanded: false }).map((i) => i.fret)).toEqual([
      3, 5, 7, 9, 12, 15, 17, 19, 21, 24,
    ]);
  });

  test('every inlay gets a printed fret number', () => {
    expect(fretMarks(right).map((f) => f.fret)).toEqual([3, 5, 7, 9, 12]);
  });
});

describe('the hand band', () => {
  test('it covers from behind the lowest fret to the top of the reach', () => {
    const band = handBand(right, 5, 8)!;

    expect(band.left).toBeCloseTo(fretLine(right, 4), 6);
    expect(band.left + band.width).toBeCloseTo(fretLine(right, 8), 6);
  });

  test('open strings alone are not a hand position', () => {
    expect(handBand(right, 0, 0)).toBeNull();
  });

  test('left-handed, the band is still drawn left to right', () => {
    const left = { lastFret: 12, leftHanded: true };
    const band = handBand(left, 5, 8)!;

    expect(band.width).toBeGreaterThan(0);
    expect(band.left).toBeCloseTo(fretLine(left, 8), 6);
  });
});
