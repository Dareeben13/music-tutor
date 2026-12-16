import type { SignInMode } from './signInFlow';

type Props = {
  mode: SignInMode;
  /** Opens the link, when there is one to open (the mock auth client only). */
  onOpenLink?: () => void;
};

// What the sign-in email looks like, so people know what to look for. With the
// mock client nothing is sent, and the button in the preview opens the link.

export function EmailPreview({ mode, onOpenLink }: Props) {
  const back = mode === 'return';
  return (
    <div className="email-preview step-in">
      <div className="eyebrow">What to look for in your inbox</div>
      <article className="email-preview__card" aria-label="Sign-in email">
        <div className="email-preview__head">
          <svg className="email-preview__avatar" width="36" height="36" viewBox="0 0 22 22" aria-hidden="true">
            <circle cx="5" cy="5" r="5" fill="var(--finger-1)" />
            <circle cx="17" cy="5" r="5" fill="var(--finger-2)" />
            <circle cx="5" cy="17" r="5" fill="var(--finger-3)" />
            <circle cx="17" cy="17" r="5" fill="var(--finger-4)" />
          </svg>
          <div className="email-preview__meta">
            <div>
              <strong>Tutor</strong> <span className="faint">hello@tutor.app</span>
            </div>
            <div className="email-preview__subject">{back ? 'Your sign-in link' : 'Your invite to Tutor is ready'}</div>
          </div>
          <span className="faint small">now</span>
        </div>
        <div className="email-preview__body">
          <div className="email-preview__title">{back ? 'Welcome back' : 'You’re in the beta'}</div>
          <p className="dim">
            {back
              ? 'Tap below to sign in. Your lessons and progress are waiting.'
              : 'Tap below to sign in and set up your first lesson. It takes about a minute.'}
          </p>
          {onOpenLink ? (
            <button type="button" className="button button--primary button--block press" onClick={onOpenLink}>
              Sign in to Tutor
            </button>
          ) : (
            <div className="button button--primary button--block" aria-hidden="true">
              Sign in to Tutor
            </div>
          )}
          <p className="faint small">
            This link works once and expires in 15 minutes. If you didn’t ask for it, you can ignore this email.
          </p>
        </div>
      </article>
      {onOpenLink && <div className="faint email-preview__note">Mock sign-in: no email is sent. Tap the button in the email to carry on.</div>}
    </div>
  );
}
