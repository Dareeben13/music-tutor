// The Library screen talks only to this interface. The mock in ./mock.ts backs
// it today; a real API can replace it in createLibraryStore() without
// touching the screen.

/** Which colour a part's waveform takes: guitar ring, bass middle, keys index. */
export type Instrument = 'guitar' | 'bass' | 'keys' | 'other';

/** Loudness envelope for the card's waveform: 56 values from 0 to 1. */
export type Waveform = number[];

/** Pipeline stages, in order (DAR-12). */
export type Stage = 'audio' | 'separating' | 'notes' | 'lesson';

/** How far the current phrase's three rings have closed, each 0 to 1. */
export type Rings = { learn: number; slow: number; full: number };

type Base = {
  id: string;
  /** The uploaded file's name. */
  title: string;
  /** ISO time the clip was uploaded. */
  uploadedAt: string;
  durationSec: number;
  waveform: Waveform;
};

type Learning = {
  part: { name: string; instrument: Instrument };
  /** Plain-words key, such as "A minor" or "E blues". */
  key: string;
  phraseCount: number;
};

/** Still going through the pipeline. */
export type ProcessingLesson = Base & {
  status: 'processing';
  stage: Stage;
  /** 0 to 100, for the whole job. */
  percent: number;
  /** Seconds left, as the pipeline estimates it. */
  etaSec: number;
  /** A stage stopped and is waiting for the learner to try again. */
  failed?: boolean;
};

/** Split, and waiting for the learner to pick a part. */
export type ReadyLesson = Base & {
  status: 'ready';
  parts: { name: string; instrument: Instrument; waveform: Waveform }[];
};

/** Being learnt, phrase by phrase. */
export type InProgressLesson = Base &
  Learning & {
    status: 'in-progress';
    phrasesCleared: number;
    /** Rings of the phrase the learner is on. */
    rings: Rings;
    practisedAt: string;
  };

/** Every phrase cleared. */
export type ClearedLesson = Base &
  Learning & {
    status: 'cleared';
    clearedAt: string;
  };

export type Lesson = ProcessingLesson | ReadyLesson | InProgressLesson | ClearedLesson;
export type LessonStatus = Lesson['status'];

export interface LibraryStore {
  /** The signed-in learner's lessons, in no particular order. */
  list(): Promise<Lesson[]>;
  get(id: string): Promise<Lesson | null>;
  /** Optional: calls back when lessons change, so an open Library refreshes. */
  onChange?(listener: () => void): () => void;
}
