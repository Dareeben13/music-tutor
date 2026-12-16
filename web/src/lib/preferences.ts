// Learner preferences set at first run. The fretboard reads leftHanded to
// mirror the neck, and lessons read level to pick their copy and tempo.

export type Level = 'beginner' | 'intermediate';

export type Preferences = {
  level: Level;
  leftHanded: boolean;
};

export const PREFERENCES_KEY = 'tutor.preferences';

export const DEFAULT_PREFERENCES: Preferences = { level: 'beginner', leftHanded: false };

type Storage = Pick<globalThis.Storage, 'getItem' | 'setItem'>;

function browserStorage(): Storage | null {
  try {
    return typeof window === 'undefined' ? null : window.localStorage;
  } catch {
    return null; // storage blocked: fall back to defaults
  }
}

export function readPreferences(storage: Storage | null = browserStorage()): Preferences {
  const raw = storage?.getItem(PREFERENCES_KEY);
  if (!raw) return { ...DEFAULT_PREFERENCES };
  try {
    const p = JSON.parse(raw) as Partial<Preferences>;
    return {
      level: p.level === 'intermediate' ? 'intermediate' : 'beginner',
      leftHanded: p.leftHanded === true,
    };
  } catch {
    return { ...DEFAULT_PREFERENCES };
  }
}

export function writePreferences(
  prefs: Preferences,
  storage: Storage | null = browserStorage(),
): void {
  storage?.setItem(PREFERENCES_KEY, JSON.stringify(prefs));
}
