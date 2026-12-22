import { describe, expect, test } from '@rstest/core';
import type { SupabaseClient } from '@supabase/supabase-js';
import { memoryStorage } from '../../test/memoryStorage';
import { SupabaseAuthClient } from './supabase';

// A stand-in for supabase.auth. Only the six calls the client makes are here,
// each recording what it was given, so a test can assert on the request rather
// than on a network round trip.

type AuthStub = ReturnType<typeof authStub>;

function user(email = 'sam@example.com', onboarded = false) {
  return { id: 'u-1', email, user_metadata: { onboarded } };
}

function session(overrides: Record<string, unknown> = {}) {
  return { access_token: 'at-1', refresh_token: 'rt-1', user: user(), ...overrides };
}

function authStub(initial: unknown = null) {
  const calls: { name: string; arg?: unknown }[] = [];
  let current: unknown = initial;
  const stub = {
    calls,
    setSessionResult: { data: { session: session() }, error: null } as unknown,
    signInError: null as unknown,
    updateUserError: null as unknown,
    listener: null as ((event: string, s: unknown) => void) | null,

    async getSession() {
      calls.push({ name: 'getSession' });
      return { data: { session: current }, error: null };
    },
    onAuthStateChange(cb: (event: string, s: unknown) => void) {
      stub.listener = cb;
      return { data: { subscription: { unsubscribe() {} } } };
    },
    async signInWithOtp(arg: unknown) {
      calls.push({ name: 'signInWithOtp', arg });
      return { data: {}, error: stub.signInError };
    },
    async setSession(arg: unknown) {
      calls.push({ name: 'setSession', arg });
      const result = stub.setSessionResult as { data: { session: unknown } };
      current = result.data.session;
      return result;
    },
    async updateUser(arg: unknown) {
      calls.push({ name: 'updateUser', arg });
      return { data: { user: user() }, error: stub.updateUserError };
    },
    async signOut() {
      calls.push({ name: 'signOut' });
      current = null;
      return { error: null };
    },
  };
  return stub;
}

function historyStub() {
  const seen: string[] = [];
  return { seen, replaceState: (_s: unknown, _t: string, url?: string | URL | null) => void seen.push(String(url)) };
}

function setup(auth: AuthStub = authStub()) {
  const history = historyStub();
  const storage = memoryStorage();
  const client = new SupabaseAuthClient({
    client: { auth } as unknown as SupabaseClient,
    storage,
    origin: 'https://tutor.app',
    history,
  });
  return { client, auth, history, storage };
}

function callbackUrl(hash: string) {
  return new URL(`https://tutor.app/auth/callback${hash}`);
}

const GOOD_HASH = '#access_token=at-1&refresh_token=rt-1&expires_in=3600&token_type=bearer&type=magiclink';

describe('SupabaseAuthClient', () => {
  test('ready resolves once the stored session has been read', async () => {
    const { client, auth } = setup(authStub(session({ user: user('sam@example.com', true) })));
    // The point of ready(): before it, the app would have rendered as signed out.
    expect(client.getSession()).toBeNull();
    await client.ready();
    expect(client.getSession()).toEqual({ email: 'sam@example.com', onboarded: true });
    expect(auth.calls.map((c) => c.name)).toContain('getSession');
  });

  test('no stored session reads as signed out, not as an error', async () => {
    const { client } = setup();
    await client.ready();
    expect(client.getSession()).toBeNull();
  });

  test('the link points at the callback path on our own origin', async () => {
    const { client, auth } = setup();
    await client.sendMagicLink('  sam@example.com  ');
    const call = auth.calls.find((c) => c.name === 'signInWithOtp');
    expect(call?.arg).toEqual({
      email: 'sam@example.com',
      options: { emailRedirectTo: 'https://tutor.app/auth/callback' },
    });
  });

  test('an invite code rides along on the account', async () => {
    const { client, auth } = setup();
    await client.sendMagicLink('sam@example.com', { invite: 'K7Q2MX' });
    const call = auth.calls.find((c) => c.name === 'signInWithOtp') as { arg: { options: { data?: unknown } } };
    expect(call.arg.options.data).toEqual({ invite: 'K7Q2MX' });
  });

  test('a send that fails throws, so the screen can offer to try again', async () => {
    const { client, auth } = setup();
    auth.signInError = new Error('rate limited');
    await expect(client.sendMagicLink('sam@example.com')).rejects.toThrow('rate limited');
  });

  test('the callback hash signs in and leaves the address bar clean', async () => {
    const { client, auth, history } = setup();
    await client.ready();

    const result = await client.completeSignIn(callbackUrl(GOOD_HASH));

    expect(result).toEqual({ status: 'signed-in', session: { email: 'sam@example.com', onboarded: false } });
    expect(auth.calls).toContainEqual({
      name: 'setSession',
      arg: { access_token: 'at-1', refresh_token: 'rt-1' },
    });
    // A live token must not survive in the URL a person can copy or bookmark.
    expect(history.seen).toEqual(['/auth/callback']);
    expect(client.getSession()?.email).toBe('sam@example.com');
  });

  test('an expired link comes back without tokens, and we still know whose it was', async () => {
    const { client, auth } = setup();
    await client.sendMagicLink('sam@example.com');

    const result = await client.completeSignIn(
      callbackUrl('#error=access_denied&error_code=otp_expired&error_description=Email+link+is+invalid+or+has+expired'),
    );

    expect(result).toEqual({ status: 'expired', email: 'sam@example.com' });
    // No point handing a server tokens we do not have.
    expect(auth.calls.some((c) => c.name === 'setSession')).toBe(false);
  });

  test('opening the callback path by hand is expired, not a crash', async () => {
    const { client } = setup();
    expect(await client.completeSignIn(callbackUrl(''))).toEqual({ status: 'expired', email: null });
  });

  test('a rejected token leaves nobody signed in', async () => {
    const { client, auth } = setup();
    auth.setSessionResult = { data: { session: null }, error: new Error('invalid token') };
    expect((await client.completeSignIn(callbackUrl(GOOD_HASH))).status).toBe('expired');
    expect(client.getSession()).toBeNull();
  });

  test('first run is recorded on the account, not in this browser', async () => {
    const { client, auth } = setup(authStub(session()));
    await client.ready();
    await client.finishOnboarding();

    expect(auth.calls).toContainEqual({ name: 'updateUser', arg: { data: { onboarded: true } } });
    expect(client.getSession()?.onboarded).toBe(true);
  });

  test('a failed first-run write still counts locally, so nobody is stranded', async () => {
    const { client, auth } = setup(authStub(session()));
    await client.ready();
    auth.updateUserError = new Error('offline');

    await expect(client.finishOnboarding()).rejects.toThrow('offline');
    expect(client.getSession()?.onboarded).toBe(true);
  });

  test('the access token is the one the pipeline will check', async () => {
    const { client } = setup(authStub(session()));
    await client.ready();
    expect(await client.accessToken()).toBe('at-1');
  });

  test('no session means no token, rather than an empty string', async () => {
    const { client } = setup();
    await client.ready();
    expect(await client.accessToken()).toBeNull();
  });

  test('signing out clears the session and the email we were waiting on', async () => {
    const { client, auth } = setup(authStub(session()));
    await client.ready();
    await client.sendMagicLink('sam@example.com');

    await client.signOut();

    expect(auth.calls.map((c) => c.name)).toContain('signOut');
    expect(client.getSession()).toBeNull();
    // Otherwise the next expired link would name whoever signed in last.
    expect(await client.completeSignIn(callbackUrl(''))).toEqual({ status: 'expired', email: null });
  });

  test('a token refresh in another tab updates the cached session', async () => {
    const { client, auth } = setup(authStub(session()));
    await client.ready();
    auth.listener?.('TOKEN_REFRESHED', session({ user: user('sam@example.com', true) }));
    expect(client.getSession()).toEqual({ email: 'sam@example.com', onboarded: true });
    auth.listener?.('SIGNED_OUT', null);
    expect(client.getSession()).toBeNull();
  });

  test('a code of the wrong shape is told so before anything else', async () => {
    const { client } = setup();
    expect(await client.redeemInviteCode('abc')).toEqual({ ok: false, reason: 'format' });
  });

  test('with no code configured, no code is accepted', async () => {
    const { client } = setup();
    // PUBLIC_INVITE_CODE is unset under test. A blank setting must not read as
    // "every code is fine".
    expect(await client.redeemInviteCode('K7Q2MX')).toEqual({ ok: false, reason: 'unknown' });
  });
});
