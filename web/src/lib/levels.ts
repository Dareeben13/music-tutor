import type { Level } from './preferences';

// Level copy shared by first run and the lesson level sheet, so the two never
// drift. `gets` is the one-line summary first run shows under each option.

export type LevelInfo = {
  id: Level;
  name: string;
  who: string;
  gets: string;
  /** Bars lit in the level badge. */
  bars: 1 | 2;
};

export const LEVELS: readonly LevelInfo[] = [
  {
    id: 'beginner',
    name: 'Beginner',
    who: 'I know a few chords. Solos are new to me.',
    gets: 'Every finger named, step by step. Starts slow, in plain words.',
    bars: 1,
  },
  {
    id: 'intermediate',
    name: 'Intermediate',
    who: 'I can play some riffs and scales.',
    gets: 'Starts closer to full speed and uses names like bend or hammer-on.',
    bars: 2,
  },
];

export function levelName(id: Level): string {
  return LEVELS.find((l) => l.id === id)?.name ?? 'Beginner';
}
