// What the arranger wrote, as the lesson player reads it (DAR-10, DAR-13).
//
// The file is ours, written by pipeline/musictutor/arrangement.py and fetched
// from storage. It is still parsed rather than cast, because the two sides ship
// separately: a learner's browser can hold a tab written by a version of the
// arranger that has since changed, and a lesson that renders eleven of twelve
// notes is worth more than one that shows a blank screen. So a note that does
// not make sense is dropped and the rest play.

/** String 1 is the high E and string 6 the low one, as every tab means it. */
export type StringNumber = 1 | 2 | 3 | 4 | 5 | 6;

/** 1 index, 2 middle, 3 ring, 4 little. 0 is an open string: no finger. */
export type Finger = 0 | 1 | 2 | 3 | 4;

export type TabNote = {
  /** MIDI note number, for playing it back and naming it. */
  pitch: number;
  /** Seconds from the start of the clip. */
  onset: number;
  durationSec: number;
  /** The transcriber's confidence, 0 to 1. Under 0.7 is shown as unsure (DAR-18). */
  confidence: number;
  string: StringNumber;
  fret: number;
  finger: Finger;
  /** Semitones the note is bent up, when the arranger folded a slide into it. */
  bendSemitones?: number;
};

import { readPhrases, type Phrase } from './phrase';

/** A note the arranger could not place, kept so the player can say so. */
export type DroppedNote = {
  pitch: number;
  onset: number;
  durationSec: number;
  /** As the arranger wrote it: octave_double, out_of_range, unreachable, bend. */
  reason: string;
};

export type Tab = {
  /** Open pitch of each string, string 1 first. A fret means nothing without it. */
  tuning: number[];
  maxFret: number;
  /** Which separated part this is a tab of, such as "guitar". */
  stem: string;
  /** How many times the hand moves across the whole clip. */
  shifts: number;
  /** In playing order: onset first, then high note to low within a chord. */
  notes: TabNote[];
  dropped: DroppedNote[];
  /** The teachable chunks, in playing order. Empty on a tab written before DAR-15. */
  phrases: Phrase[];
};

export class TabUnreadable extends Error {}

const STANDARD = [64, 59, 55, 50, 45, 40];

const isObject = (v: unknown): v is Record<string, unknown> =>
  typeof v === 'object' && v !== null && !Array.isArray(v);

/** A finite number, or null. PostgREST and JSON both have ways of saying 2 that aren't 2. */
function num(v: unknown): number | null {
  const n = typeof v === 'string' ? Number(v) : v;
  return typeof n === 'number' && Number.isFinite(n) ? n : null;
}

/**
 * Reads a tab file. Throws only when there is no lesson to show at all.
 *
 * A file with no readable note is an error rather than an empty lesson,
 * because the two look the same on screen and mean very different things: one
 * is a clip the arranger found nothing in, the other is a bug in this parser.
 */
export function parseTab(raw: unknown): Tab {
  if (!isObject(raw)) throw new TabUnreadable('The lesson file is not readable.');

  const tuning = Array.isArray(raw.tuning)
    ? raw.tuning.map(num).filter((n): n is number => n !== null)
    : [];
  const maxFret = num(raw.max_fret) ?? 24;

  const notes: TabNote[] = [];
  for (const item of Array.isArray(raw.notes) ? raw.notes : []) {
    const note = readNote(item, maxFret);
    if (note) notes.push(note);
  }
  if (notes.length === 0) throw new TabUnreadable('This lesson has no notes to play.');

  // The arranger writes them in order and nothing downstream re-sorts, so this
  // is cheap insurance rather than real work. Everything after it, from the
  // note under the playhead to the loop bounds, assumes time runs forwards.
  notes.sort((a, b) => a.onset - b.onset || b.pitch - a.pitch);

  const dropped: DroppedNote[] = [];
  for (const item of Array.isArray(raw.dropped) ? raw.dropped : []) {
    const note = readDropped(item);
    if (note) dropped.push(note);
  }

  return {
    tuning: tuning.length === 6 ? tuning : STANDARD,
    maxFret,
    stem: typeof raw.stem === 'string' ? raw.stem : 'guitar',
    shifts: num(raw.shifts) ?? 0,
    notes,
    dropped,
    // After the sort and the drops, because a phrase is handed the notes it
    // ends up with rather than the ones the file hoped for.
    phrases: readPhrases(raw, notes),
  };
}

function readNote(raw: unknown, maxFret: number): TabNote | null {
  if (!isObject(raw)) return null;
  const pitch = num(raw.pitch);
  const onset = num(raw.onset);
  const duration = num(raw.duration);
  const string = num(raw.string);
  const fret = num(raw.fret);
  if (pitch === null || onset === null || string === null || fret === null) return null;
  if (string < 1 || string > 6 || !Number.isInteger(string)) return null;
  if (fret < 0 || fret > maxFret) return null;
  if (onset < 0) return null;

  const bend = num(raw.bend);
  return {
    pitch: Math.round(pitch),
    onset,
    // A note with no length still has to be drawn, and zero would make it
    // invisible rather than brief.
    durationSec: duration !== null && duration > 0 ? duration : 0.15,
    confidence: clamp(num(raw.confidence) ?? 1, 0, 1),
    string: string as StringNumber,
    fret: Math.round(fret),
    finger: readFinger(raw.finger, fret),
    ...(bend !== null && bend > 0 ? { bendSemitones: bend } : {}),
  };
}

/**
 * A tab written before the arranger assigned fingers has none. Rather than
 * leave those notes a colour that means nothing, an open string is no finger
 * and anything else falls back to the index, which is what a learner's hand
 * does when nobody has told it otherwise.
 */
function readFinger(raw: unknown, fret: number): Finger {
  const n = num(raw);
  if (n === null) return fret === 0 ? 0 : 1;
  const rounded = Math.round(n);
  return (rounded >= 0 && rounded <= 4 ? rounded : 1) as Finger;
}

function readDropped(raw: unknown): DroppedNote | null {
  if (!isObject(raw)) return null;
  const pitch = num(raw.pitch);
  const onset = num(raw.onset);
  if (pitch === null || onset === null) return null;
  return {
    pitch: Math.round(pitch),
    onset,
    durationSec: num(raw.duration) ?? 0,
    reason: typeof raw.reason === 'string' ? raw.reason : 'unknown',
  };
}

function clamp(n: number, lo: number, hi: number): number {
  return Math.min(hi, Math.max(lo, n));
}

/** Where the clip ends, as far as the tab knows: the last note's last moment. */
export function tabEnd(tab: Tab): number {
  let end = 0;
  for (const n of tab.notes) end = Math.max(end, n.onset + n.durationSec);
  return end;
}

/** The lowest and highest fret played, which is how much neck the stage needs. */
export function fretRange(tab: Tab): { low: number; high: number } {
  let low = Infinity;
  let high = 0;
  for (const n of tab.notes) {
    if (n.fret > 0) low = Math.min(low, n.fret);
    high = Math.max(high, n.fret);
  }
  return { low: low === Infinity ? 0 : low, high };
}
