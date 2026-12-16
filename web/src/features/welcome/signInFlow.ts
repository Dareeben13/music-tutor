import type { CodeResult } from '../../lib/auth/types';
import type { EmailProblem } from '../../lib/validation';

// State for the sign-in side of the flow: invite landing, check your email,
// link expired, and the returning "Welcome back" variant. Side effects (sending
// the email, checking the code) happen in the screen; this only records what
// came back, so every transition is testable on its own.

export type SignInStep = 'invite' | 'sent' | 'expired';

/** invite: a new tester arriving from Dare's invite. return: "Welcome back". */
export type SignInMode = 'invite' | 'return';

export type CodeStatus = 'idle' | 'ok' | 'format' | 'unknown';

export type SignInState = {
  step: SignInStep;
  mode: SignInMode;
  email: string;
  emailProblem: EmailProblem | null;
  codeOpen: boolean;
  code: string;
  codeStatus: CodeStatus;
  /** The redeemed code, or the token from the invite link. Sent with the email. */
  invite: string | null;
  /** Set after a resend, to say the old link no longer works. */
  resent: boolean;
  /** Bumps on every send, so the resend countdown restarts. */
  sendCount: number;
};

export type SignInAction =
  | { type: 'email'; value: string }
  | { type: 'email-problem'; problem: EmailProblem }
  | { type: 'sent' }
  | { type: 'resent' }
  | { type: 'change-email' }
  | { type: 'open-code' }
  | { type: 'code'; value: string }
  | { type: 'code-result'; result: CodeResult }
  | { type: 'switch-mode' }
  | { type: 'expired'; email: string | null };

export function initialSignIn(overrides: Partial<SignInState> = {}): SignInState {
  return {
    step: 'invite',
    mode: 'invite',
    email: '',
    emailProblem: null,
    codeOpen: false,
    code: '',
    codeStatus: 'idle',
    invite: null,
    resent: false,
    sendCount: 0,
    ...overrides,
  };
}

export function signInReducer(s: SignInState, a: SignInAction): SignInState {
  switch (a.type) {
    case 'email':
      return { ...s, email: a.value, emailProblem: null };
    case 'email-problem':
      return { ...s, emailProblem: a.problem };
    case 'sent':
      return { ...s, step: 'sent', emailProblem: null, resent: false, sendCount: s.sendCount + 1 };
    case 'resent':
      return { ...s, resent: true, sendCount: s.sendCount + 1 };
    case 'change-email':
      return { ...s, step: 'invite', emailProblem: null, resent: false };
    case 'open-code':
      return { ...s, codeOpen: true };
    case 'code':
      // Editing after a wrong code clears the error; an accepted code stays accepted.
      return { ...s, code: a.value, codeStatus: s.codeStatus === 'ok' ? 'ok' : 'idle' };
    case 'code-result':
      return a.result.ok
        ? { ...s, codeStatus: 'ok', invite: a.result.code }
        : { ...s, codeStatus: a.result.reason };
    case 'switch-mode':
      return {
        ...initialSignIn({ email: s.email, invite: s.invite }),
        mode: s.mode === 'invite' ? 'return' : 'invite',
      };
    case 'expired':
      return { ...s, step: 'expired', email: a.email ?? s.email, resent: false };
  }
}
