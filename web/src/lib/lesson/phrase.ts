// The phrases a solo splits into, as the player navigates them (DAR-15).
//
// The pipeline decides where the phrases are; `pipeline/musictutor/phrasing.py`
// is the argument for each cut and this file does not re-litigate it. What is
// here is the two things the browser has to work out for itself: which notes a
// phrase holds, and which phrase the playhead is in.
//
// Note membership is worked out from onsets rather than read from the file,
// even though the file carries `first` and `count`. Those are indices into the
// arranger's note list, and `parseTab` drops notes it cannot read, so one
// unreadable note would slide every phrase after it onto the wrong notes. A
// phrase is a stretch of time either way, and time is the one thing both sides
// agree on.

import { LEAD_IN_SEC, type Loop } from './loop';
import type { TabNote } from './tab';

/** How hard a phrase is, in a word. */
export type PhraseBand = 'easy' | 'moderate' | 'hard';

/** Why a phrase starts where it does, as the splitter wrote it. */
export type PhraseCut = 'start' | 'rest' | 'turn' | 'shift' | 'length';

export type Phrase = {
  /** As numbered in the file, which is also playing order. */
  index: number;
  /** Seconds from the start of the clip. */
  start: number;
  end: number;
  /** The first note in it, and how many, worked out here rather than read. */
  first: number;
  count: number;
  startsOn: PhraseCut;
  /** 0 to 1. The bands below are cuts through this. */
  difficulty: number;
  band: PhraseBand;
  /** What fraction of the recorded speed to practise it at. */
  practiceTempo: number;
  /** Practice order, 1 first. Easiest first, not playing order. */
  order: number;
  /** Mean transcriber confidence across the phrase. */
  confidence: number;
  /** Plain sentences saying what is hard about it. */
  why: string[];
};

// Where the bands sit, for a file that carries a difficulty and no band.
// EASY_BELOW and HARD_ABOVE in phrasing.py, and the same caveat as the tuning
// fallback in tab.ts: a copy here is a guess at what the writer meant, used
// only when the writer did not say.
const EASY_BELOW = 0.3;
const HARD_ABOVE = 0.6;

const CUTS: PhraseCut[] = ['start', 'rest', 'turn', 'shift', 'length'];

const isObject = (v: unknown): v is Record<string, unknown> =>
  typeof v === 'object' && v !== null && !Array.isArray(v);

function num(v: unknown): number | null {
  const n = typeof v === 'string' ? Number(v) : v;
  return typeof n === 'number' && Number.isFinite(n) ? n : null;
}

function clamp(n: number, lo: number, hi: number): number {
  return Math.min(hi, Math.max(lo, n));
}

function bandOf(raw: unknown, difficulty: number): PhraseBand {
  if (raw === 'easy' || raw === 'moderate' || raw === 'hard') return raw;
  if (difficulty < EASY_BELOW) return 'easy';
  return difficulty < HARD_ABOVE ? 'moderate' : 'hard';
}

/**
 * Reads the phrases off a tab file.
 *
 * An older tab has none, and gets none: a lesson with one phrase covering the
 * whole clip would be a lie dressed as navigation, and the note-by-note
 * controls work without it.
 */
export function readPhrases(raw: unknown, notes: readonly TabNote[]): Phrase[] {
  if (!isObject(raw) || !Array.isArray(raw.phrases)) return [];

  const read: Omit<Phrase, 'first' | 'count'>[] = [];
  for (const item of raw.phrases) {
    if (!isObject(item)) continue;
    const start = num(item.start);
    const end = num(item.end);
    if (start === null || start < 0) continue;

    const difficulty = clamp(num(item.difficulty) ?? 0, 0, 1);
    const cut = CUTS.find((c) => c === item.starts_on) ?? 'start';
    read.push({
      index: num(item.index) ?? read.length,
      start,
      end: end !== null && end > start ? end : start,
      startsOn: cut,
      difficulty,
      band: bandOf(item.band, difficulty),
      // A tempo out of range is a file we do not understand, and playing a
      // phrase at 3.2 times speed is worse than not offering to slow it down.
      practiceTempo: clamp(num(item.practice_tempo) ?? 1, 0.1, 1),
      order: num(item.order) ?? read.length + 1,
      confidence: clamp(num(item.confidence) ?? 1, 0, 1),
      why: Array.isArray(item.why) ? item.why.filter((w): w is string => typeof w === 'string') : [],
    });
  }
  if (read.length === 0) return [];

  read.sort((a, b) => a.start - b.start);
  return withNotes(read, notes);
}

/**
 * Hands each note to a phrase, by onset.
 *
 * A note belongs to the last phrase that had started when it was played. That
 * covers every note whatever the file says, including one sitting in the gap
 * between a phrase ending and the next beginning, which a stretch of silence
 * means should not happen and a rounded onset means sometimes does.
 */
function withNotes(read: Omit<Phrase, 'first' | 'count'>[], notes: readonly TabNote[]): Phrase[] {
  const counts = new Array<number>(read.length).fill(0);
  const firsts = new Array<number>(read.length).fill(-1);

  for (let i = 0; i < notes.length; i += 1) {
    let at = 0;
    // Phrase counts are in the tens, so a scan is cheaper than being clever
    // and it reads as what it is.
    for (let p = read.length - 1; p >= 0; p -= 1) {
      if (notes[i].onset >= read[p].start) {
        at = p;
        break;
      }
    }
    if (firsts[at] < 0) firsts[at] = i;
    counts[at] += 1;
  }

  return read.map((phrase, i) => ({
    ...phrase,
    first: firsts[i] < 0 ? 0 : firsts[i],
    count: counts[i],
  }));
}

/**
 * Which phrase the playhead is in, or -1 before the first one starts.
 *
 * The same rule as the note under the playhead: the last one to have begun.
 */
export function phraseAt(phrases: readonly Phrase[], now: number): number {
  let found = -1;
  for (let i = 0; i < phrases.length; i += 1) {
    if (phrases[i].start <= now) found = i;
    else break;
  }
  return found;
}

/** The phrase holding a given note, or -1. */
export function phraseOf(phrases: readonly Phrase[], note: number): number {
  for (let i = 0; i < phrases.length; i += 1) {
    if (note >= phrases[i].first && note < phrases[i].first + phrases[i].count) return i;
  }
  return -1;
}

/**
 * A loop around one phrase.
 *
 * With the same lead-in a dragged loop gets, because the first note of a phrase
 * is the one a learner is listening for and a clipped attack repeats every time
 * round.
 */
export function phraseLoop(phrase: Phrase, duration: number): Loop {
  return {
    from: Math.max(0, phrase.start - LEAD_IN_SEC),
    to: Math.min(duration, Math.max(phrase.end, phrase.start + LEAD_IN_SEC)),
  };
}

/** The phrase to start on: the easiest, which the pipeline marked order 1. */
export function startHere(phrases: readonly Phrase[]): number {
  if (phrases.length === 0) return -1;
  let best = 0;
  for (let i = 1; i < phrases.length; i += 1) {
    if (phrases[i].order < phrases[best].order) best = i;
  }
  return best;
}

/** "Phrase 3 of 9", and what it is. Read aloud by screen readers. */
export function phraseLabel(phrase: Phrase, total: number): string {
  return `Phrase ${phrase.index + 1} of ${total}, ${phrase.band}`;
}
