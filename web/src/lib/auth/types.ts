// The sign-in screens talk only to this interface. The mock in ./mock.ts backs
// it today; a Supabase magic-link client can replace it without touching the
// screens (signInWithOtp for sendMagicLink, the redirect URL for
// completeSignIn, an edge function for redeemInviteCode).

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
  /** Emails a one-time sign-in link. Resolves once the email is on its way. */
  sendMagicLink(email: string, options?: SendOptions): Promise<void>;
  /** Checks an invite code typed by hand. */
  redeemInviteCode(code: string): Promise<CodeResult>;
  /** Finishes sign-in from the URL the email link opened. */
  completeSignIn(url: URL): Promise<SignInResult>;
  /** Marks first run as done for the signed-in person. */
  finishOnboarding(): Promise<void>;
  getSession(): Session | null;
  signOut(): Promise<void>;
}

/** Path the email link opens. A real provider redirects here too. */
export const CALLBACK_PATH = '/auth/callback';

/** Sign-in links work once, for 15 minutes. The screens quote this. */
export const LINK_LIFETIME_MS = 15 * 60 * 1000;
