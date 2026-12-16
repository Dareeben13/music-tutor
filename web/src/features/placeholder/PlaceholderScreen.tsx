import { PATHS } from '../../app/routes';
import { useReportScreenState } from '../../app/screenState';
import { useAuth } from '../../lib/auth/context';
import { readPreferences } from '../../lib/preferences';
import { levelName } from '../../lib/levels';
import { Link, useRouter } from '../../lib/router';
import { Logo } from '../welcome/WelcomeLayout';

// Stand-ins for screens other tickets build: the Library (DAR-21), upload
// (DAR-6) and the sample lesson. They exist so sign-in has somewhere real to
// land and can be checked end to end.

const COPY = {
  library: {
    title: 'Your lessons',
    body: 'Nothing here yet. Add your first clip and its lesson shows up here.',
    note: 'Placeholder for the Lessons library.',
  },
  upload: {
    title: 'Drop in a clip',
    body: 'A video or song with guitar in it, 30 seconds to 5 minutes.',
    note: 'Placeholder for Home and upload (DAR-6).',
  },
  sample: {
    title: 'Sample song',
    body: 'A short lesson to try before you upload anything.',
    note: 'Placeholder for the sample lesson.',
  },
} as const;

export function PlaceholderScreen({ screen }: { screen: keyof typeof COPY }) {
  const { client, session, refresh } = useAuth();
  const { navigate } = useRouter();
  const prefs = readPreferences();
  const c = COPY[screen];
  useReportScreenState(screen === 'library' ? 'library' : null);

  const signOut = async () => {
    await client.signOut();
    refresh();
    navigate(PATHS.signIn);
  };

  return (
    <div className="welcome">
      <header className="welcome__header">
        <Logo />
        <nav className="welcome__header-end" aria-label="Main">
          <Link to={PATHS.upload} className="button button--ghost">
            Add a clip
          </Link>
          <Link to={PATHS.library} className="button button--ghost" aria-current={screen === 'library' ? 'page' : undefined}>
            Library
          </Link>
          <button type="button" className="button button--secondary" onClick={() => void signOut()}>
            Sign out
          </button>
        </nav>
      </header>
      <main className="placeholder">
        <div className="placeholder__card step-in">
          <h1 className="display display--sm">{c.title}</h1>
          <p className="lede lede--sm">{c.body}</p>
          {screen === 'library' && (
            <Link to={PATHS.upload} className="button button--primary button--xl press">
              Add your first clip
            </Link>
          )}
          <p className="faint small after-actions">
            {c.note} Signed in as {session?.email}. {levelName(prefs.level)}
            {prefs.leftHanded ? ', left-handed' : ''}.
          </p>
        </div>
      </main>
    </div>
  );
}
