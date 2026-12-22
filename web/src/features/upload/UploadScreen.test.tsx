import { describe, expect, test } from '@rstest/core';
import { act, fireEvent, screen, within } from '@testing-library/react';
import { MockLibraryStore } from '../../lib/library/mock';
import { MockPipelineClient } from '../../lib/pipeline/mock';
import { renderApp, TEST_DURATIONS } from '../../test/renderApp';
import { signedIn } from '../../test/signedIn';

const MB = 1024 * 1024;
function file(name: string, size = 2 * MB, type = '') {
  const f = new File([new Uint8Array(4)], name, { type });
  Object.defineProperty(f, 'size', { value: size });
  return f;
}
const zone = () => screen.getByRole('region', { name: 'Upload a clip' });
const drop = (...files: File[]) => fireEvent.drop(zone(), { dataTransfer: { files, types: ['Files'] } });
const pick = (f: File) => fireEvent.change(document.querySelector('input[type=file]')!, { target: { files: [f] } });

describe('Home and upload', () => {
  test('shows the board’s drop zone, and reacts while a file is dragged over', async () => {
    renderApp('/upload', signedIn());
    expect(screen.getByRole('heading', { level: 1, name: 'What do you want to learn next?' })).toBeTruthy();
    expect(screen.getByRole('link', { name: 'Home' }).getAttribute('aria-current')).toBe('page');
    expect(within(zone()).getByText('MP4, MOV, WEBM, MP3, M4A or WAV · up to 500 MB')).toBeTruthy();
    fireEvent.dragEnter(zone(), { dataTransfer: { types: ['Files'] } });
    expect(within(zone()).getByText('Let go to upload')).toBeTruthy();
    fireEvent.dragLeave(zone());
    expect(within(zone()).getByText('Drop a video or song here')).toBeTruthy();
  });

  test('a file of the wrong kind is turned away with what to do instead', () => {
    renderApp('/upload', signedIn());
    drop(file('gig.flac'));
    const alert = screen.getByRole('alert');
    expect(within(alert).getByText('We can’t use that kind of file')).toBeTruthy();
    expect(within(alert).getByText(/gig\.flac is a FLAC file/)).toBeTruthy();
    expect(screen.getByRole('button', { name: 'Choose another file' })).toBeTruthy();
  });

  test('a clip too long to teach says so instead of blaming the connection', async () => {
    // The length cannot be known at the drop, only once the browser has loaded
    // the clip's metadata, so this refusal arrives after the zone has accepted
    // the file. It still has to read as a refusal and not as a failed upload.
    const client = signedIn();
    const library = new MockLibraryStore({ storage: window.localStorage, auth: client });
    const pipeline = new MockPipelineClient({
      storage: window.localStorage,
      auth: client,
      library,
      durations: TEST_DURATIONS,
      uploadMs: () => 20,
      autoTick: false,
      probeDuration: async () => 7 * 60,
    });
    renderApp('/upload', client, library, pipeline);

    await act(async () => drop(file('long_set.mp4', 40 * MB, 'video/mp4')));
    const alert = await screen.findByRole('alert');
    expect(within(alert).getByText('That clip is too long')).toBeTruthy();
    expect(within(alert).getByText(/up to 5 minutes at a time/)).toBeTruthy();
    // Nothing to retry: the clip is the problem, so the only way on is another one.
    expect(screen.queryByRole('button', { name: 'Try again' })).toBeNull();
  });

  test('too big, empty, and more than one file each say so', () => {
    renderApp('/upload', signedIn());
    pick(file('long_gig.mov', 612 * MB));
    expect(screen.getByRole('alert').textContent).toContain('That file is too big');
    expect(screen.getByRole('alert').textContent).toContain('long_gig.mov is 612 MB. The limit is 500 MB');
    pick(file('blank.wav', 0));
    expect(screen.getByRole('alert').textContent).toContain('That file is empty');
    drop(file('a.mp4'), file('b.mp4'));
    expect(screen.getByRole('alert').textContent).toContain('One clip at a time');
  });

  test('a good clip uploads with progress, opens Processing, and shows up in the Library', async () => {
    const { library } = renderApp('/upload', signedIn());
    library.devReplace([]);
    drop(file('ig_solo_screenrec.mp4', 12.4 * MB, 'video/mp4'));
    expect(screen.getByRole('progressbar', { name: 'Uploading ig_solo_screenrec.mp4' })).toBeTruthy();
    expect(screen.getByText('Uploading ig_solo_screenrec.mp4')).toBeTruthy();

    expect(await screen.findByRole('heading', { name: 'Splitting your clip into parts' })).toBeTruthy();
    expect(window.location.pathname).toMatch(/^\/lessons\/ig-solo-screenrec-[a-z0-9]+\/processing$/);
    expect(screen.getByText(/^ig_solo_screenrec\.mp4 · \d+:\d\d$/)).toBeTruthy();

    fireEvent.click(screen.getByRole('link', { name: 'Library' }));
    expect(await screen.findByRole('heading', { name: 'ig_solo_screenrec.mp4' })).toBeTruthy();
    expect(screen.getByRole('link', { name: 'View progress of ig_solo_screenrec.mp4' })).toBeTruthy();
  });

  test('Cancel stops the upload and makes no job', async () => {
    const client = signedIn();
    const library = new MockLibraryStore({ storage: window.localStorage, auth: client });
    library.devReplace([]);
    const pipeline = new MockPipelineClient({ storage: window.localStorage, auth: client, library, durations: TEST_DURATIONS, uploadMs: () => 10_000, autoTick: false });
    renderApp('/upload', client, library, pipeline);
    drop(file('a.mp4'));
    await act(async () => fireEvent.click(screen.getByRole('button', { name: 'Cancel' })));
    expect(within(zone()).getByText('Drop a video or song here')).toBeTruthy();
    expect(window.location.pathname).toBe('/upload');
    expect(await library.list()).toEqual([]);
  });

  test('a failed upload offers Try again with the same file', async () => {
    const client = signedIn();
    const library = new MockLibraryStore({ storage: window.localStorage, auth: client });
    const pipeline = new MockPipelineClient({ storage: window.localStorage, auth: client, library, durations: TEST_DURATIONS, uploadMs: () => 10, autoTick: false });
    let calls = 0;
    const real = pipeline.createJob.bind(pipeline);
    pipeline.createJob = async (f, o) => {
      calls += 1;
      if (calls === 1) throw new Error('network');
      return real(f, o);
    };
    renderApp('/upload', client, library, pipeline);
    drop(file('a.mp4'));
    expect((await screen.findByRole('alert')).textContent).toContain('The upload stopped');
    fireEvent.click(screen.getByRole('button', { name: 'Try again' }));
    expect(await screen.findByRole('heading', { name: 'Splitting your clip into parts' })).toBeTruthy();
  });

  test('Library and first run both lead here', async () => {
    // An empty Library is what a new learner has, and its only way forward.
    renderApp('/library', signedIn());
    fireEvent.click(await screen.findByRole('link', { name: 'Upload a clip' }));
    expect(screen.getByRole('heading', { name: 'What do you want to learn next?' })).toBeTruthy();
  });

  test('the most recently practised lesson waits under the drop zone', async () => {
    const client = signedIn();
    const library = new MockLibraryStore({ storage: window.localStorage, auth: client });
    library.devReplace(library.devSamples());
    renderApp('/upload', client, library);

    expect(await screen.findByRole('region', { name: 'Continue your lesson' })).toBeTruthy();
    expect(screen.getByText('ig_solo_screenrec · Lead guitar')).toBeTruthy();
  });
});
