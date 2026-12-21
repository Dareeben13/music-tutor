import { PATHS } from '../../app/routes';
import { Link } from '../../lib/router';
import { AppHeader } from '../shell/AppHeader';

/** A processing or picker link for a clip this learner doesn't have. */
export function NoJob() {
  return (
    <div className="app">
      <AppHeader />
      <main className="placeholder">
        <div className="placeholder__card step-in">
          <h1 className="display display--sm">We can’t find that clip</h1>
          <p className="lede lede--sm">It may belong to another account, or the link is incomplete. Your clips are all in the Library.</p>
          <Link to={PATHS.library} className="button button--secondary button--lg press">
            Back to your lessons
          </Link>
        </div>
      </main>
    </div>
  );
}
