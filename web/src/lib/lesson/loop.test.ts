import { describe, expect, test } from '@rstest/core';
import { LEAD_IN_SEC, MIN_LOOP_SEC, inLoop, loopAround, loopFromDrag, notesInLoop, snapLoop, wrap } from './loop';
import type { TabNote } from './tab';

const at = (onset: number, durationSec = 0.2): TabNote => ({
  pitch: 64,
  onset,
  durationSec,
  confidence: 0.9,
  string: 1,
  fret: 5,
  finger: 1,
});

const run = (count: number, step = 0.25) => Array.from({ length: count }, (_, i) => at(i * step));

describe('drawing a loop', () => {
  test('a drag makes a loop', () => {
    expect(loopFromDrag(2, 6, 60)).toEqual({ from: 2, to: 6 });
  });

  test('a drag backwards makes the same loop', () => {
    expect(loopFromDrag(6, 2, 60)).toEqual({ from: 2, to: 6 });
  });

  test('a drag off the ends is pulled back inside the clip', () => {
    expect(loopFromDrag(-5, 99, 60)).toEqual({ from: 0, to: 60 });
  });

  test('a click is not a loop', () => {
    // Otherwise a stray tap traps playback in a tenth of a second and the
    // learner has no idea what they did.
    expect(loopFromDrag(2, 2.01, 60)).toBeNull();
    expect(loopFromDrag(2, 2 + MIN_LOOP_SEC / 2, 60)).toBeNull();
  });
});

describe('snapping a loop to the music', () => {
  const notes = run(8);

  test('the start lands just before a note, so its attack survives the repeat', () => {
    const snapped = snapLoop({ from: 0.53, to: 1.6 }, notes, 60);

    expect(snapped.from).toBeCloseTo(0.5 - LEAD_IN_SEC, 6);
  });

  test('the end waits for the last note inside it to stop ringing', () => {
    const long = [at(0), at(1, 1.5)];
    const snapped = snapLoop({ from: 0, to: 1.2 }, long, 60);

    expect(snapped.to).toBeCloseTo(2.5, 6);
  });

  test('an edge nowhere near a note is left where it was put', () => {
    const sparse = [at(0), at(20)];
    const snapped = snapLoop({ from: 9, to: 12 }, sparse, 60);

    expect(snapped.from).toBe(9);
  });

  test('snapping never runs past the end of the clip', () => {
    const snapped = snapLoop({ from: 0, to: 9 }, [at(0), at(8, 30)], 10);

    expect(snapped.to).toBeLessThanOrEqual(10);
  });

  test('snapping never collapses a loop to nothing', () => {
    const snapped = snapLoop({ from: 1, to: 1.5 }, run(40, 0.02), 60);

    expect(snapped.to - snapped.from).toBeGreaterThanOrEqual(MIN_LOOP_SEC);
  });
});

describe('looping while it plays', () => {
  const loop = { from: 2, to: 6 };

  test('inside the loop, playback carries on', () => {
    expect(wrap(3, loop)).toBeNull();
    expect(wrap(2, loop)).toBeNull();
  });

  test('at the end, it goes back to the start', () => {
    expect(wrap(6, loop)).toBe(2);
    expect(wrap(6.5, loop)).toBe(2);
  });

  test('a playhead left behind the loop jumps forward into it', () => {
    // What happens when a loop is drawn further along the clip than playback
    // has reached. Waiting for it to arrive is not what anyone meant.
    expect(wrap(0.5, loop)).toBe(2);
  });

  test('with no loop, nothing is ever seeked', () => {
    expect(wrap(99, null)).toBeNull();
  });
});

describe('which notes the loop holds', () => {
  const notes = run(8);
  const loop = { from: 0.5, to: 1.3 };

  test('a note inside it is inside it', () => {
    expect(inLoop(at(0.75), loop)).toBe(true);
  });

  test('a note starting exactly at the end is the next loop’s, not this one’s', () => {
    expect(inLoop(at(1.3), loop)).toBe(false);
    expect(inLoop(at(0.5), loop)).toBe(true);
  });

  test('with no loop every note counts', () => {
    expect(notesInLoop(notes, null)).toHaveLength(8);
  });

  test('the count is what the screen says is in the loop', () => {
    expect(notesInLoop(notes, loop).map((n) => n.onset)).toEqual([0.5, 0.75, 1, 1.25]);
  });
});

describe('looping from a note', () => {
  const notes = run(20);

  test('it starts just before the note that was tapped', () => {
    expect(loopAround(notes, 4, 60)!.from).toBeCloseTo(1 - LEAD_IN_SEC, 6);
  });

  test('it covers a handful of notes, because there are no bars to use', () => {
    const loop = loopAround(notes, 0, 60, 6)!;

    expect(notesInLoop(notes, loop)).toHaveLength(6);
  });

  test('near the end it stops at the last note rather than running off', () => {
    const loop = loopAround(notes, 18, 60, 6)!;

    expect(loop.to).toBeLessThanOrEqual(60);
    expect(notesInLoop(notes, loop)).toHaveLength(2);
  });

  test('it is never shorter than a loop is allowed to be', () => {
    const two = [at(0), at(0.05)];

    expect(loopAround(two, 0, 60)!.to - loopAround(two, 0, 60)!.from).toBeGreaterThanOrEqual(MIN_LOOP_SEC);
  });

  test('a note that is not there is not a loop', () => {
    expect(loopAround(notes, -1, 60)).toBeNull();
    expect(loopAround(notes, 99, 60)).toBeNull();
  });
});
