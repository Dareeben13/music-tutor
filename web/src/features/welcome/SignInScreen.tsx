import { useReducer, useRef, useState, type FormEvent, type RefObject } from 'react';
import { isMock } from '../../lib/auth';
import { useAuth } from '../../lib/auth/context';
import { useRouter } from '../../lib/router';
import { useReportScreenState } from '../../app/screenState';
import { checkEmail, type EmailProblem } from '../../lib/validation';
import { EmailPreview } from './EmailPreview';
import { FretboardStage } from './FretboardPreview';
import { initialSignIn, signInReducer, type CodeStatus, type SignInState } from './signInFlow';
import { RESEND_AFTER_SECONDS, resendLabel, useCountdown } from './useCountdown';
import { WelcomeLayout } from './WelcomeLayout';

const EMAIL_PROBLEMS: Record<EmailProblem, string> = {
  empty: 'Enter your email to get a sign-in link.',
  malformed: 'That doesn’t look like an email. Try something like name@example.com.',
};

const CODE_HELP: Record<CodeStatus, string> = {
  idle: 'It’s the 6 letters and numbers in your invite message.',
  ok: 'Invite accepted. Now add your email so your lessons follow you to any device.',
  format: 'Codes are 6 letters and numbers, like ABC123.',
  unknown: 'That code doesn’t match an invite. Check the message Dare sent you, or ask for a new one.',
};

const SEND_FAILED = 'We couldn’t send the email just now. Check your connection and try again.';

export function SignInScreen({ initial }: { initial?: Partial<SignInState> }) {
  const { client } = useAuth();
  const { location, navigate } = useRouter();
  const [s, dispatch] = useReducer(signInReducer, undefined, () => {
    // Dare's invite link can carry a token: /?invite=...
    const invite = new URLSearchParams(location.search).get('invite');
    return initialSignIn({ invite, ...initial });
  });
  const [busy, setBusy] = useState(false);
  const [sendError, setSendError] = useState<string | null>(null);
  const emailInput = useRef<HTMLInputElement>(null);
  const back = s.mode === 'return';

  useReportScreenState(
    s.step === 'sent'
      ? 'check-email'
      : s.step === 'expired'
        ? 'link-expired'
        : back
          ? 'welcome-back'
          : s.codeStatus === 'unknown'
            ? 'wrong-code'
            : 'invite',
  );

  const send = async (onSent: () => void) => {
    setBusy(true);
    setSendError(null);
    try {
      await client.sendMagicLink(s.email.trim(), { invite: s.invite ?? undefined });
      onSent();
    } catch {
      setSendError(SEND_FAILED);
    } finally {
      setBusy(false);
    }
  };

  const submitEmail = (e: FormEvent) => {
    e.preventDefault();
    const problem = checkEmail(s.email);
    if (problem) {
      dispatch({ type: 'email-problem', problem });
      emailInput.current?.focus();
      return;
    }
    void send(() => dispatch({ type: 'sent' }));
  };

  const submitCode = async (e: FormEvent) => {
    e.preventDefault();
    const result = await client.redeemInviteCode(s.code);
    dispatch({ type: 'code-result', result });
    if (result.ok) emailInput.current?.focus();
  };

  const changeEmail = () => {
    dispatch({ type: 'change-email' });
    setSendError(null);
  };

  const openLink = isMock(client)
    ? () => {
        const link = client.lastLink();
        if (link) navigate(link.pathname + link.search);
      }
    : undefined;

  const headerEnd =
    s.step === 'invite' ? (
      <>
        <span className="dim small">{back ? 'New here?' : 'Already in the beta?'}</span>
        <button type="button" className="button button--secondary" onClick={() => dispatch({ type: 'switch-mode' })}>
          {back ? 'Use my invite' : 'Sign in'}
        </button>
      </>
    ) : null;

  const stage =
    s.step === 'sent' ? (
      <EmailPreview mode={s.mode} onOpenLink={openLink} />
    ) : back && s.step === 'invite' ? (
      <FretboardStage
        eyebrow="Your lessons are saved"
        title="Pick up on the phrase you left."
        foot="Everything you uploaded is in your library, on any device you sign in from."
        leftHanded={false}
      />
    ) : (
      <FretboardStage
        eyebrow="How lessons look"
        title="No sheet music. Just see where each finger goes."
        foot="Every colour is a finger. Notes light up in the order you play them."
        leftHanded={false}
      />
    );

  return (
    <WelcomeLayout
      headerEnd={headerEnd}
      stage={stage}
      stageLabel={s.step === 'sent' ? 'Sign-in email preview' : 'Fretboard preview'}
    >
      {s.step === 'invite' && (
        <InviteStep
          s={s}
          back={back}
          busy={busy}
          sendError={sendError}
          emailInput={emailInput}
          onEmail={(value) => dispatch({ type: 'email', value })}
          onSubmitEmail={submitEmail}
          onOpenCode={() => dispatch({ type: 'open-code' })}
          onCode={(value) => dispatch({ type: 'code', value })}
          onSubmitCode={submitCode}
        />
      )}
      {s.step === 'sent' && (
        <SentStep
          key={`sent-${s.mode}`}
          s={s}
          busy={busy}
          sendError={sendError}
          onResend={() => void send(() => dispatch({ type: 'resent' }))}
          onChangeEmail={changeEmail}
        />
      )}
      {s.step === 'expired' && (
        <ExpiredStep
          email={s.email.trim()}
          busy={busy}
          sendError={sendError}
          onSendAgain={() => (s.email.trim() ? void send(() => dispatch({ type: 'sent' })) : changeEmail())}
          onChangeEmail={changeEmail}
        />
      )}
    </WelcomeLayout>
  );
}

type InviteProps = {
  s: SignInState;
  back: boolean;
  busy: boolean;
  sendError: string | null;
  emailInput: RefObject<HTMLInputElement | null>;
  onEmail: (v: string) => void;
  onSubmitEmail: (e: FormEvent) => void;
  onOpenCode: () => void;
  onCode: (v: string) => void;
  onSubmitCode: (e: FormEvent) => void;
};

function InviteStep({ s, back, busy, sendError, emailInput, onEmail, onSubmitEmail, onOpenCode, onCode, onSubmitCode }: InviteProps) {
  const codeOk = s.codeStatus === 'ok';
  const codeBad = s.codeStatus === 'format' || s.codeStatus === 'unknown';
  const emailError = s.emailProblem ? EMAIL_PROBLEMS[s.emailProblem] : sendError;
  const emailHelp =
    emailError ?? (back ? 'We’ll email you a link. No password to remember.' : 'No password. We email you a link that signs you in.');

  return (
    <div className="step-in" key={s.mode}>
      {!back && (
        <div className="invite-chip">
          <span className="invite-chip__avatar" aria-hidden="true">
            D
          </span>
          <span>{codeOk ? `Invite code ${s.invite} from Dare` : 'Dare invited you to the beta'}</span>
          {codeOk && (
            <svg width="16" height="16" viewBox="0 0 16 16" aria-hidden="true">
              <circle cx="8" cy="8" r="8" fill="var(--finger-1)" />
              <path d="M4.6 8.2l2.2 2.2 4.6-4.8" fill="none" stroke="#fff" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round" />
            </svg>
          )}
        </div>
      )}
      <h1 className="display">{back ? 'Welcome back.' : 'Learn any guitar part from a song you love.'}</h1>
      <p className="lede">
        {back
          ? 'Enter your email and we’ll send you a link. Your lessons are right where you left them.'
          : 'Drop in a video, pick the part, and play along on a fretboard that shows which finger goes where. No sheet music needed.'}
      </p>

      <form onSubmit={onSubmitEmail} noValidate className="email-form">
        <label htmlFor="email" className="label">
          Your email
        </label>
        <div className={`field field--email spring${emailError ? ' is-invalid' : ''}`}>
          <svg width="18" height="18" viewBox="0 0 18 18" fill="none" stroke="var(--faint)" strokeWidth="1.6" strokeLinejoin="round" aria-hidden="true">
            <rect x="2" y="3.5" width="14" height="11" rx="2.5" />
            <path d="M2.8 5l6.2 4.6L15.2 5" />
          </svg>
          <input
            ref={emailInput}
            id="email"
            type="email"
            autoComplete="email"
            inputMode="email"
            placeholder="you@example.com"
            value={s.email}
            onChange={(e) => onEmail(e.target.value)}
            aria-invalid={!!emailError}
            aria-describedby="email-help"
          />
          <button type="submit" className="button button--primary button--in-field press" disabled={busy}>
            {back ? 'Send link' : 'Email me a link'}
          </button>
        </div>
        <div id="email-help" className={`help${emailError ? ' help--error' : ''}`}>
          {emailHelp}
        </div>
      </form>

      {!back && (
        <div className="code-row">
          {!s.codeOpen ? (
            <button type="button" className="text-button" onClick={onOpenCode}>
              <svg width="16" height="16" viewBox="0 0 16 16" fill="none" stroke="currentColor" strokeWidth="1.6" strokeLinecap="round" aria-hidden="true">
                <rect x="2" y="4" width="12" height="8" rx="2" />
                <path d="M5 8h.01M8 8h.01M11 8h.01" strokeWidth="2.2" />
              </svg>
              Got an invite code instead?
            </button>
          ) : (
            <form onSubmit={onSubmitCode} noValidate>
              <label htmlFor="invite-code" className="label">
                Invite code
              </label>
              <div className="code-form">
                <div className={`field field--code spring${codeBad ? ' is-invalid' : ''}${codeOk ? ' is-valid' : ''}`}>
                  <input
                    id="invite-code"
                    className="num"
                    autoComplete="one-time-code"
                    autoCapitalize="characters"
                    spellCheck={false}
                    maxLength={7}
                    placeholder="ABC123"
                    value={s.code}
                    onChange={(e) => onCode(e.target.value)}
                    aria-invalid={codeBad}
                    aria-describedby="invite-code-help"
                    autoFocus
                  />
                </div>
                <button type="submit" className="button button--secondary button--tall press">
                  Use code
                </button>
              </div>
              <div
                id="invite-code-help"
                className={`help${codeBad ? ' help--error' : ''}${codeOk ? ' help--ok' : ''}`}
              >
                {CODE_HELP[s.codeStatus]}
              </div>
            </form>
          )}
        </div>
      )}
    </div>
  );
}

function SentStep({
  s,
  busy,
  sendError,
  onResend,
  onChangeEmail,
}: {
  s: SignInState;
  busy: boolean;
  sendError: string | null;
  onResend: () => void;
  onChangeEmail: () => void;
}) {
  const left = useCountdown(RESEND_AFTER_SECONDS, s.sendCount);
  return (
    <div className="step-in">
      <div className="icon-tile" aria-hidden="true">
        <svg width="30" height="30" viewBox="0 0 30 30" fill="none" strokeLinejoin="round">
          <rect x="3" y="6.5" width="24" height="17" rx="4" stroke="var(--text)" strokeWidth="2" />
          <path d="M4.5 9l10.5 7.5L25.5 9" stroke="var(--text)" strokeWidth="2" strokeLinecap="round" />
          <circle cx="24.5" cy="7" r="4.5" fill="var(--finger-3)" />
        </svg>
      </div>
      <h1 className="display">Check your email</h1>
      <p className="lede">
        We sent a sign-in link to <strong>{s.email.trim()}</strong>. Tap it on this device or your phone. It works once, for
        15 minutes.
      </p>
      <div className="actions">
        <button type="button" className="button button--secondary button--lg press num" onClick={onResend} disabled={left > 0 || busy}>
          {resendLabel(left)}
        </button>
        <button type="button" className="button button--ghost button--lg" onClick={onChangeEmail}>
          Use a different email
        </button>
      </div>
      <div role="status" className={`status-line${sendError ? ' help--error' : ''}`}>
        {sendError ?? (s.resent ? 'New link sent. The old one no longer works.' : '')}
      </div>
      <div className="note">
        <svg width="18" height="18" viewBox="0 0 18 18" fill="none" stroke="currentColor" strokeWidth="1.6" strokeLinecap="round" aria-hidden="true">
          <circle cx="9" cy="9" r="7" />
          <path d="M9 8.2v4.4M9 5.6h.01" strokeWidth="2" />
        </svg>
        <span>
          Nothing there after a minute? Look in Spam or Promotions. The email comes from <strong>hello@tutor.app</strong>.
        </span>
      </div>
    </div>
  );
}

function ExpiredStep({
  email,
  busy,
  sendError,
  onSendAgain,
  onChangeEmail,
}: {
  email: string;
  busy: boolean;
  sendError: string | null;
  onSendAgain: () => void;
  onChangeEmail: () => void;
}) {
  return (
    <div className="step-in">
      <div className="icon-tile" aria-hidden="true">
        <svg width="30" height="30" viewBox="0 0 30 30" fill="none" stroke="var(--text)" strokeWidth="2" strokeLinecap="round">
          <circle cx="15" cy="16" r="10" />
          <path d="M15 10.5V16l3.5 2.5M12 3.5h6" />
        </svg>
      </div>
      <h1 className="display">That link has expired</h1>
      <p className="lede">
        Sign-in links work once, for 15 minutes, so nobody else can use yours. Get a fresh one and you’re straight back in.
      </p>
      <div className="actions">
        <button type="button" className="button button--primary button--xl press" onClick={onSendAgain} disabled={busy}>
          Email me a new link
        </button>
        <button type="button" className="button button--ghost button--xl" onClick={onChangeEmail}>
          Use a different email
        </button>
      </div>
      {sendError ? (
        <p role="alert" className="help help--error">
          {sendError}
        </p>
      ) : (
        email && <p className="faint small after-actions">Sending to {email}</p>
      )}
    </div>
  );
}
