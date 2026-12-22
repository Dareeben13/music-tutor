// The sign-in screens talk only to this interface. Two clients implement it:
// SupabaseAuthClient in ./supabase.ts for real magic-link sign-in, and
// MockAuthClient in ./mock.ts for the design board and the tests.

export type Session = {
  email: string;
  /** True once the person has finished first run (level and left-handed). */
  onboarded: boolean;
};

export type CodeResult =
  | { ok: true; code: string }
  | { ok: false; reason: 'format' | 'unknown' };

export type SignInResult =
  | { status: 'signed-in'; session: Session }
  | { status: 'expired'; email: string | null };

export type SendOptions = {
  /** A redeemed invite code or the token from Dare's invite link, if any. */
  invite?: string;
};

export interface AuthClient {
  /**
   * Resolves once any stored session has been read, so the first render already
   * knows who is signed in. Without it a signed-in person landing on /library
   * is bounced to the sign-in screen and then back, because resolveRoute sees a
   * null session. Call it before mounting the app.
   */
  ready(): Promise<void>;
  /** Emails a one-time sign-in link. Resolves once the email is on its way. */
  sendMagicLink(email: string, options?: SendOptions): Promise<void>;
  /** Checks an invite code typed by hand. */
  redeemInviteCode(code: string): Promise<CodeResult>;
  /** Finishes sign-in from the URL the email link opened. */
  completeSignIn(url: URL): Promise<SignInResult>;
  /** Marks first run as done for the signed-in person. */
  finishOnboarding(): Promise<void>;
  getSession(): Session | null;
  /**
   * A bearer token the pipeline will accept, refreshed if it had expired, or
   * null when nobody is signed in. Every call to the Modal API needs one.
   */
  accessToken(): Promise<string | null>;
  signOut(): Promise<void>;
}

/** Path the email link opens. A real provider redirects here too. */
export const CALLBACK_PATH = '/auth/callback';

/** Sign-in links work once, for 15 minutes. The screens quote this. */
export const LINK_LIFETIME_MS = 15 * 60 * 1000;
