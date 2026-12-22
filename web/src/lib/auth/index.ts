export * from './types';
export { MockAuthClient, MOCK_INVITE_CODE, MOCK_ACCESS_TOKEN, EXPIRED_TOKEN } from './mock';
export { SupabaseAuthClient } from './supabase';

import { MockAuthClient } from './mock';
import { SupabaseAuthClient } from './supabase';
import { supabaseConfigured } from '../supabase';
import type { AuthClient } from './types';

/**
 * The client the app signs in with: Supabase as soon as web/.env.local names a
 * project, the mock otherwise.
 *
 * A build with no project configured is only allowed to fall back in
 * development, where the mock is how the dev state bar reaches every designed
 * screen. A production build fails instead, because a mock that accepts any
 * email is a front door with no lock on it, and a missing env var is exactly
 * the kind of thing that gets noticed after the deploy rather than before.
 *
 * PUBLIC_AUTH_MOCK=1 asks for the mock even with a project configured, for
 * working on the screens without waiting on an email each time. It is ignored
 * outside development, so it cannot reach a deployed build.
 */
export function createAuthClient(): AuthClient {
  if (import.meta.env.DEV && import.meta.env.PUBLIC_AUTH_MOCK === '1') return mock('PUBLIC_AUTH_MOCK=1');
  if (supabaseConfigured()) return new SupabaseAuthClient();
  if (!import.meta.env.DEV) {
    throw new Error(
      'No Supabase project configured. Set PUBLIC_SUPABASE_URL and PUBLIC_SUPABASE_ANON_KEY before building for production.',
    );
  }
  return mock('no Supabase project configured');
}

function mock(why: string): AuthClient {
  console.warn(`[auth] Using the mock sign-in client: ${why}. Any email signs in.`);
  return new MockAuthClient({ storage: window.localStorage, origin: window.location.origin });
}

export function isMock(client: AuthClient): client is MockAuthClient {
  return client instanceof MockAuthClient;
}
