import { describe, expect, test } from '@rstest/core';
import { PATHS, resolveRoute } from './routes';

const fresh = { email: 'sam@example.com', onboarded: false };
const returning = { email: 'sam@example.com', onboarded: true };

describe('resolveRoute', () => {
  test('signed out: sign-in and the link callback show, everything else goes to sign-in', () => {
    expect(resolveRoute('/', null)).toEqual({ screen: 'sign-in' });
    expect(resolveRoute(PATHS.callback, null)).toEqual({ screen: 'callback' });
    for (const p of [PATHS.firstRun, PATHS.library, PATHS.upload, PATHS.sample]) {
      expect(resolveRoute(p, null)).toEqual({ redirect: '/' });
    }
  });

  test('a new tester is sent to first run until they finish it', () => {
    expect(resolveRoute('/', fresh)).toEqual({ redirect: PATHS.firstRun });
    expect(resolveRoute(PATHS.library, fresh)).toEqual({ redirect: PATHS.firstRun });
    expect(resolveRoute(PATHS.firstRun, fresh)).toEqual({ screen: 'first-run' });
  });

  test('a returning tester lands in the Library', () => {
    expect(resolveRoute('/', returning)).toEqual({ redirect: PATHS.library });
    expect(resolveRoute(PATHS.library, returning)).toEqual({ screen: 'library' });
    expect(resolveRoute(`${PATHS.upload}/`, returning)).toEqual({ screen: 'upload' });
  });

  test('unknown paths are not found', () => {
    expect(resolveRoute('/nope', returning)).toEqual({ screen: 'not-found' });
  });
});
