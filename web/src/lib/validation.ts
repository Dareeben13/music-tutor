// Field rules for the sign-in screens. The copy lives with the screens.

const EMAIL_RE = /^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/;

export type EmailProblem = 'empty' | 'malformed';

export function checkEmail(raw: string): EmailProblem | null {
  const email = raw.trim();
  if (!email) return 'empty';
  if (!EMAIL_RE.test(email)) return 'malformed';
  return null;
}

/** Invite codes are 6 letters and numbers. People type spaces, dashes and lower case. */
export const CODE_LENGTH = 6;

export function normalizeCode(raw: string): string {
  return raw.toUpperCase().replace(/[^A-Z0-9]/g, '');
}

export function isCodeFormatValid(code: string): boolean {
  return code.length === CODE_LENGTH;
}
