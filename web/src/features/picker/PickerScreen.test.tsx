import { afterEach, beforeEach, describe, expect, test } from '@rstest/core';
import { act, fireEvent, screen } from '@testing-library/react';
import { BAND_MIX, FOUR_PARTS_MIX } from '../../lib/pipeline/mock';
import { renderApp } from '../../test/renderApp';
import { signedIn } from '../../test/signedIn';

const radio = (name: RegExp) => screen.getByRole('radio', { name });
let restore: (() => void) | null = null;

beforeEach(() => {
  const play = HTMLMediaElement.prototype.play;
  const pause = HTMLMediaElement.prototype.pause;
  const url = URL.createObjectURL;
  HTMLMediaElement.prototype.play = function () {
    return Promise.resolve();
  };
  HTMLMediaElement.prototype.pause = function () {};
  URL.createObjectURL = () => 'blob:stem';
  restore = () => {
    HTMLMediaElement.prototype.play = play;
    HTMLMediaElement.prototype.pause = pause;
    URL.createObjectURL = url;
  };
});
afterEach(() => restore?.());

async function open(mix = FOUR_PARTS_MIX) {
  const client = signedIn();
  const first = renderApp('/library', client);
  first.pipeline.devCreate({ stage: 'pick' }, { id: 'clip', mix });
  first.unmount();
  const r = renderApp('/lessons/clip/parts', client);
  await screen.findByRole('heading', { name: 'Which part do you want to learn?' });
  return r;
}

describe('Part picker', () => {
  test('lists each part with a description, Listen, and the loudest one picked', async () => {
    await open();
    expect(screen.getByText('ig_solo_screenrec · split into 4 parts')).toBeTruthy();
    const radios = screen.getAllByRole('radio');
    expect(radios.map((r) => r.getAttribute('aria-label')!.split(/[.,]/)[0])).toEqual(['Guitar', 'Bass', 'Keys and pads', 'Drums']);
    expect(radio(/^Guitar, loudest part/).getAttribute('aria-checked')).toBe('true');
    expect(radio(/^Drums, can’t be learned on guitar/).getAttribute('aria-disabled')).toBe('true');
    expect(screen.getAllByRole('button', { name: /^Listen to/ })).toHaveLength(4);
    expect(screen.getByText('No vocals or piano found in this clip.')).toBeTruthy();
    expect(screen.queryByRole('button', { name: /near-silent/ })).toBeNull();
    expect(screen.getByText('Guitar part')).toBeTruthy();
  });

  test('arrow keys move the pick and skip drums; only the pick is a Tab stop', async () => {
    await open();
    const guitar = radio(/^Guitar/);
    expect(guitar.tabIndex).toBe(0);
    expect(radio(/^Bass/).tabIndex).toBe(-1);
    guitar.focus();
    fireEvent.keyDown(guitar, { key: 'ArrowDown' });
    expect(radio(/^Bass/).getAttribute('aria-checked')).toBe('true');
    expect(document.activeElement).toBe(radio(/^Bass/));
    expect(screen.getByText('Bass line, on guitar')).toBeTruthy();
    fireEvent.keyDown(radio(/^Bass/), { key: 'ArrowDown' });
    fireEvent.keyDown(radio(/^Keys/), { key: 'ArrowDown' });
    expect(radio(/^Guitar/).getAttribute('aria-checked')).toBe('true');
    fireEvent.click(radio(/^Drums/));
    expect(radio(/^Guitar/).getAttribute('aria-checked')).toBe('true');
  });

  test('Listen plays one part at a time and Pause stops it', async () => {
    await open();
    const listenBass = screen.getByRole('button', { name: 'Listen to Bass' });
    await act(async () => fireEvent.click(listenBass));
    expect(listenBass.getAttribute('aria-pressed')).toBe('true');
    expect(listenBass.textContent).toBe('Pause');
    const listenGuitar = screen.getByRole('button', { name: 'Listen to Guitar' });
    await act(async () => fireEvent.click(listenGuitar));
    expect(listenGuitar.getAttribute('aria-pressed')).toBe('true');
    expect(listenBass.getAttribute('aria-pressed')).toBe('false');
    await act(async () => fireEvent.click(listenGuitar));
    expect(listenGuitar.getAttribute('aria-pressed')).toBe('false');
  });

  test('a near-silent part is collapsed until asked for', async () => {
    await open(BAND_MIX);
    expect(screen.queryByRole('radio', { name: /^Vocals/ })).toBeNull();
    const more = screen.getByRole('button', { name: 'Show 1 near-silent part' });
    expect(more.getAttribute('aria-expanded')).toBe('false');
    fireEvent.click(more);
    expect(radio(/^Vocals\. Almost silent in this clip/)).toBeTruthy();
    expect(screen.getByRole('button', { name: 'Hide the near-silent part' }).getAttribute('aria-expanded')).toBe('true');
  });

  test('Start learning sends the pick on to transcription and opens Processing', async () => {
    const { pipeline } = await open();
    fireEvent.click(radio(/^Bass/));
    await act(async () => fireEvent.click(screen.getByRole('button', { name: 'Start learning' })));
    expect(window.location.pathname).toBe('/lessons/clip/processing');
    expect((await pipeline.getJob('clip'))!.pickedStemId).toBe('bass');
    expect(await screen.findByRole('heading', { name: 'Writing out the bass part' })).toBeTruthy();
  });

  test('a clip that isn’t split yet shows its progress instead', async () => {
    const client = signedIn();
    const first = renderApp('/library', client);
    first.pipeline.devCreate({ stage: 'separate', percent: 20 }, { id: 'clip' });
    first.unmount();
    renderApp('/lessons/clip/parts', client);
    expect(await screen.findByRole('heading', { name: 'Splitting your clip into parts' })).toBeTruthy();
    expect(window.location.pathname).toBe('/lessons/clip/processing');
  });
});
