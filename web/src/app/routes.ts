import { CALLBACK_PATH, type Session } from '../lib/auth/types';

// Which screen a path shows, given who is signed in. Kept pure so the rules
// can be tested without rendering.

export type Screen = 'sign-in' | 'callback' | 'first-run' | 'library' | 'upload' | 'sample' | 'not-found';

export type Resolved = { screen: Screen } | { redirect: string };

export const PATHS = {
  signIn: '/',
  callback: CALLBACK_PATH,
  firstRun: '/start',
  library: '/library',
  upload: '/upload',
  sample: '/sample',
} as const;

const signedInScreens: Record<string, Screen> = {
  [PATHS.library]: 'library',
  [PATHS.upload]: 'upload',
  [PATHS.sample]: 'sample',
};

export function homeFor(session: Session): string {
  return session.onboarded ? PATHS.library : PATHS.firstRun;
}

export function resolveRoute(path: string, session: Session | null): Resolved {
  const p = path.length > 1 ? path.replace(/\/+$/, '') : path;

  if (p === PATHS.callback) return { screen: 'callback' };

  if (p === PATHS.signIn) {
    return session ? { redirect: homeFor(session) } : { screen: 'sign-in' };
  }

  if (p === PATHS.firstRun) {
    return session ? { screen: 'first-run' } : { redirect: PATHS.signIn };
  }

  const screen = signedInScreens[p];
  if (screen) {
    if (!session) return { redirect: PATHS.signIn };
    if (!session.onboarded) return { redirect: PATHS.firstRun };
    return { screen };
  }

  return { screen: 'not-found' };
}
