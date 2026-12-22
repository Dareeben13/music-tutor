import { normalizeCode, isCodeFormatValid } from '../validation';
import {
  CALLBACK_PATH,
  LINK_LIFETIME_MS,
  type AuthClient,
  type CodeResult,
  type Session,
  type SignInResult,
} from './types';

// A stand-in for the real magic-link provider, for development and tests.
//
// Any email works. Only the invite code in MOCK_INVITE_CODE is accepted. Each
// sendMagicLink makes a new token and retires the last one, so an old link
// reads as expired, and so does any link older than 15 minutes or carrying
// the token "expired". Nothing leaves the browser: the "email" is the link
// returned by lastLink(), which the dev email preview opens.

export const MOCK_INVITE_CODE = 'K7Q2MX';
export const EXPIRED_TOKEN = 'expired';
export const MOCK_ACCESS_TOKEN = 'mock-access-token';

type Storage = Pick<globalThis.Storage, 'getItem' | 'setItem' | 'removeItem'>;

type Pending = { token: string; email: string; sentAt: number };

const SESSION_KEY = 'tutor.mock.session';
const ONBOARDED_KEY = 'tutor.mock.onboarded';
const PENDING_KEY = 'tutor.mock.pending';

export type MockAuthOptions = {
  storage: Storage;
  now?: () => number;
  origin?: string;
};

export class MockAuthClient implements AuthClient {
  private storage: Storage;
  private now: () => number;
  private origin: string;
  private counter = 0;

  constructor({ storage, now = Date.now, origin = 'http://localhost:3000' }: MockAuthOptions) {
    this.storage = storage;
    this.now = now;
    this.origin = origin;
  }

  // Kept in storage so the link still works after a reload or in a new tab.
  private get pending(): Pending | null {
    const raw = this.storage.getItem(PENDING_KEY);
    if (!raw) return null;
    try {
      return JSON.parse(raw) as Pending;
    } catch {
      return null;
    }
  }

  private set pending(p: Pending | null) {
    if (p) this.storage.setItem(PENDING_KEY, JSON.stringify(p));
    else this.storage.removeItem(PENDING_KEY);
  }

  // Nothing to wait for: the session is already in storage.
  async ready(): Promise<void> {}

  async sendMagicLink(email: string): Promise<void> {
    this.counter += 1;
    this.pending = {
      token: `mock-${this.now().toString(36)}-${this.counter}`,
      email: email.trim(),
      sentAt: this.now(),
    };
  }

  /** The link in the most recent "email", or null if none was sent. */
  lastLink(): URL | null {
    const p = this.pending;
    return p ? this.linkFor(p.token) : null;
  }

  linkFor(token: string): URL {
    const url = new URL(CALLBACK_PATH, this.origin);
    url.searchParams.set('token', token);
    return url;
  }

  async redeemInviteCode(raw: string): Promise<CodeResult> {
    const code = normalizeCode(raw);
    if (!isCodeFormatValid(code)) return { ok: false, reason: 'format' };
    if (code !== MOCK_INVITE_CODE) return { ok: false, reason: 'unknown' };
    return { ok: true, code };
  }

  async completeSignIn(url: URL): Promise<SignInResult> {
    const token = url.searchParams.get('token');
    const p = this.pending;
    const email = p?.email ?? null;
    if (!token || token === EXPIRED_TOKEN || !p || token !== p.token) {
      return { status: 'expired', email };
    }
    if (this.now() - p.sentAt > LINK_LIFETIME_MS) {
      return { status: 'expired', email };
    }
    this.pending = null; // works once
    const session: Session = { email: p.email, onboarded: this.isOnboarded(p.email) };
    this.storage.setItem(SESSION_KEY, JSON.stringify(session));
    return { status: 'signed-in', session };
  }

  async finishOnboarding(): Promise<void> {
    const s = this.getSession();
    if (!s) return;
    const done = this.onboardedList();
    if (!done.includes(s.email)) done.push(s.email);
    this.storage.setItem(ONBOARDED_KEY, JSON.stringify(done));
    this.storage.setItem(SESSION_KEY, JSON.stringify({ ...s, onboarded: true }));
  }

  getSession(): Session | null {
    const raw = this.storage.getItem(SESSION_KEY);
    if (!raw) return null;
    try {
      return JSON.parse(raw) as Session;
    } catch {
      return null;
    }
  }

  /**
   * A stand-in bearer token. The pipeline rejects it, which is the point: a
   * mock sign-in should not look to the caller like it can reach the API.
   */
  async accessToken(): Promise<string | null> {
    return this.getSession() ? MOCK_ACCESS_TOKEN : null;
  }

  async signOut(): Promise<void> {
    this.storage.removeItem(SESSION_KEY);
  }

  /** Dev only: sign in directly, skipping the email. */
  devSignIn(email: string, onboarded: boolean) {
    this.storage.setItem(SESSION_KEY, JSON.stringify({ email, onboarded }));
  }

  private onboardedList(): string[] {
    try {
      return JSON.parse(this.storage.getItem(ONBOARDED_KEY) ?? '[]') as string[];
    } catch {
      return [];
    }
  }

  private isOnboarded(email: string) {
    return this.onboardedList().includes(email);
  }
}
