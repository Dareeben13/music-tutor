// Looping a stretch of the clip (DAR-13).
//
// The one thing a learner does more than anything else is play four seconds
// over and over, so the loop is not a feature next to playback, it is most of
// what playback is for. All of the arithmetic lives here, away from the audio
// element, so the awkward parts are testable: a loop dragged backwards, a loop
// shorter than a note, a playhead left outside the loop when one is made.

import type { TabNote } from './tab';

export type Loop = { from: number; to: number };

/** Shorter than this is a mis-click rather than a selection. */
export const MIN_LOOP_SEC = 0.4;

/**
 * How far before the first note a loop starts.
 *
 * Seeking to the exact onset clips the attack, which is the part of a note
 * that tells you it was picked and not slurred, and the clipped version is what
 * the learner would hear on every repeat.
 */
export const LEAD_IN_SEC = 0.08;

/** How close a dragged edge has to be to a note to be taken as meaning that note. */
const SNAP_SEC = 0.35;

/**
 * A loop from two points of a drag, in whichever order they came.
 *
 * Null for a drag too short to mean anything, so a stray click clears the loop
 * rather than trapping playback in a tenth of a second.
 */
export function loopFromDrag(a: number, b: number, duration: number): Loop | null {
  const from = clamp(Math.min(a, b), 0, duration);
  const to = clamp(Math.max(a, b), 0, duration);
  return to - from >= MIN_LOOP_SEC ? { from, to } : null;
}

/**
 * Pulls a loop's edges onto the notes near them.
 *
 * A loop a tenth of a second late swallows the first note's attack, and one a
 * tenth early tacks a silent beat onto every repeat. Both are wrong in a way
 * that is hard to see on a timeline and obvious the moment you hear it, so the
 * edges go to the notes rather than where the finger landed.
 */
export function snapLoop(loop: Loop, notes: readonly TabNote[], duration: number): Loop {
  const first = nearestOnset(notes, loop.from);
  const from = first !== null ? Math.max(0, first - LEAD_IN_SEC) : loop.from;

  // The end goes past the last note inside the loop rather than onto the next
  // one, so a loop that ends on a long note lets it ring instead of cutting it.
  const last = lastNoteBefore(notes, loop.to);
  const to = last !== null ? Math.min(duration, Math.max(loop.to, last.onset + last.durationSec)) : loop.to;

  return to - from >= MIN_LOOP_SEC ? { from, to } : loop;
}

/**
 * Where playback should jump to, or null to carry on.
 *
 * Covers the playhead being past the end of the loop, which is the ordinary
 * case, and being before its start, which happens when a loop is drawn further
 * along the clip than the playhead already is.
 */
export function wrap(t: number, loop: Loop | null): number | null {
  if (!loop) return null;
  if (t >= loop.to) return loop.from;
  if (t < loop.from) return loop.from;
  return null;
}

/** True when a note falls inside the loop, so the stage can fade the rest. */
export function inLoop(note: TabNote, loop: Loop | null): boolean {
  if (!loop) return true;
  return note.onset >= loop.from && note.onset < loop.to;
}

/** The notes inside the loop, for counting them on screen. */
export function notesInLoop(notes: readonly TabNote[], loop: Loop | null): TabNote[] {
  return loop ? notes.filter((n) => inLoop(n, loop)) : [...notes];
}

/**
 * A loop around one note and the few after it.
 *
 * What "loop this bit" means when a learner taps a note rather than drawing a
 * range. Bars would be better and there are none: reading rhythm is DAR-11, so
 * until then a handful of notes is the closest thing to a phrase on offer.
 */
export function loopAround(
  notes: readonly TabNote[],
  index: number,
  duration: number,
  count = 6,
): Loop | null {
  if (index < 0 || index >= notes.length) return null;
  const from = Math.max(0, notes[index].onset - LEAD_IN_SEC);
  const last = notes[Math.min(notes.length - 1, index + count - 1)];
  const to = Math.min(duration, Math.max(from + MIN_LOOP_SEC, last.onset + last.durationSec));
  return { from, to };
}

function nearestOnset(notes: readonly TabNote[], t: number): number | null {
  let best: number | null = null;
  let gap = SNAP_SEC;
  for (const note of notes) {
    const d = Math.abs(note.onset - t);
    if (d <= gap) {
      gap = d;
      best = note.onset;
    }
    if (note.onset - t > SNAP_SEC) break;
  }
  return best;
}

function lastNoteBefore(notes: readonly TabNote[], t: number): TabNote | null {
  let best: TabNote | null = null;
  for (const note of notes) {
    if (note.onset >= t) break;
    best = note;
  }
  return best;
}

function clamp(n: number, lo: number, hi: number): number {
  return Math.min(hi, Math.max(lo, n));
}
