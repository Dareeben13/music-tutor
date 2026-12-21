export * from './types';
export { MockLibraryStore, sampleLessons } from './mock';

import type { AuthClient } from '../auth/types';
import { MockLibraryStore } from './mock';
import type { LibraryStore } from './types';

/**
 * The store the Library reads from. Only the mock exists until the lessons
 * API does; swap it here and nowhere else.
 */
export function createLibraryStore(auth: AuthClient): MockLibraryStore {
  return new MockLibraryStore({ storage: window.localStorage, auth });
}

export function isMockLibrary(store: LibraryStore): store is MockLibraryStore {
  return store instanceof MockLibraryStore;
}
