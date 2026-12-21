import type { Instrument } from '../library/types';
import type { Source, Stem } from './types';

// What the part picker shows, worked out from the stems (DAR-8). Kept apart
// from the screen so the rules can be tested without rendering.

/**
 * Stems quieter than this on average are near-silent: the separator returns
 * one for every source it looks for, and a missing instrument comes back as a
 * faint wash of bleed from the others. -45 dBFS is roughly 30 dB under a
 * normal part.
 */
export const NEAR_SILENT_DB = -45;

/** Sources the separator looks for that the learner would miss if they weren't there. */
const WORTH_NAMING: Source[] = ['vocals', 'piano'];

const SOURCE_WORD: Record<Source, string> = {
  guitar: 'guitar',
  bass: 'bass',
  piano: 'piano',
  other: 'keys',
  drums: 'drums',
  vocals: 'vocals',
};

export type PickerParts = {
  /** Parts loud enough to learn, loudest teachable first, untaught ones last. */
  audible: Stem[];
  /** Near-silent stems, collapsed under a disclosure. */
  quiet: Stem[];
  /** The loudest part that can be taught on guitar. */
  recommendedId: string | null;
  /** "No vocals or piano found in this clip.", or null. */
  missingNote: string | null;
};

export function isNearSilent(stem: Stem): boolean {
  return stem.rmsDb < NEAR_SILENT_DB;
}

export function arrangeParts(stems: Stem[]): PickerParts {
  const audible = stems
    .filter((s) => !isNearSilent(s))
    .sort((a, b) => Number(b.teachable) - Number(a.teachable) || b.rmsDb - a.rmsDb);
  const quiet = stems.filter(isNearSilent).sort((a, b) => b.rmsDb - a.rmsDb);
  const recommendedId = audible.find((s) => s.teachable)?.id ?? null;

  // Near-silent counts as not found: the learner can still open the quiet ones.
  const found = new Set(audible.map((s) => s.source));
  const missing = WORTH_NAMING.filter((s) => !found.has(s)).map((s) => SOURCE_WORD[s]);
  return { audible, quiet, recommendedId, missingNote: missing.length ? `No ${joinOr(missing)} found in this clip.` : null };
}

/** The part picked before the learner touches anything: their earlier pick, else the recommended one. */
export function defaultPick(parts: PickerParts, picked?: string): string | null {
  const all = [...parts.audible, ...parts.quiet];
  if (picked && all.some((s) => s.id === picked && s.teachable)) return picked;
  return parts.recommendedId;
}

/** The radio to move to from `current` with an arrow key, skipping parts that can't be picked. */
export function nextPick(order: Stem[], current: string | null, step: 1 | -1): string | null {
  const pickable = order.filter((s) => s.teachable);
  if (pickable.length === 0) return null;
  const i = pickable.findIndex((s) => s.id === current);
  if (i === -1) return pickable[step === 1 ? 0 : pickable.length - 1].id;
  return pickable[(i + step + pickable.length) % pickable.length].id;
}

function joinOr(words: string[]): string {
  return words.length <= 1 ? words.join('') : `${words.slice(0, -1).join(', ')} or ${words[words.length - 1]}`;
}

/** "Guitar, bass, keys and drums" */
export function joinAnd(words: string[]): string {
  const s = words.length <= 1 ? words.join('') : `${words.slice(0, -1).join(', ')} and ${words[words.length - 1]}`;
  return s.charAt(0).toUpperCase() + s.slice(1);
}

export function partWord(stem: Pick<Stem, 'source'>): string {
  return SOURCE_WORD[stem.source];
}

/** One line under each part's name. */
export const PART_DESCRIPTION: Record<Source, string> = {
  guitar: 'The guitar you heard in the clip, the way it was played.',
  bass: 'The low line under the song. You’ll learn it on guitar, an octave up.',
  other: 'Chords sitting in the background. Good for learning the harmony.',
  piano: 'The piano part, arranged so you can play it on guitar.',
  vocals: 'The sung melody. You’ll learn it as a single line on guitar.',
  drums: 'Drums can’t be taught on guitar, but you can play along with them later.',
};

/** The dock's title once a part is chosen: "Bass line, on guitar". */
export function dockTitle(stem: Stem): string {
  switch (stem.source) {
    case 'guitar':
      return 'Guitar part';
    case 'bass':
      return 'Bass line, on guitar';
    case 'vocals':
      return 'Vocal melody, on guitar';
    case 'piano':
      return 'Piano part, on guitar';
    default:
      return `${stem.name} part, on guitar`;
  }
}

/** Finger colour for each source: guitar ring, bass middle, keys index, the rest little. */
export const SOURCE_FINGER: Record<Source, 1 | 2 | 3 | 4> = { guitar: 3, bass: 2, other: 1, piano: 1, drums: 4, vocals: 4 };

/** The Library's coarser instrument, for card colours. */
export const SOURCE_INSTRUMENT: Record<Source, Instrument> = {
  guitar: 'guitar',
  bass: 'bass',
  other: 'keys',
  piano: 'keys',
  drums: 'other',
  vocals: 'other',
};
