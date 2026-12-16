import { createContext, useCallback, useContext, useEffect, useState, type ReactNode } from 'react';
import { useAuth } from '../auth/context';
import type { Lesson, LibraryStore } from './types';

const LibraryContext = createContext<LibraryStore | null>(null);

export function LibraryProvider({ store, children }: { store: LibraryStore; children: ReactNode }) {
  return <LibraryContext.Provider value={store}>{children}</LibraryContext.Provider>;
}

export function useLibraryStore(): LibraryStore {
  const v = useContext(LibraryContext);
  if (!v) throw new Error('useLibraryStore needs a <LibraryProvider> above it');
  return v;
}

export type LessonsState =
  | { status: 'loading' }
  | { status: 'ready'; lessons: Lesson[] }
  | { status: 'error' };

/** The signed-in learner's lessons. Reloads when the learner changes. */
export function useLessons(): LessonsState & { retry: () => void } {
  const store = useLibraryStore();
  const { session } = useAuth();
  const [state, setState] = useState<LessonsState>({ status: 'loading' });
  const [attempt, setAttempt] = useState(0);
  const [version, setVersion] = useState(0);
  const email = session?.email;

  // Clips still processing move along while the Library is open.
  useEffect(() => store.onChange?.(() => setVersion((v) => v + 1)), [store]);

  useEffect(() => {
    let live = true;
    if (version === 0) setState({ status: 'loading' });
    store.list().then(
      (lessons) => live && setState({ status: 'ready', lessons }),
      () => live && setState({ status: 'error' }),
    );
    return () => {
      live = false;
    };
  }, [store, email, attempt, version]);

  const retry = useCallback(() => setAttempt((n) => n + 1), []);
  return { ...state, retry };
}

/** One lesson by id, or null once it is known not to exist. */
export function useLesson(id: string): Lesson | null | undefined {
  const store = useLibraryStore();
  const [lesson, setLesson] = useState<Lesson | null | undefined>(undefined);
  useEffect(() => {
    let live = true;
    store.get(id).then(
      (l) => live && setLesson(l),
      () => live && setLesson(null),
    );
    return () => {
      live = false;
    };
  }, [store, id]);
  return lesson;
}
