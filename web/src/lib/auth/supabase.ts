import type { Session as SupabaseSession, SupabaseClient } from '@supabase/supabase-js';
import { getSupabase } from '../supabase';
import { isCodeFormatValid, normalizeCode } from '../validation';
import {
  CALLBACK_PATH,
  type AuthClient,
  type CodeResult,
  type SendOptions,
  type Session,
  type SignInResult,
} from './types';

// Real magic-link sign-in, on Supabase Auth.
//
// Supabase emails the link, verifies the one-time token, and redirects to
// CALLBACK_PATH carrying the tokens in the URL fragment. completeSignIn reads
// them, hands them to the SDK, and wipes the fragment. Everything after that is
// the SDK's stored session, which is also where the pipeline's bearer token
// comes from.
//
// The onboarded flag lives in the account's user metadata rather than in this
// browser, so somebody who signs in on their phone is not asked their level a
// second time.

/** The email we last sent a link to, so "that link has expired" can name it. */
const PENDING_EMAIL_KEY = 'tutor.auth.pending-email';

type Storage = Pick<globalThis.Storage, 'getItem' | 'setItem' | 'removeItem'>;

export type SupabaseAuthOptions = {
  client?: SupabaseClient;
  storage?: Storage;
  origin?: string;
  /** Used to take the tokens back out of the address bar. */
  history?: Pick<globalThis.History, 'replaceState'>;
};

export class SupabaseAuthClient implements AuthClient {
  private supabase: SupabaseClient;
  private storage: Storage;
  private origin: string;
  private history: Pick<globalThis.History, 'replaceState'>;
  private cached: Session | null = null;
  private hydrated: Promise<void>;

  constructor(options: SupabaseAuthOptions = {}) {
    this.supabase = options.client ?? getSupabase();
    this.storage = options.storage ?? window.localStorage;
    this.origin = options.origin ?? window.location.origin;
    this.history = options.history ?? window.history;

    this.hydrated = this.supabase.auth.getSession().then(({ data }) => {
      this.cached = toSession(data.session);
    });

    // Keeps the cached session current through a token refresh or a sign-out in
    // another tab. React is not subscribed to this: the provider re-reads on
    // refresh(), the same as it does with the mock. Nothing the app shows
    // depends on a token refresh, so there is nothing to re-render for.
    this.supabase.auth.onAuthStateChange((_event, session) => {
      this.cached = toSession(session);
    });
  }

  ready(): Promise<void> {
    return this.hydrated;
  }

  async sendMagicLink(email: string, options: SendOptions = {}): Promise<void> {
    const address = email.trim();
    const { error } = await this.supabase.auth.signInWithOtp({
      email: address,
      options: {
        emailRedirectTo: new URL(CALLBACK_PATH, this.origin).toString(),
        // Recorded on the account so we can tell later which invite brought
        // somebody in. It is not a check: see redeemInviteCode.
        ...(options.invite ? { data: { invite: options.invite } } : {}),
      },
    });
    // The sign-in screen catches this and offers to try again.
    if (error) throw error;
    this.storage.setItem(PENDING_EMAIL_KEY, address);
  }

  /**
   * Checks the beta invite code.
   *
   * This is a speed bump, not a gate. The app is a static bundle, so the code
   * is readable by anyone who opens it. What actually keeps strangers out is
   * Supabase's own signup setting plus the fact that signing in needs an email
   * you can read. The code is here because the invite screen asks for one.
   */
  async redeemInviteCode(raw: string): Promise<CodeResult> {
    const code = normalizeCode(raw);
    if (!isCodeFormatValid(code)) return { ok: false, reason: 'format' };
    const expected = normalizeCode(import.meta.env.PUBLIC_INVITE_CODE ?? '');
    // No code configured means no code is right, rather than every code being
    // right. A blank env var should not open the door.
    if (!expected || code !== expected) return { ok: false, reason: 'unknown' };
    return { ok: true, code };
  }

  async completeSignIn(url: URL): Promise<SignInResult> {
    const email = this.pendingEmail();
    const params = new URLSearchParams(url.hash.replace(/^#/, ''));
    const accessToken = params.get('access_token');
    const refreshToken = params.get('refresh_token');

    // No tokens means either a used or expired link, which Supabase sends back
    // as error_code=otp_expired, or somebody opening /auth/callback by hand.
    // Both get the same screen: here is a fresh link.
    if (!accessToken || !refreshToken) return { status: 'expired', email };

    // Out of the address bar before anything can await, so a shared screen or a
    // bookmarked URL does not carry a live token.
    this.scrub(url);

    const { data, error } = await this.supabase.auth.setSession({
      access_token: accessToken,
      refresh_token: refreshToken,
    });
    const session = toSession(data?.session ?? null);
    if (error || !session) return { status: 'expired', email };

    this.storage.removeItem(PENDING_EMAIL_KEY);
    this.cached = session;
    return { status: 'signed-in', session };
  }

  async finishOnboarding(): Promise<void> {
    if (!this.cached) return;
    // Set here first. If the write fails, the person still reaches the Library
    // instead of being held on a screen they have finished; the worst of it is
    // being asked their level once more on their next sign-in.
    this.cached = { ...this.cached, onboarded: true };
    const { error } = await this.supabase.auth.updateUser({ data: { onboarded: true } });
    if (error) throw error;
  }

  getSession(): Session | null {
    return this.cached;
  }

  async accessToken(): Promise<string | null> {
    // getSession refreshes an expired token before handing it back.
    const { data } = await this.supabase.auth.getSession();
    return data.session?.access_token ?? null;
  }

  async signOut(): Promise<void> {
    this.cached = null;
    this.storage.removeItem(PENDING_EMAIL_KEY);
    await this.supabase.auth.signOut();
  }

  private pendingEmail(): string | null {
    return this.storage.getItem(PENDING_EMAIL_KEY);
  }

  private scrub(url: URL) {
    try {
      this.history.replaceState(null, '', url.pathname + url.search);
    } catch {
      // Not worth failing a sign-in over.
    }
  }
}

function toSession(session: SupabaseSession | null): Session | null {
  if (!session?.user) return null;
  return { email: session.user.email ?? '', onboarded: session.user.user_metadata?.onboarded === true };
}
