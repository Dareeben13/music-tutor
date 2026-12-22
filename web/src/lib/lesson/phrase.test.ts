import { expect, test } from '@rstest/core';
import {
  phraseAt,
  phraseLabel,
  phraseLoop,
  phraseOf,
  readPhrases,
  startHere,
  type Phrase,
} from './phrase';
import { LEAD_IN_SEC } from './loop';
import { parseTab, type TabNote } from './tab';

// Reading the phrases off a tab file (DAR-15).
//
// The split itself is tested in pipeline/tests/test_phrasing.py, where it
// happens. What is tested here is the part that can disagree with it: whether
// a phrase ends up holding the notes it should once the parser has had its say.

function note(onset: number, pitch = 60, fret = 5): Record<string, unknown> {
  return { pitch, onset, duration: 0.2, confidence: 0.9, string: 2, fret, finger: 1 };
}

function phrase(index: number, start: number, end: number, extra: Record<string, unknown> = {}) {
  return {
    index,
    first: 0,
    count: 0,
    start,
    end,
    starts_on: index === 0 ? 'start' : 'rest',
    difficulty: 0.2,
    band: 'easy',
    practice_tempo: 0.9,
    order: index + 1,
    confidence: 0.9,
    why: ['Steady, and inside one hand position.'],
    ...extra,
  };
}

function notes(onsets: number[]): TabNote[] {
  return parseTab({ tuning: [64, 59, 55, 50, 45, 40], notes: onsets.map((o) => note(o)) }).notes;
}

test('a tab with no phrases gets none, rather than one covering everything', () => {
  const tab = parseTab({ tuning: [64, 59, 55, 50, 45, 40], notes: [note(0), note(0.5)] });

  expect(tab.phrases).toEqual([]);
});

test('each phrase holds the notes played while it was the current one', () => {
  const played = notes([0, 0.25, 0.5, 2.0, 2.25, 2.5, 2.75]);
  const found = readPhrases({ phrases: [phrase(0, 0, 0.7), phrase(1, 2.0, 2.95)] }, played);

  expect(found.map((p) => [p.first, p.count])).toEqual([
    [0, 3],
    [3, 4],
  ]);
});

test('a note the parser threw out does not slide the phrases off their notes', () => {
  // The file says the second phrase starts at note 3. The parser drops the
  // unreadable one, so note 3 is now something else entirely, which is why the
  // indices in the file are not trusted.
  const raw = {
    tuning: [64, 59, 55, 50, 45, 40],
    notes: [note(0), { ...note(0.25), string: 9 }, note(0.5), note(2.0), note(2.25)],
    phrases: [phrase(0, 0, 0.7, { first: 0, count: 3 }), phrase(1, 2.0, 2.45, { first: 3, count: 2 })],
  };
  const tab = parseTab(raw);

  expect(tab.notes).toHaveLength(4);
  expect(tab.phrases.map((p) => [p.first, p.count])).toEqual([
    [0, 2],
    [2, 2],
  ]);
});

test('a note in the silence between two phrases joins the one before it', () => {
  const played = notes([0, 0.25, 1.4, 2.0, 2.25]);
  const found = readPhrases({ phrases: [phrase(0, 0, 0.45), phrase(1, 2.0, 2.45)] }, played);

  expect(found[0].count).toBe(3);
  expect(found[1].count).toBe(2);
});

test('phrases out of order in the file come back in playing order', () => {
  const played = notes([0, 0.25, 2.0, 2.25]);
  const found = readPhrases({ phrases: [phrase(1, 2.0, 2.45), phrase(0, 0, 0.45)] }, played);

  expect(found.map((p) => p.start)).toEqual([0, 2.0]);
  expect(found.map((p) => p.index)).toEqual([0, 1]);
});

test('a phrase with nothing readable in it is dropped, not guessed at', () => {
  const found = readPhrases({ phrases: [phrase(0, 0, 1), { start: 'nowhere' }] }, notes([0, 0.5]));

  expect(found).toHaveLength(1);
});

test('a band nobody recognises falls back to what the difficulty says', () => {
  const played = notes([0, 0.5]);
  const found = readPhrases(
    { phrases: [phrase(0, 0, 1, { band: 'brutal', difficulty: 0.8 })] },
    played,
  );

  expect(found[0].band).toBe('hard');
});

test('a practice tempo outside what playback could do is clamped', () => {
  // Playing a phrase at three times speed because a file said so is worse than
  // not offering to slow it down at all.
  const found = readPhrases(
    { phrases: [phrase(0, 0, 1, { practice_tempo: 3.2 })] },
    notes([0, 0.5]),
  );

  expect(found[0].practiceTempo).toBe(1);
});

test('the phrase under the playhead is the last one to have started', () => {
  const played = notes([0, 2.0]);
  const found = readPhrases({ phrases: [phrase(0, 0, 0.2), phrase(1, 2.0, 2.2)] }, played);

  expect(phraseAt(found, 0)).toBe(0);
  expect(phraseAt(found, 1.5)).toBe(0);
  expect(phraseAt(found, 2.0)).toBe(1);
  expect(phraseAt(found, 9)).toBe(1);
});

test('nothing is the current phrase before the first one begins', () => {
  const found = readPhrases({ phrases: [phrase(0, 1.0, 2.0)] }, notes([1.0, 1.5]));

  expect(phraseAt(found, 0.4)).toBe(-1);
});

test('a note can be traced back to its phrase', () => {
  const played = notes([0, 0.25, 2.0, 2.25]);
  const found = readPhrases({ phrases: [phrase(0, 0, 0.45), phrase(1, 2.0, 2.45)] }, played);

  expect(phraseOf(found, 0)).toBe(0);
  expect(phraseOf(found, 1)).toBe(0);
  expect(phraseOf(found, 3)).toBe(1);
  expect(phraseOf(found, 99)).toBe(-1);
});

test('looping a phrase starts a hair before it, so the first pluck is whole', () => {
  const found = readPhrases({ phrases: [phrase(0, 2.0, 4.0)] }, notes([2.0, 2.5]));
  const loop = phraseLoop(found[0], 10);

  expect(loop.from).toBeCloseTo(2.0 - LEAD_IN_SEC, 5);
  expect(loop.to).toBe(4.0);
});

test('a loop cannot run past the end of the audio', () => {
  const found = readPhrases({ phrases: [phrase(0, 2.0, 40)] }, notes([2.0, 2.5]));

  expect(phraseLoop(found[0], 12).to).toBe(12);
});

test('the phrase to start on is the one the pipeline put first in practice order', () => {
  const played = notes([0, 0.25, 2.0, 2.25, 4.0, 4.25]);
  const found = readPhrases(
    {
      phrases: [
        phrase(0, 0, 0.45, { order: 3, difficulty: 0.7, band: 'hard' }),
        phrase(1, 2.0, 2.45, { order: 1 }),
        phrase(2, 4.0, 4.45, { order: 2 }),
      ],
    },
    played,
  );

  expect(startHere(found)).toBe(1);
  expect(startHere([])).toBe(-1);
});

test('the label says which phrase it is and how hard, for anyone listening', () => {
  const found = readPhrases({ phrases: [phrase(0, 0, 1, { band: 'hard' })] }, notes([0, 0.5]));

  expect(phraseLabel(found[0] as Phrase, 9)).toBe('Phrase 1 of 9, hard');
});
