import { afterEach, beforeEach, describe, expect, test } from '@rstest/core';
import { act, fireEvent, render, screen } from '@testing-library/react';
import { renderApp } from '../../test/renderApp';
import { signedIn } from '../../test/signedIn';
import { NoteCard } from './NoteCard';

// The lesson player end to end (DAR-13), against the mock pipeline's generated
// riff. Playback itself is stubbed out: happy-dom has no audio, and what these
// check is that the screen reads the tab, follows a clock and loops a stretch.

let restore: (() => void) | null = null;
let currentTime = 0;

beforeEach(() => {
  currentTime = 0;
  const play = HTMLMediaElement.prototype.play;
  const pause = HTMLMediaElement.prototype.pause;
  const time = Object.getOwnPropertyDescriptor(HTMLMediaElement.prototype, 'currentTime');
  const duration = Object.getOwnPropertyDescriptor(HTMLMediaElement.prototype, 'duration');
  const url = URL.createObjectURL;

  HTMLMediaElement.prototype.play = function () {
    return Promise.resolve();
  };
  HTMLMediaElement.prototype.pause = function () {};
  Object.defineProperty(HTMLMediaElement.prototype, 'currentTime', {
    configurable: true,
    get: () => currentTime,
    set: (v: number) => {
      currentTime = v;
    },
  });
  Object.defineProperty(HTMLMediaElement.prototype, 'duration', { configurable: true, get: () => 12 });
  URL.createObjectURL = () => 'blob:stem';

  restore = () => {
    HTMLMediaElement.prototype.play = play;
    HTMLMediaElement.prototype.pause = pause;
    if (time) Object.defineProperty(HTMLMediaElement.prototype, 'currentTime', time);
    if (duration) Object.defineProperty(HTMLMediaElement.prototype, 'duration', duration);
    URL.createObjectURL = url;
  };
});
afterEach(() => restore?.());

async function openLesson() {
  const client = signedIn();
  const first = renderApp('/library', client);
  first.pipeline.devCreate({ stage: 'done' }, { id: 'clip' });
  first.unmount();
  const r = renderApp('/lessons/clip', client);
  await screen.findByRole('button', { name: 'Play along' });
  return r;
}

const dots = () => screen.getAllByRole('button', { name: /fret, .* finger\./ });
const card = () => screen.getByRole('heading', { level: 2 }).textContent ?? '';
const chips = () => screen.getAllByRole('button', { name: /^Phrase \d+ of \d+, / });

describe('Lesson player', () => {
  test('a finished clip opens on its fretboard, with the part and the note count', async () => {
    await openLesson();

    expect(screen.getByRole('heading', { name: 'ig_solo_screenrec.mp4' })).toBeTruthy();
    expect(screen.getByText(/^Guitar · \d+ notes$/)).toBeTruthy();
    expect(screen.getByLabelText('Fretboard')).toBeTruthy();
    expect(dots().length).toBeGreaterThan(0);
  });

  test('the note under the playhead is the first one, since this clip opens on it', async () => {
    await openLesson();

    expect(screen.getByText(/^Note 1 of /)).toBeTruthy();
  });

  test('a clip that opens with silence says so rather than showing a note nobody played', () => {
    // Count-ins, breaths and a bar of drums before the guitar comes in. The
    // mock's riff starts on the downbeat, so this one is checked on its own.
    render(<NoteCard note={null} chord={[]} before={null} next={null} index={-1} total={37} level="beginner" />);

    expect(screen.getByText('Before the first note')).toBeTruthy();
    expect(screen.getByText('37 notes in this part. Nothing has been played yet.')).toBeTruthy();
  });

  test('Next note moves on by one and says which finger plays it', async () => {
    await openLesson();
    fireEvent.click(screen.getByRole('button', { name: 'Next note' }));

    expect(card()).toMatch(/(Index|Middle|Ring|Little) finger · .+ string, \d+(st|nd|rd|th) fret/);
    // This clip opens on its first note, so one step forward is the second.
    // Landing back on the first would mean the playhead stopped short of the
    // note it was aimed at, and the button would look broken.
    expect(screen.getByText(/^Note 2 of /)).toBeTruthy();
  });

  test('stepping forward and back lands on the note it started from', async () => {
    await openLesson();
    const next = screen.getByRole('button', { name: 'Next note' });
    fireEvent.click(next);
    fireEvent.click(next);
    const second = card();
    fireEvent.click(next);
    fireEvent.click(screen.getByRole('button', { name: 'Previous note' }));

    expect(card()).toBe(second);
  });

  test('the first note has nothing before it, so Previous note does not move', async () => {
    await openLesson();
    // This clip opens on its first note, so the screen is already there.
    const first = card();
    expect(screen.getByText(/^Note 1 of /)).toBeTruthy();
    fireEvent.click(screen.getByRole('button', { name: 'Previous note' }));

    expect(card()).toBe(first);
    expect(screen.getByText(/^Note 1 of /)).toBeTruthy();
  });

  test('tapping a dot moves the lesson to that place on the neck', async () => {
    await openLesson();
    const dot = dots()[1];
    const where = dot.getAttribute('aria-label')!.split('.')[0];
    fireEvent.click(dot);

    expect(card()).toContain(where.split(',')[0]);
  });

  test('the hand position is named above the neck', async () => {
    await openLesson();
    fireEvent.click(screen.getByRole('button', { name: 'Next note' }));

    expect(screen.getByText(/^Hand position · fret/)).toBeTruthy();
  });

  test('play and pause swap over', async () => {
    await openLesson();
    const play = screen.getByRole('button', { name: 'Play along' });
    await act(async () => {
      fireEvent.click(play);
    });

    expect(screen.getByRole('button', { name: 'Pause' })).toBeTruthy();
    fireEvent.click(screen.getByRole('button', { name: 'Pause' }));
    expect(screen.getByRole('button', { name: 'Play along' })).toBeTruthy();
  });

  test('space plays, and the arrow keys step through the notes', async () => {
    await openLesson();
    await act(async () => {
      fireEvent.keyDown(window, { key: ' ' });
    });
    expect(screen.getByRole('button', { name: 'Pause' })).toBeTruthy();

    fireEvent.keyDown(window, { key: 'ArrowRight' });
    // Stepping pauses, because stepping and playing are two different things
    // to be doing with the same timeline.
    expect(screen.getByRole('button', { name: 'Play along' })).toBeTruthy();
    expect(card()).toMatch(/finger · /);
  });

  test('notes left off the neck are owned up to, with a reason', async () => {
    await openLesson();

    expect(screen.getByText(/notes from the recording are not on the neck/)).toBeTruthy();
    expect(screen.getByText(/an octave apart/)).toBeTruthy();
  });

  test('a lesson that is still being built goes back to the processing screen', async () => {
    const client = signedIn();
    const first = renderApp('/library', client);
    first.pipeline.devCreate({ stage: 'transcribe', percent: 40 }, { id: 'half' });
    first.unmount();
    renderApp('/lessons/half', client);

    await screen.findByText(/Writing out the notes/);
    expect(window.location.pathname).toBe('/lessons/half/processing');
  });

  test('a link to a lesson that is not there says so', async () => {
    renderApp('/lessons/nothing-here', signedIn());

    await screen.findByRole('heading', { name: 'No lesson with that link' });
  });
});

describe('Looping a stretch', () => {
  /** Drags across the loop bar from one fraction of its width to another. */
  function dragLoop(from: number, to: number) {
    const track = screen.getByRole('slider');
    // happy-dom gives every element a zero-sized box, so the one measurement
    // the drag depends on has to be supplied.
    track.getBoundingClientRect = () => ({ left: 0, width: 400, top: 0, height: 44, right: 400, bottom: 44, x: 0, y: 0, toJSON: () => ({}) });
    fireEvent.pointerDown(track, { clientX: from * 400, pointerId: 1 });
    fireEvent.pointerMove(track, { clientX: to * 400, pointerId: 1 });
    fireEvent.pointerUp(track, { clientX: to * 400, pointerId: 1 });
  }

  test('there is no loop until one is drawn', async () => {
    await openLesson();

    expect(screen.getByText('Drag across the bar to loop a stretch')).toBeTruthy();
  });

  test('dragging across the bar loops that stretch and says what is in it', async () => {
    await openLesson();
    dragLoop(0.2, 0.5);

    expect(screen.getByText(/^Looping 0:0\d to 0:0\d · \d+ notes$/)).toBeTruthy();
  });

  test('the loop can be cleared again', async () => {
    await openLesson();
    dragLoop(0.2, 0.5);
    fireEvent.click(screen.getByRole('button', { name: 'Clear the loop' }));

    expect(screen.getByText('Drag across the bar to loop a stretch')).toBeTruthy();
  });

  test('a tap on the bar seeks instead of making a loop', async () => {
    // A stray click that silently trapped playback in a tenth of a second
    // would be impossible to work out from the screen.
    await openLesson();
    const track = screen.getByRole('slider');
    track.getBoundingClientRect = () => ({ left: 0, width: 400, top: 0, height: 44, right: 400, bottom: 44, x: 0, y: 0, toJSON: () => ({}) });
    fireEvent.pointerDown(track, { clientX: 100, pointerId: 1 });
    fireEvent.pointerUp(track, { clientX: 100, pointerId: 1 });

    expect(screen.getByText('Drag across the bar to loop a stretch')).toBeTruthy();
    expect(screen.getByRole('slider').getAttribute('aria-valuenow')).toBe('3');
  });

  test('Loop from here makes one without a mouse', async () => {
    await openLesson();
    fireEvent.click(screen.getByRole('button', { name: 'Next note' }));
    fireEvent.click(screen.getByRole('button', { name: 'Loop from here' }));

    expect(screen.getByText(/^Looping /)).toBeTruthy();
    expect(screen.getByRole('button', { name: 'Clear the loop' })).toBeTruthy();
  });

  test('the bar is a slider, so it can be scrubbed from the keyboard', async () => {
    await openLesson();
    const track = screen.getByRole('slider');
    fireEvent.keyDown(track, { key: 'ArrowRight' });

    expect(track.getAttribute('aria-valuenow')).toBe('1');
    // The length falls back to the tab's own end until the audio element says
    // how long it is, so the bar can be drawn before a byte has downloaded.
    expect(track.getAttribute('aria-valuetext')).toMatch(/^0:01 of 0:1\d$/);
  });

  test('the clip arrives split into phrases to work through (DAR-15)', async () => {
    await openLesson();

    expect(screen.getByRole('heading', { level: 3, name: /\d+ phrases/ })).toBeTruthy();
    expect(chips().length).toBeGreaterThan(1);
    // Exactly one of them says where to begin, or the advice is no advice.
    expect(screen.getAllByText('Start here')).toHaveLength(1);
  });

  test('picking a phrase loops it and moves the playhead into it', async () => {
    await openLesson();
    const all = chips();
    const later = all[all.length - 1];
    fireEvent.click(later);

    expect(screen.getByText(/^Looping /)).toBeTruthy();
    // The playhead has to land in the phrase that was picked. Looping without
    // moving leaves the learner watching a phrase they are not in.
    expect(later.getAttribute('aria-current')).toBe('true');
  });

  test('the phrase being played says what is hard about it and how slowly to take it', async () => {
    await openLesson();
    fireEvent.click(chips()[0]);

    const note = screen.getByRole('status');
    expect(note.textContent).toMatch(/notes over [\d.]+ seconds/);
    expect(note.textContent).toMatch(/(Practise it at about \d+% speed|Up to speed once you know it)/);
  });
});
