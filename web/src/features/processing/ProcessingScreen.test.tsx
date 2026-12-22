import { describe, expect, test } from '@rstest/core';
import { act, fireEvent, screen, within } from '@testing-library/react';
import { MockLibraryStore } from '../../lib/library/mock';
import { MockPipelineClient } from '../../lib/pipeline/mock';
import { renderApp, TEST_DURATIONS } from '../../test/renderApp';
import { signedIn } from '../../test/signedIn';
import { aboutText, tookText } from './processingText';

const rows = () => within(screen.getByRole('region', { name: 'Stages' })).getAllByRole('listitem').map((li) => li.textContent);

describe('Processing', () => {
  test('stages tick off, then it offers Pick a part with what it found', async () => {
    const client = signedIn();
    const first = renderApp('/library', client);
    first.pipeline.devCreate({ stage: 'separate', percent: 38 }, { id: 'clip' });
    first.unmount();
    const { pipeline } = renderApp('/lessons/clip/processing', client);

    expect(await screen.findByRole('heading', { name: 'Splitting your clip into parts' })).toBeTruthy();
    expect(screen.getByText('ig_solo_screenrec.mp4 · 0:48')).toBeTruthy();
    expect(screen.getByText(/^About 1 minute left\. You can close this tab/)).toBeTruthy();
    expect(rows()).toEqual([
      'Uploaded, done0:48 · 12.4 MB',
      'Pulled out the audio, doneTook 1 second',
      'Separating the parts, working38%',
      'Writing out the notes, not startedAfter you pick a part',
      'Building your lesson, not startedAbout a minute',
    ]);
    expect(screen.getByRole('progressbar', { name: 'Separating the parts' }).getAttribute('aria-valuenow')).toBe('38');
    expect(screen.getByRole('list', { name: 'Steps' }).querySelector('[aria-current="step"]')!.textContent).toBe('2Split');

    // Let it run: retrying or picking is what un-freezes a dev clip, so swap in a running one.
    first.pipeline.devCreate({ stage: 'pick' }, { id: 'clip' });
    act(() => pipeline.tick());
    expect(await screen.findByRole('heading', { name: 'Your clip is split into 4 parts' })).toBeTruthy();
    expect(screen.getByText('Guitar, bass, keys and drums. Pick the one you want to learn, and we’ll write out its notes next.')).toBeTruthy();
    expect(rows()[2]).toBe('Separating the parts, doneFound 4 parts');
    fireEvent.click(screen.getByRole('link', { name: 'Pick a part' }));
    expect(window.location.pathname).toBe('/lessons/clip/parts');
  });

  test('a failed stage says what stopped, and Try again starts it over', async () => {
    const client = signedIn();
    const first = renderApp('/library', client);
    first.pipeline.devCreate({ stage: 'separate', percent: 41, failed: true }, { id: 'clip' });
    first.unmount();
    renderApp('/lessons/clip/processing', client);

    expect(await screen.findByRole('heading', { name: 'We couldn’t split this clip' })).toBeTruthy();
    expect(screen.getByText('Something went wrong while separating the instruments. Nothing is lost, and it usually works the second time.')).toBeTruthy();
    expect(rows()[2]).toContain('Stopped at 41%');
    expect(screen.getByText('The separation step stopped partway. Your clip is safe, so you can try again or upload a shorter one.')).toBeTruthy();
    expect(screen.getByRole('link', { name: 'Upload another clip' }).getAttribute('href')).toBe('/upload');

    await act(async () => fireEvent.click(screen.getByRole('button', { name: 'Try again' })));
    expect(await screen.findByRole('heading', { name: 'Splitting your clip into parts' })).toBeTruthy();
    expect(screen.queryByText(/Stopped at/)).toBeNull();
  });

  test('a retry the pipeline turns down says why instead of going quiet', async () => {
    // The pipeline refuses a stage that has since finished, and one that could
    // still be working, where running it twice would be the same bytes paid
    // for twice. A button that re-enabled with nothing said would look broken.
    const client = signedIn();
    const first = renderApp('/library', client);
    first.pipeline.devCreate({ stage: 'separate', percent: 41, failed: true }, { id: 'clip' });
    first.unmount();

    const library = new MockLibraryStore({ storage: window.localStorage, auth: client });
    const refusing = new MockPipelineClient({
      storage: window.localStorage,
      auth: client,
      library,
      durations: TEST_DURATIONS,
      uploadMs: () => 20,
      autoTick: false,
    });
    refusing.retryStage = async () => {
      throw new Error('This job is separating. Give it a moment.');
    };
    renderApp('/lessons/clip/processing', client, library, refusing);

    const button = await screen.findByRole('button', { name: 'Try again' });
    await act(async () => fireEvent.click(button));

    expect(screen.getByText('This job is separating. Give it a moment.')).toBeTruthy();
    // Still offering the way out that does not depend on the pipeline.
    expect(screen.getByRole('link', { name: 'Upload another clip' })).toBeTruthy();
  });

  test('a failed clip shows on its Library card, which opens this screen', async () => {
    const client = signedIn();
    const { pipeline } = renderApp('/library', client);
    pipeline.devCreate({ stage: 'separate', percent: 41, failed: true }, { id: 'clip' });
    fireEvent.click(screen.getByRole('link', { name: 'Home' }));
    fireEvent.click(screen.getByRole('link', { name: 'Library' }));
    expect(await screen.findByText('Splitting stopped')).toBeTruthy();
    fireEvent.click(screen.getByRole('link', { name: 'View progress of ig_solo_screenrec.mp4' }));
    expect(await screen.findByRole('heading', { name: 'We couldn’t split this clip' })).toBeTruthy();
  });

  test('after a pick it writes out that part, then offers the lesson', async () => {
    const client = signedIn();
    const first = renderApp('/library', client);
    first.pipeline.devCreate({ stage: 'transcribe', percent: 45 }, { id: 'clip' });
    first.unmount();
    renderApp('/lessons/clip/processing', client);
    expect(await screen.findByRole('heading', { name: 'Writing out the guitar part' })).toBeTruthy();
    expect(rows()[3]).toBe('Writing out the notes, working45%');
    expect(screen.getByRole('list', { name: 'Steps' }).querySelector('[aria-current="step"]')!.textContent).toBe('4Learn');
  });

  test('a finished lesson offers Start learning', async () => {
    const client = signedIn();
    const first = renderApp('/library', client);
    first.pipeline.devCreate({ stage: 'done' }, { id: 'clip' });
    first.unmount();
    renderApp('/lessons/clip/processing', client);
    expect(await screen.findByRole('heading', { name: 'Your lesson is ready' })).toBeTruthy();
    fireEvent.click(screen.getByRole('link', { name: 'Start learning' }));
    expect(window.location.pathname).toBe('/lessons/clip');
  });

  test('an unknown clip says so', async () => {
    renderApp('/lessons/nope/processing', signedIn());
    expect(await screen.findByRole('heading', { name: 'We can’t find that clip' })).toBeTruthy();
  });

  test('time words', () => {
    expect(tookText(6)).toBe('Took 6 seconds');
    expect(tookText(1)).toBe('Took 1 second');
    expect(tookText(130)).toBe('Took 2 minutes');
    expect(aboutText(40)).toBe('About a minute');
    expect(aboutText(200)).toBe('About 3 minutes');
  });
});
