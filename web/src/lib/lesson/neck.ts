// Where things sit on the drawn neck (DAR-13).
//
// Everything is a percentage of the stage, so the neck is one element that
// scales and the notes on it stay where they belong. Nothing here knows about
// time or playback: it answers "where is the 7th fret of the G string", and the
// player decides what to draw there.

import type { StringNumber, Tab } from './tab';
import { fretRange } from './tab';

/**
 * Fret spacing is not even. Each fret halves the remaining string length by
 * the twelfth root of two, so the 12th fret sits at exactly half the scale
 * length and the frets crowd together as they climb. Drawing them evenly is
 * the single thing that makes a fretboard look wrong to anyone who plays, and
 * it also puts the dots in the wrong place relative to the inlays.
 */
const scale = (fret: number) => 1 - Math.pow(2, -fret / 12);

/** Enough neck to be recognisable, even for a clip that never leaves the nut. */
export const MIN_LAST_FRET = 12;

export type Neck = {
  /** The highest fret drawn. The nut is always on screen. */
  lastFret: number;
  leftHanded: boolean;
};

/**
 * How much neck this tab needs.
 *
 * Always from the nut, because an open string is a real note and a neck that
 * starts at the 5th fret has nowhere to put one. Always at least to the 12th,
 * because the inlays at 3, 5, 7, 9 and 12 are how a guitarist reads position at
 * a glance, and a neck cut off at the 8th fret reads as a toy.
 */
export function neckFor(tab: Tab, leftHanded = false): Neck {
  const { high } = fretRange(tab);
  return { lastFret: Math.max(MIN_LAST_FRET, Math.min(tab.maxFret, high + 1)), leftHanded };
}

/** Where the fret wire *after* `fret` sits, 0 to 100 across the neck. The nut is 0. */
export function fretLine(neck: Neck, fret: number): number {
  const x = (scale(fret) / scale(neck.lastFret)) * 100;
  return neck.leftHanded ? 100 - x : x;
}

/**
 * Where a finger goes for `fret`, 0 to 100.
 *
 * An open string has no fretted place, so it sits just behind the nut, which is
 * where the hand is not: that is the point of it.
 */
export function fretCentre(neck: Neck, fret: number): number {
  if (fret === 0) return neck.leftHanded ? 102 : -2;
  const a = scale(fret - 1);
  const b = scale(fret);
  const x = (((a + b) / 2) / scale(neck.lastFret)) * 100;
  return neck.leftHanded ? 100 - x : x;
}

/** Top of string `s` as a percentage of the neck's height. String 1 is the high E, at the top. */
export function stringTop(s: StringNumber | number): number {
  return 14 + (s - 1) * 15.6;
}

/** Every fret wire to draw, nut included. */
export function fretLines(neck: Neck): { fret: number; left: number }[] {
  const out = [];
  for (let fret = 0; fret <= neck.lastFret; fret++) out.push({ fret, left: fretLine(neck, fret) });
  return out;
}

/** Position markers, in the places a guitar actually has them. */
export function inlays(neck: Neck): { fret: number; left: number; double: boolean }[] {
  const out = [];
  for (let fret = 3; fret <= neck.lastFret; fret++) {
    const single = [3, 5, 7, 9].includes(fret % 12) && fret % 12 !== 0;
    const double = fret % 12 === 0;
    if (single || double) out.push({ fret, left: fretCentre(neck, fret), double });
  }
  return out;
}

/** The fret numbers worth printing under the neck. */
export function fretMarks(neck: Neck): { fret: number; left: number }[] {
  return inlays(neck)
    .filter((i) => !i.double || i.fret % 12 === 0)
    .map(({ fret, left }) => ({ fret, left }));
}

/** The span the hand covers, as a band across the neck. Empty when nothing is fretted. */
export function handBand(neck: Neck, low: number, high: number): { left: number; width: number } | null {
  if (low <= 0) return null;
  const a = fretLine(neck, low - 1);
  const b = fretLine(neck, high);
  return { left: Math.min(a, b), width: Math.abs(b - a) };
}

/** Thickness of a drawn string, in pixels. The low E is the fat one. */
export function stringWeight(s: StringNumber | number): number {
  return 1.4 + (s - 1) * 0.55;
}

/** The names printed down the left of the neck, string 1 first. */
export const STRING_SHORT = ['e', 'B', 'G', 'D', 'A', 'E'] as const;
export const STRING_NAMES = ['high E', 'B', 'G', 'D', 'A', 'low E'] as const;
