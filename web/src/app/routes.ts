import { CALLBACK_PATH, type Session } from '../lib/auth/types';

// Which screen a path shows, given who is signed in. Kept pure so the rules
// can be tested without rendering.

export type Screen =
  | 'sign-in'
  | 'callback'
  | 'first-run'
  | 'library'
  | 'upload'
  | 'sample'
  | 'lesson'
  | 'parts'
  | 'processing'
  | 'not-found';

/** Screens that belong to one lesson, and so carry its id. */
export type LessonScreen = 'lesson' | 'parts' | 'processing';

export type Resolved = { screen: Screen; lessonId?: string } | { redirect: string };

export const PATHS = {
  signIn: '/',
  callback: CALLBACK_PATH,
  firstRun: '/start',
  library: '/library',
  upload: '/upload',
  sample: '/sample',
  lessons: '/lessons',
} as const;

const enc = encodeURIComponent;
export const lessonPath = (id: string) => `${PATHS.lessons}/${enc(id)}`;
export const partsPath = (id: string) => `${lessonPath(id)}/parts`;
export const processingPath = (id: string) => `${lessonPath(id)}/processing`;

const LESSON_ROUTE = /^\/lessons\/([^/]+)(?:\/(parts|processing))?$/;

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

  const lesson = LESSON_ROUTE.exec(p);
  const lessonId = lesson ? safeDecode(lesson[1]) : null;
  if (lesson && lessonId === null) return { screen: 'not-found' };
  const screen: Screen | undefined = lesson ? ((lesson[2] as LessonScreen | undefined) ?? 'lesson') : signedInScreens[p];
  if (screen) {
    if (!session) return { redirect: PATHS.signIn };
    if (!session.onboarded) return { redirect: PATHS.firstRun };
    return lessonId !== null ? { screen, lessonId } : { screen };
  }

  return { screen: 'not-found' };
}

function safeDecode(s: string): string | null {
  try {
    return decodeURIComponent(s);
  } catch {
    return null;
  }
}
