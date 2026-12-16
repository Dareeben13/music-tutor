// Geometry for the fretboard preview on the welcome screens: frets 4 to 9,
// an A minor pentatonic run in box 1 at the 5th fret. Real lessons get their
// own fretboard (DAR-13); this one only has to show what a lesson looks like.

export type Finger = 1 | 2 | 3 | 4;

/** [string (0 = high e, 5 = low E), fret, finger] in playing order. */
export const RUN: readonly (readonly [number, number, Finger])[] = [
  [5, 5, 1], [5, 8, 4], [4, 5, 1], [4, 7, 3], [3, 5, 1], [3, 7, 3],
  [2, 5, 1], [2, 7, 3], [1, 5, 1], [1, 8, 4], [0, 5, 1], [0, 8, 4],
];

export const LOW_FRET = 4;
export const HIGH_FRET = 9;
export const WIDTH = 640;
const NUT = 18;

const pos = (n: number) => 1 - Math.pow(2, -n / 12);

/** x of the fret wire after fret n, right-handed. */
export function fretX(n: number): number {
  const a = pos(LOW_FRET - 1);
  const b = pos(HIGH_FRET);
  return NUT + 14 + ((pos(n) - a) / (b - a)) * (WIDTH - NUT - 30);
}

/** x of the middle of fret n, where a finger goes. */
export function fretMid(n: number): number {
  return (fretX(n - 1) + fretX(n)) / 2;
}

export function stringY(s: number): number {
  return 42 + s * 35.2;
}

/** Mirror for left-handed players: the nut moves to the right. */
export function mirror(x: number, leftHanded: boolean): number {
  return leftHanded ? WIDTH - x : x;
}
