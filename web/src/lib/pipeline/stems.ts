import { SOURCES, type Source, type Stem } from './types';

// What a separated part is called, which order the parts appear in, and which
// of them can be taught. Shared by both clients on purpose: the mock and the
// real pipeline have to agree about this or the picker changes its labels when
// PUBLIC_API_BASE_URL is set, which is the one moment nobody is looking.
//
// The real pipeline sends what the separator found, keyed by the model's own
// source names (musictutor/separation.py). Everything below turns that into the
// Stem the picker screen reads.

export const STEM_NAME: Record<Source, string> = {
  guitar: 'Guitar',
  bass: 'Bass',
  other: 'Keys and pads',
  piano: 'Piano',
  drums: 'Drums',
  vocals: 'Vocals',
};

/** Guitar first, drums last. Loudness does not reorder this; the picker marks the loudest separately. */
export const STEM_ORDER: Source[] = ['guitar', 'bass', 'other', 'piano', 'vocals', 'drums'];

/**
 * Whether a part can be learned on a guitar.
 *
 * Drums are the only honest no. Bass and keys transpose onto a fretboard badly
 * but playably, and refusing them would be us deciding what somebody is allowed
 * to practise.
 */
export function teachable(source: Source): boolean {
  return source !== 'drums';
}

/** One part as the `stem_paths` column stores it. */
export type StemRow = {
  path: string;
  rms_db: number;
  waveform: number[];
};

function isSource(name: string): name is Source {
  return (SOURCES as readonly string[]).includes(name);
}

/**
 * The parts of one job, in picker order.
 *
 * Sources the app does not know are skipped rather than shown. A model swapped
 * in later could name a stem something this build has never heard of, and a
 * part with no label and no idea whether it is teachable is worse than one
 * fewer option.
 */
export function stemsFromRow(stemPaths: Record<string, StemRow> | null | undefined): Stem[] {
  if (!stemPaths) return [];
  return STEM_ORDER.filter((source) => stemPaths[source]).map((source) => ({
    id: source,
    source,
    name: STEM_NAME[source],
    waveform: stemPaths[source].waveform ?? [],
    rmsDb: stemPaths[source].rms_db ?? -120,
    teachable: teachable(source),
  }));
}

/** Where one of a job's stems is stored, or null if that part was not found. */
export function stemPathOf(
  stemPaths: Record<string, StemRow> | null | undefined,
  stemId: string,
): string | null {
  if (!stemPaths || !isSource(stemId)) return null;
  return stemPaths[stemId]?.path ?? null;
}
