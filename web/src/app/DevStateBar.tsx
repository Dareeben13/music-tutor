import { EXPIRED_TOKEN, MOCK_INVITE_CODE, isMock } from '../lib/auth';
import { useAuth } from '../lib/auth/context';
import { useRouter } from '../lib/router';
import type { SignInState } from '../features/welcome/signInFlow';
import type { FirstRunStep } from '../features/welcome/FirstRunScreen';
import { CALLBACK_PATH } from '../lib/auth/types';
import { PATHS } from './routes';
import { useScreenState, type ScreenState } from './screenState';

// Development only: jump straight to any sign-in or first-run state, like the
// "Jump to a state" bar on the design board. Needs the mock auth client.

export type DevState = { signIn?: Partial<SignInState>; firstRun?: FirstRunStep };

const SAMPLE_EMAIL = 'sam@example.com';

export function DevStateBar() {
  const { client, refresh } = useAuth();
  const { navigate } = useRouter();
  const current = useScreenState();
  if (!isMock(client)) return null;

  const signedOut = async (path: string, state?: DevState) => {
    await client.signOut();
    refresh();
    navigate(path, { state });
  };

  const signedIn = (onboarded: boolean, path: string, state?: DevState) => {
    client.devSignIn(SAMPLE_EMAIL, onboarded);
    refresh();
    navigate(path, { state });
  };

  const jumps: [string, () => void, ScreenState][] = [
    ['Invite', () => void signedOut(PATHS.signIn, { signIn: {} }), 'invite'],
    [
      'Wrong code',
      () =>
        void signedOut(PATHS.signIn, {
          signIn: { email: SAMPLE_EMAIL, codeOpen: true, code: 'K7Q2NX', codeStatus: 'unknown' },
        }),
      'wrong-code',
    ],
    [
      'Check email',
      () => {
        void client.signOut().then(async () => {
          await client.sendMagicLink(SAMPLE_EMAIL);
          refresh();
          navigate(PATHS.signIn, { state: { signIn: { step: 'sent', email: SAMPLE_EMAIL, sendCount: 1 } } });
        });
      },
      'check-email',
    ],
    [
      'Link expired',
      () => {
        // Send first so the expired screen knows whose link it was.
        void client.sendMagicLink(SAMPLE_EMAIL).then(() => signedOut(`${CALLBACK_PATH}?token=${EXPIRED_TOKEN}`));
      },
      'link-expired',
    ],
    ['Your level', () => signedIn(false, PATHS.firstRun, { firstRun: 'level' }), 'level'],
    ['Ready to upload', () => signedIn(false, PATHS.firstRun, { firstRun: 'ready' }), 'ready'],
    ['Welcome back', () => void signedOut(PATHS.signIn, { signIn: { mode: 'return', email: SAMPLE_EMAIL } }), 'welcome-back'],
    ['Library', () => signedIn(true, PATHS.library), 'library'],
  ];

  return (
    <nav className="dev-bar" aria-label="Development: jump to a state">
      <span className="dev-bar__label">Jump to a state</span>
      {jumps.map(([label, go, state]) => (
        <button key={label} type="button" aria-current={state === current ? 'step' : undefined} onClick={go}>
          {label}
        </button>
      ))}
      <span className="dev-bar__hint">Mock invite code: {MOCK_INVITE_CODE}</span>
    </nav>
  );
}
