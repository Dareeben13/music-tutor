import { describe, expect, test } from '@rstest/core';
import { memoryStorage } from '../../test/memoryStorage';
import { MockAuthClient } from '../auth/mock';
import { MockLibraryStore } from './mock';

const DAY = 24 * 60 * 60_000;

function setup(now = () => Date.UTC(2026, 11, 16, 15)) {
  const storage = memoryStorage();
  const auth = new MockAuthClient({ storage });
  const store = new MockLibraryStore({ storage, auth, now });
  return { storage, auth, store };
}

describe('MockLibraryStore', () => {
  test('a signed-out visitor has no lessons, and nothing is saved', async () => {
    const { store, storage } = setup();
    expect(await store.list()).toEqual([]);
    expect(storage.getItem('tutor.mock.library:sam@example.com')).toBeNull();
  });

  test('a new learner starts with nothing', async () => {
    // Not six sample clips they never uploaded and cannot open. The empty
    // state is the first thing a real learner should see.
    const { auth, store, storage } = setup();
    auth.devSignIn('sam@example.com', true);

    expect(await store.list()).toEqual([]);
    expect(await store.get('coffee-shop')).toBeNull();
    // Reading an empty Library writes nothing, so the next visit is still the
    // first one and the dates a sample would be given are still honest.
    expect(storage.getItem('tutor.mock.library:sam@example.com')).toBeNull();
  });

  test('lessons survive a restart, with their dates kept', async () => {
    const { storage, auth, store } = setup();
    auth.devSignIn('sam@example.com', true);
    store.devReplace(store.devSamples());
    const first = await store.list();
    expect(first.length).toBe(6);

    // A new browser session two days later, same storage.
    const later = new MockLibraryStore({
      storage,
      auth: new MockAuthClient({ storage }),
      now: () => Date.UTC(2026, 11, 18, 15),
    });
    expect(await later.list()).toEqual(first);
  });

  test('each learner has their own library', async () => {
    const { auth, store } = setup();
    auth.devSignIn('sam@example.com', true);
    store.devReplace(store.devSamples());
    expect((await store.list()).length).toBe(6);

    auth.devSignIn('ada@example.com', true);
    expect(await store.list()).toEqual([]);

    auth.devSignIn('Sam@Example.com', true);
    expect((await store.list()).length).toBe(6);
  });

  test('an entry that will not parse reads as empty instead of breaking the page', async () => {
    const { storage, auth, store } = setup();
    auth.devSignIn('sam@example.com', true);
    storage.setItem('tutor.mock.library:sam@example.com', '{not json');
    expect(await store.list()).toEqual([]);
  });

  test('the samples the dev bar puts in are dated from now', async () => {
    const now = Date.UTC(2026, 11, 16, 15);
    const { auth, store } = setup(() => now);
    auth.devSignIn('sam@example.com', true);
    store.devReplace(store.devSamples());

    const igSolo = await store.get('ig-solo');
    expect(igSolo?.status === 'in-progress' && Date.parse(igSolo.practisedAt)).toBe(now - DAY);
  });
});
