import { useEffect, useSyncExternalStore } from 'react';

// Which state the visible screen is in, for the dev state bar to highlight.
// Screens report it; nothing else reads it.

export type ScreenState =
  | 'invite'
  | 'wrong-code'
  | 'check-email'
  | 'link-expired'
  | 'level'
  | 'ready'
  | 'welcome-back'
  | 'library'
  | 'library-in-progress'
  | 'library-cleared'
  | 'library-pick'
  | 'library-processing'
  | 'library-empty'
  | 'upload'
  | 'upload-rejected'
  | 'uploading'
  | 'upload-failed'
  | `processing-${'extract' | 'separate' | 'pick' | 'transcribe' | 'arrange' | 'ready' | 'failed'}`
  | 'picker'
  | 'picker-quiet'
  | null;

let current: ScreenState = null;
const listeners = new Set<() => void>();

function set(next: ScreenState) {
  if (next === current) return;
  current = next;
  listeners.forEach((l) => l());
}

export function useReportScreenState(state: ScreenState) {
  useEffect(() => {
    set(state);
    return () => set(null);
  }, [state]);
}

export function useScreenState(): ScreenState {
  return useSyncExternalStore(
    (l) => {
      listeners.add(l);
      return () => listeners.delete(l);
    },
    () => current,
  );
}
