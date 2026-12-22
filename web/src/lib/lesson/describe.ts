// What the player says about a note, in words (DAR-13).
//
// Kept away from the components because it is copy, and copy is the part most
// worth being able to read in one place and argue with. The level a learner
// picked at first run decides how much is said: a beginner is told what to do
// with their hand, an intermediate is told the name of the thing.

import type { Level } from '../preferences';
import { STRING_NAMES } from './neck';
import type { Finger, TabNote } from './tab';

export const FINGER_NAMES = ['Open', 'Index', 'Middle', 'Ring', 'Little'] as const;

const SHARP = ['C', 'C♯', 'D', 'D♯', 'E', 'F', 'F♯', 'G', 'G♯', 'A', 'A♯', 'B'];

/** 1st, 2nd, 3rd, 12th. */
export function ordinal(n: number): string {
  const tens = n % 100;
  if (tens >= 11 && tens <= 13) return `${n}th`;
  return n + (['th', 'st', 'nd', 'rd'][n % 10] ?? 'th');
}

export function noteName(pitch: number): string {
  return SHARP[((pitch % 12) + 12) % 12];
}

export function stringName(s: number): string {
  return STRING_NAMES[s - 1] ?? `string ${s}`;
}

/** "high E string, 5th fret", or "B string, open". */
export function placeOf(note: TabNote): string {
  const string = `${stringName(note.string)} string`;
  return note.fret === 0 ? `${string}, open` : `${string}, ${ordinal(note.fret)} fret`;
}

/** "Index finger", or "Open string" where there is no finger to name. */
export function fingerOf(finger: Finger): string {
  return finger === 0 ? 'Open string' : `${FINGER_NAMES[finger]} finger`;
}

/**
 * The one line telling a learner what to do with this note.
 *
 * It leans on the note before it, because almost everything that makes a note
 * awkward is a relationship: the same spot twice is easy and reads as a
 * mistake unless it is named, and a jump to another string is the moment most
 * beginners lose the thread.
 */
export function actionFor(note: TabNote, before: TabNote | null, level: Level): string {
  if (note.bendSemitones) {
    const target = note.fret + Math.round(note.bendSemitones);
    const how = level === 'intermediate' ? 'Bend it' : 'Pick it, then push the string up';
    return `${how} until it sounds like the ${ordinal(target)} fret.`;
  }
  if (note.fret === 0) return 'Let this string ring open. No finger on it.';
  if (before && before.string === note.string && before.fret === note.fret) {
    return 'Same spot again. Pick it once more.';
  }
  if (before && before.string !== note.string) {
    return `Hop over to the ${stringName(note.string)} string and pick it once.`;
  }
  return 'Pick it once.';
}

/** "Note 12 of 311", and what is coming after it. */
export function positionLine(index: number, total: number, next: TabNote | null): string {
  const here = `Note ${index + 1} of ${total}`;
  if (!next) return `${here} · last one`;
  return `${here} · next: ${stringName(next.string)} string, ${next.fret === 0 ? 'open' : ordinal(next.fret)}`;
}

/** What a chord is called when several notes land together. */
export function chordLine(notes: TabNote[]): string {
  const count = notes.length;
  const names = [...new Set(notes.map((n) => noteName(n.pitch)))];
  return `${count} notes together · ${names.join(' ')}`;
}

/** The label a screen reader hears for a dot on the neck. */
export function dotLabel(note: TabNote): string {
  const finger = note.finger === 0 ? 'played open' : `${FINGER_NAMES[note.finger]} finger`;
  return `${placeOf(note)}, ${finger}. ${noteName(note.pitch)}. Play it.`;
}

/** mm:ss, for the loop bar and the clock. */
export function clock(seconds: number): string {
  const whole = Math.max(0, Math.floor(seconds));
  return `${Math.floor(whole / 60)}:${String(whole % 60).padStart(2, '0')}`;
}

/**
 * Why a note is in the tab but not on the neck, in words a learner can act on.
 *
 * They are going to hear these notes in the recording and look for them, so
 * the player owns up to them rather than letting someone wonder whether they
 * have gone deaf.
 */
export function droppedReason(reason: string, count: number): string {
  const notes = count === 1 ? 'note' : 'notes';
  switch (reason) {
    case 'octave_double':
      return `${count} ${notes} the transcriber heard twice, an octave apart. Only one of each is real.`;
    case 'out_of_range':
      return `${count} ${notes} below or above what a guitar in standard tuning can reach.`;
    case 'unreachable':
      return `${count} ${notes} with no string left free at that moment.`;
    case 'bend':
      return `${count} ${notes} folded into the note before, as a bend.`;
    default:
      return `${count} ${notes} left out.`;
  }
}
