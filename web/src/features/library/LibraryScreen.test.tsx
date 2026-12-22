import { describe, expect, test } from '@rstest/core';
import { act, fireEvent, screen, within } from '@testing-library/react';
import { MockAuthClient } from '../../lib/auth/mock';
import { MockLibraryStore } from '../../lib/library/mock';
import { renderApp } from '../../test/renderApp';

function signedIn(email = 'sam@example.com') {
  const client = new MockAuthClient({ storage: window.localStorage });
  client.devSignIn(email, true);
  return client;
}

/**
 * A signed-in learner whose Library already holds the design board's six
 * lessons. A real one starts empty, so the tests about cards, filters and
 * navigation have to put something there first.
 */
function withSamples(client = signedIn()) {
  const library = new MockLibraryStore({ storage: window.localStorage, auth: client });
  library.devReplace(library.devSamples());
  return { client, library };
}

const cardTitles = () => screen.queryAllByRole('article').map((a) => within(a).getByRole('heading').textContent);

describe('Library screen', () => {
  test('shows the header, intro and every sample card, in board order', async () => {
    const { client, library } = withSamples();
    renderApp('/library', client, library);
    expect(await screen.findByRole('heading', { level: 1, name: 'Your lessons' })).toBeTruthy();
    expect(screen.getByRole('link', { name: 'Library' }).getAttribute('aria-current')).toBe('page');
    expect(screen.getByRole('link', { name: 'Home' })).toBeTruthy();
    expect(screen.queryByText(/streak/)).toBeNull();
    expect(screen.queryByText(/Beta feedback/)).toBeNull();
    expect(cardTitles()).toEqual([
      'ig_solo_screenrec',
      'sunday_jam_take3.mov',
      'coffee_shop_cover.mp4',
      'live_at_the_hall.webm',
      'funk_bassline.mp3',
      'blues_lick_slow.m4a',
    ]);
    expect(screen.getByRole('progressbar', { name: 'Splitting the parts' }).getAttribute('aria-valuenow')).toBe('35');
  });

  test('filter chips show counts and narrow the cards', async () => {
    const { client, library } = withSamples();
    renderApp('/library', client, library);
    const all = await screen.findByRole('button', { name: 'All 6' });
    expect(all.getAttribute('aria-pressed')).toBe('true');

    fireEvent.click(screen.getByRole('button', { name: 'Waiting on you 1' }));
    expect(screen.getByRole('button', { name: 'Waiting on you 1' }).getAttribute('aria-pressed')).toBe('true');
    expect(all.getAttribute('aria-pressed')).toBe('false');
    expect(cardTitles()).toEqual(['coffee_shop_cover.mp4']);

    fireEvent.click(screen.getByRole('button', { name: 'Cleared 2' }));
    expect(cardTitles()).toEqual(['funk_bassline.mp3', 'blues_lick_slow.m4a']);

    fireEvent.click(screen.getByRole('button', { name: 'In progress 3' }));
    expect(cardTitles()).toHaveLength(3);
  });

  test('each card opens the right screen', async () => {
    const { client, library } = withSamples();
    renderApp('/library', client, library);
    fireEvent.click(await screen.findByRole('link', { name: 'Pick a part of coffee_shop_cover.mp4' }));
    expect(window.location.pathname).toBe('/lessons/coffee-shop/parts');
    expect(await screen.findByRole('heading', { name: 'Which part do you want to learn?' })).toBeTruthy();
    expect(screen.getByText('coffee_shop_cover · split into 3 parts')).toBeTruthy();

    fireEvent.click(screen.getByRole('link', { name: 'Library' }));
    fireEvent.click(await screen.findByRole('link', { name: 'Continue ig_solo_screenrec' }));
    expect(window.location.pathname).toBe('/lessons/ig-solo');

    fireEvent.click(screen.getByRole('link', { name: 'Library' }));
    fireEvent.click(await screen.findByRole('link', { name: 'View progress of live_at_the_hall.webm' }));
    expect(window.location.pathname).toBe('/lessons/live-hall/processing');
    expect(await screen.findByRole('heading', { name: 'Splitting your clip into parts' })).toBeTruthy();

    fireEvent.click(screen.getByRole('link', { name: 'Library' }));
    fireEvent.click(await screen.findByRole('link', { name: 'Replay funk_bassline.mp3' }));
    expect(window.location.pathname).toBe('/lessons/funk-bassline');

    fireEvent.click(screen.getByRole('link', { name: 'Library' }));
    fireEvent.click(await screen.findByRole('link', { name: 'Upload a clip' }));
    expect(window.location.pathname).toBe('/upload');
  });

  test('an empty library says so and has no filters', async () => {
    // What a new learner sees. Nothing is seeded, so this needs no setup.
    renderApp('/library', signedIn());
    expect(await screen.findByText(/Nothing here yet\. Upload a clip/)).toBeTruthy();
    expect(screen.queryByRole('group', { name: 'Show' })).toBeNull();
    expect(screen.getByRole('link', { name: 'Upload a clip' })).toBeTruthy();
  });

  test('a filter with nothing in it shows the board’s empty line', async () => {
    const client = signedIn();
    const { library } = renderApp('/', client);
    library.devReplace(library.devSamples().filter((l) => l.status !== 'cleared'));
    fireEvent.click(await screen.findByRole('link', { name: 'Library' }));
    fireEvent.click(await screen.findByRole('button', { name: 'Cleared 0' }));
    expect(screen.getByText('Nothing here yet. Lessons move here as you clear them.')).toBeTruthy();
  });

  test('lessons are still there after closing the browser and signing in again', async () => {
    const client = signedIn();
    const first = renderApp('/library', client);
    first.library.devReplace(first.library.devSamples().slice(0, 1));
    first.unmount();

    // Everything in memory is gone; only localStorage is left.
    renderApp('/library');
    expect(await screen.findByRole('heading', { name: 'ig_solo_screenrec' })).toBeTruthy();
    expect(cardTitles()).toHaveLength(1);
  });

  test('signing out from the account menu goes back to sign-in', async () => {
    renderApp('/library', signedIn());
    fireEvent.click(await screen.findByRole('button', { name: 'Your account' }));
    expect(screen.getByText('sam@example.com')).toBeTruthy();
    await act(async () => fireEvent.click(screen.getByRole('button', { name: 'Sign out' })));
    expect(window.location.pathname).toBe('/');
  });
});
