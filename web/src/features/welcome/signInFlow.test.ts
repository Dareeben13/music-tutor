import { describe, expect, test } from '@rstest/core';
import { initialSignIn, signInReducer, type SignInAction, type SignInState } from './signInFlow';

const run = (actions: SignInAction[], from: SignInState = initialSignIn()) => actions.reduce(signInReducer, from);

describe('signInReducer', () => {
  test('sending moves to Check your email and starts a countdown', () => {
    const s = run([{ type: 'email', value: 'sam@example.com' }, { type: 'sent' }]);
    expect(s.step).toBe('sent');
    expect(s.sendCount).toBe(1);
    expect(s.resent).toBe(false);
  });

  test('a resend restarts the countdown and says the old link is dead', () => {
    const s = run([{ type: 'sent' }, { type: 'resent' }]);
    expect(s.sendCount).toBe(2);
    expect(s.resent).toBe(true);
  });

  test('typing clears an email problem', () => {
    const s = run([{ type: 'email-problem', problem: 'malformed' }, { type: 'email', value: 's' }]);
    expect(s.emailProblem).toBeNull();
  });

  test('a wrong code shows its error until the code is edited', () => {
    const wrong = run([
      { type: 'open-code' },
      { type: 'code', value: 'K7Q2NX' },
      { type: 'code-result', result: { ok: false, reason: 'unknown' } },
    ]);
    expect(wrong.codeStatus).toBe('unknown');
    expect(wrong.invite).toBeNull();
    expect(signInReducer(wrong, { type: 'code', value: 'K7Q2N' }).codeStatus).toBe('idle');
  });

  test('an accepted code is kept as the invite and stays accepted', () => {
    const ok = run([{ type: 'code-result', result: { ok: true, code: 'K7Q2MX' } }]);
    expect(ok.invite).toBe('K7Q2MX');
    expect(signInReducer(ok, { type: 'code', value: 'x' }).codeStatus).toBe('ok');
  });

  test('switching to Welcome back keeps the email and resets the rest', () => {
    const s = run([
      { type: 'email', value: 'sam@example.com' },
      { type: 'open-code' },
      { type: 'switch-mode' },
    ]);
    expect(s).toMatchObject({ mode: 'return', step: 'invite', email: 'sam@example.com', codeOpen: false });
    expect(signInReducer(s, { type: 'switch-mode' }).mode).toBe('invite');
  });

  test('an expired link remembers who it was for', () => {
    expect(run([{ type: 'expired', email: 'sam@example.com' }])).toMatchObject({ step: 'expired', email: 'sam@example.com' });
    expect(run([{ type: 'expired', email: null }], initialSignIn({ email: 'kept@example.com' })).email).toBe('kept@example.com');
  });

  test('Use a different email goes back to the form', () => {
    expect(run([{ type: 'sent' }, { type: 'change-email' }]).step).toBe('invite');
  });
});
