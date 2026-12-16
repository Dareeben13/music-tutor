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

  test('a learner starts with the six sample lessons', async () => {
    const { auth, store } = setup();
    auth.devSignIn('sam@example.com', true);
    const lessons = await store.list();
    expect(lessons.map((l) => l.status)).toEqual(['in-progress', 'in-progress', 'ready', 'processing', 'cleared', 'cleared']);
    expect((await store.get('coffee-shop'))?.title).toBe('coffee_shop_cover.mp4');
    expect(await store.get('nope')).toBeNull();
  });

  test('lessons survive a restart, with their dates kept rather than reseeded', async () => {
    const { storage, auth, store } = setup();
    auth.devSignIn('sam@example.com', true);
    const first = await store.list();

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
    store.devReplace([]);
    expect(await store.list()).toEqual([]);

    auth.devSignIn('ada@example.com', true);
    expect((await store.list()).length).toBe(6);

    auth.devSignIn('Sam@Example.com', true);
    expect(await store.list()).toEqual([]);
  });

  test('a corrupt entry is reseeded instead of breaking the page', async () => {
    const { storage, auth, store } = setup();
    auth.devSignIn('sam@example.com', true);
    storage.setItem('tutor.mock.library:sam@example.com', '{not json');
    expect((await store.list()).length).toBe(6);
  });

  test('sample dates are relative to the first visit', async () => {
    const now = Date.UTC(2026, 11, 16, 15);
    const { auth, store } = setup(() => now);
    auth.devSignIn('sam@example.com', true);
    const igSolo = await store.get('ig-solo');
    expect(igSolo?.status === 'in-progress' && Date.parse(igSolo.practisedAt)).toBe(now - DAY);
  });
});
