import type { AuthClient } from '../auth/types';
import type { Lesson, LibraryStore, Waveform } from './types';

// A stand-in for the lessons API, for development and tests.
//
// Lessons live in storage under one key per signed-in email, so each tester
// keeps their own Library across reloads and browser restarts.
//
// A new learner's Library is empty, and the empty state is what they see. It
// used to be filled with the design board's six sample lessons, which was
// useful while the screens were being built against a board and misleading as
// soon as the pipeline became real: a Library of clips nobody uploaded, none of
// which can be opened. The samples are still here, because the screens are
// still worth looking at with something in them, but now only `devSamples` and
// the tests ask for them.

type Storage = Pick<globalThis.Storage, 'getItem' | 'setItem' | 'removeItem'>;

const KEY_PREFIX = 'tutor.mock.library:';

export type MockLibraryOptions = {
  storage: Storage;
  /** Whose lessons to read: the mock auth client's signed-in email. */
  auth: Pick<AuthClient, 'getSession'>;
  now?: () => number;
};

export class MockLibraryStore implements LibraryStore {
  private storage: Storage;
  private auth: Pick<AuthClient, 'getSession'>;
  private now: () => number;

  constructor({ storage, auth, now = Date.now }: MockLibraryOptions) {
    this.storage = storage;
    this.auth = auth;
    this.now = now;
  }

  async list(): Promise<Lesson[]> {
    return this.read();
  }

  async get(id: string): Promise<Lesson | null> {
    return this.read().find((l) => l.id === id) ?? null;
  }

  /**
   * Adds or replaces one lesson for the signed-in learner. The mock pipeline
   * calls this as its jobs move along; a real lessons API reads jobs itself.
   */
  upsert(lesson: Lesson) {
    const key = this.key();
    if (!key) return;
    const lessons = this.read();
    const i = lessons.findIndex((l) => l.id === lesson.id);
    if (i === -1) lessons.push(lesson);
    else lessons[i] = lesson;
    this.storage.setItem(key, JSON.stringify(lessons));
    this.listeners.forEach((l) => l());
  }

  /** Called after every upsert, so an open Library can refresh. */
  onChange(listener: () => void): () => void {
    this.listeners.add(listener);
    return () => this.listeners.delete(listener);
  }

  private listeners = new Set<() => void>();

  /** Dev only: replace the signed-in learner's lessons. */
  devReplace(lessons: Lesson[]) {
    const key = this.key();
    if (key) this.storage.setItem(key, JSON.stringify(lessons));
  }

  /** Dev only: the board's sample lessons, dated from now. Nothing seeds
   * these any more; the dev bar puts them in when somebody asks for them. */
  devSamples(): Lesson[] {
    return sampleLessons(this.now());
  }

  private key(): string | null {
    const email = this.auth.getSession()?.email;
    return email ? KEY_PREFIX + email.toLowerCase() : null;
  }

  private read(): Lesson[] {
    const key = this.key();
    if (!key) return [];
    const raw = this.storage.getItem(key);
    if (raw === null) return [];
    try {
      return JSON.parse(raw) as Lesson[];
    } catch {
      // An entry that will not parse is one nobody can repair from here, and a
      // Library that throws is a page that does not load at all. Empty is the
      // honest reading of "whatever was in here is unreadable", and the next
      // write replaces it.
      return [];
    }
  }
}

/** The board's waveform: 56 bars from a seed, 0.3 to 1 high. */
export function boardWaveform(seed: number, n = 56): Waveform {
  return Array.from({ length: n }, (_, i) => 0.3 + 0.7 * Math.abs(Math.sin(i * seed) * Math.cos(i * seed * 0.27)));
}

const MIN = 60_000;
const DAY = 24 * 60 * MIN;

/** The six lessons on the design board, dated relative to `now`. */
export function sampleLessons(now: number): Lesson[] {
  const at = (msAgo: number) => new Date(now - msAgo).toISOString();
  return [
    {
      id: 'ig-solo',
      status: 'in-progress',
      title: 'ig_solo_screenrec',
      uploadedAt: at(9 * DAY),
      durationSec: 48,
      waveform: boardWaveform(0.55),
      part: { name: 'Lead guitar', instrument: 'guitar' },
      key: 'A minor',
      phraseCount: 8,
      phrasesCleared: 2,
      rings: { learn: 10 / 16, slow: 0, full: 0 },
      practisedAt: at(DAY),
    },
    {
      id: 'sunday-jam',
      status: 'in-progress',
      title: 'sunday_jam_take3.mov',
      uploadedAt: at(6 * DAY),
      durationSec: 95,
      waveform: boardWaveform(0.31),
      part: { name: 'Rhythm guitar', instrument: 'guitar' },
      key: 'G major',
      phraseCount: 6,
      phrasesCleared: 5,
      rings: { learn: 1, slow: 1, full: 0.5 },
      practisedAt: at(3 * DAY),
    },
    {
      id: 'coffee-shop',
      status: 'ready',
      title: 'coffee_shop_cover.mp4',
      uploadedAt: at(40 * MIN),
      durationSec: 134,
      waveform: boardWaveform(0.42),
      parts: [
        { name: 'Guitar', instrument: 'guitar', waveform: boardWaveform(0.55) },
        { name: 'Bass', instrument: 'bass', waveform: boardWaveform(0.21) },
        { name: 'Keys', instrument: 'keys', waveform: boardWaveform(0.09) },
      ],
    },
    {
      id: 'live-hall',
      status: 'processing',
      title: 'live_at_the_hall.webm',
      uploadedAt: at(MIN),
      durationSec: 220,
      waveform: boardWaveform(0.27),
      stage: 'separating',
      percent: 35,
      etaSec: 180,
    },
    {
      id: 'funk-bassline',
      status: 'cleared',
      title: 'funk_bassline.mp3',
      uploadedAt: at(20 * DAY),
      durationSec: 62,
      waveform: boardWaveform(0.21),
      part: { name: 'Bass, on guitar', instrument: 'bass' },
      key: 'E minor',
      phraseCount: 5,
      clearedAt: at(14 * DAY),
    },
    {
      id: 'blues-lick',
      status: 'cleared',
      title: 'blues_lick_slow.m4a',
      uploadedAt: at(25 * DAY),
      durationSec: 41,
      waveform: boardWaveform(0.63),
      part: { name: 'Lead guitar', instrument: 'guitar' },
      key: 'E blues',
      phraseCount: 4,
      clearedAt: at(18 * DAY),
    },
  ];
}
