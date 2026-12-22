// Reading a tab at a moment in time (DAR-13).
//
// The player asks the same handful of questions sixty times a second: which
// note is under the playhead, what is coming, where is the hand. All of them
// are answered here, against a note list that is already in time order, so the
// stage component is left with nothing to do but draw.

import type { TabNote } from './tab';

/** How far ahead the lane shows, in seconds. Roughly two bars at a walking tempo. */
export const LOOK_AHEAD = 3.2;
/** How long a note stays on screen after it has been played. */
export const LOOK_BEHIND = 0.9;

/** The slice of the clip the neck is drawn for: what the hand is doing now and next. */
const HAND_BEHIND = 0.4;
const HAND_AHEAD = 1.6;
/** Frets the hand covers without moving. The arranger's MAX_SPAN, and the same reason. */
const HAND_SPAN = 4;

/**
 * The note under the playhead: the last one to have started.
 *
 * -1 before the first note, which is a real state and not an error. A clip
 * usually opens with a count-in, a breath or a bar of drums, and the player has
 * to show something sensible for it.
 */
export function indexAt(notes: readonly TabNote[], t: number): number {
  let lo = 0;
  let hi = notes.length - 1;
  let found = -1;
  while (lo <= hi) {
    const mid = (lo + hi) >> 1;
    if (notes[mid].onset <= t) {
      found = mid;
      lo = mid + 1;
    } else {
      hi = mid - 1;
    }
  }
  return found;
}

/** The first note at or after `t`, or -1 past the end. Used by Next note and by looping. */
export function indexFrom(notes: readonly TabNote[], t: number): number {
  const at = indexAt(notes, t);
  // indexAt lands on a note that has already started, so the one after it is
  // the first that has not. An exact hit on an onset counts as not yet played.
  if (at >= 0 && notes[at].onset >= t) return at;
  const next = at + 1;
  return next < notes.length ? next : -1;
}

/**
 * The notes struck with `index`, itself included.
 *
 * A chord arrives as several notes at one onset, and every part of the screen
 * that says "this note" means "this handful of notes" when one is a chord.
 */
export function struckWith(notes: readonly TabNote[], index: number, within = 0.05): number[] {
  if (index < 0 || index >= notes.length) return [];
  const at = notes[index].onset;
  const out = [];
  for (let i = index; i >= 0 && at - notes[i].onset <= within; i--) out.unshift(i);
  for (let i = index + 1; i < notes.length && notes[i].onset - at <= within; i++) out.push(i);
  return out;
}

/** Index of the first note of the next chord or note after `index`. -1 at the end. */
export function nextIndex(notes: readonly TabNote[], index: number): number {
  const group = struckWith(notes, index);
  const after = (group.length ? group[group.length - 1] : index) + 1;
  return after < notes.length ? after : -1;
}

/** Index of the first note of the previous chord or note. -1 at the start. */
export function prevIndex(notes: readonly TabNote[], index: number): number {
  const group = struckWith(notes, index);
  const before = (group.length ? group[0] : index) - 1;
  if (before < 0) return -1;
  return struckWith(notes, before)[0];
}

export type Visible = { index: number; note: TabNote; left: number; played: boolean };

/**
 * The notes to draw in the lane, with how far along it each one sits.
 *
 * `nowAt` is where the NOW line is, as a percentage, so most of the lane is
 * what is coming rather than what has gone: a learner needs to see a note
 * before it arrives, and has no use at all for one they have already missed.
 */
export function visibleNotes(
  notes: readonly TabNote[],
  now: number,
  nowAt: number,
): Visible[] {
  const span = 100 - nowAt;
  const out: Visible[] = [];
  // Seek to the first note still on screen rather than walking the clip from
  // its start. This runs on every animation frame, and a sixty second solo has
  // three hundred notes in it.
  for (let i = Math.max(0, indexAt(notes, now - LOOK_BEHIND)); i < notes.length; i++) {
    const delta = notes[i].onset - now;
    if (delta > LOOK_AHEAD) break;
    if (delta < -LOOK_BEHIND) continue;
    out.push({
      index: i,
      note: notes[i],
      left: nowAt + (delta / LOOK_AHEAD) * span,
      played: delta < 0,
    });
  }
  return out;
}

/** The notes the neck is drawn for: what is being played around `now`. */
export function aroundNow(notes: readonly TabNote[], now: number): TabNote[] {
  const out: TabNote[] = [];
  for (let i = Math.max(0, indexAt(notes, now - HAND_BEHIND)); i < notes.length; i++) {
    const note = notes[i];
    if (note.onset - now > HAND_AHEAD) break;
    if (now - note.onset <= HAND_BEHIND || note.onset >= now) out.push(note);
  }
  return out;
}

export type Hand = { low: number; high: number };

/**
 * Where the hand is sitting, from the frets it is about to play.
 *
 * Read off the notes rather than carried in the file. The arranger seats the
 * hand on the lowest fret of each stretch, so the lowest fretted note in this
 * slice of time is that seat, and the highest says how far the fingers reach.
 * Null when nothing fretted is happening, which is open strings or silence.
 */
export function handAt(notes: readonly TabNote[], now: number): Hand | null {
  const near = aroundNow(notes, now).filter((n) => n.fret > 0);
  if (near.length === 0) return null;

  // Anchored on the note nearest the playhead, not spread across everything in
  // the window. A window that straddles a position change holds both sides of
  // it, and the union of the two is a reach no hand has: a band from the 8th
  // fret to the 17th says the hand is somewhere it has never been.
  const anchor = near.reduce((best, note) =>
    Math.abs(note.onset - now) < Math.abs(best.onset - now) ? note : best,
  ).fret;

  let low = anchor;
  let high = anchor;
  for (const note of near) {
    if (Math.abs(note.fret - anchor) > HAND_SPAN) continue;
    low = Math.min(low, note.fret);
    high = Math.max(high, note.fret);
  }
  // Still capped, because two notes four frets either side of the anchor are
  // within reach of it and not of each other.
  return { low, high: Math.min(high, low + HAND_SPAN) };
}

/**
 * What a note asks the hand to do beyond putting a finger down.
 *
 * Only a bend, and only because the arranger measured one: Basic Pitch hands
 * back a pitch contour, and a note whose own pitch climbs into the next one is
 * a bend rather than two picks. Everything else a tab usually marks, a hammer
 * on, a pull off, a slide, is about how a note was struck, and nothing in a
 * transcription records that. Guessing at them would put a word on the screen
 * that is right about as often as a coin, which is worse than saying nothing.
 */
export function techniqueOf(note: TabNote): 'bend' | null {
  return note.bendSemitones ? 'bend' : null;
}

/** Every distinct place on the neck this slice of time uses, nearest in time first. */
export function spotsAround(notes: readonly TabNote[], now: number): TabNote[] {
  const seen = new Set<string>();
  const out: TabNote[] = [];
  for (const note of aroundNow(notes, now)) {
    const key = `${note.string}-${note.fret}`;
    if (seen.has(key)) continue;
    seen.add(key);
    out.push(note);
  }
  return out;
}
