import { PATHS } from '../../app/routes';
import { useAuth } from '../../lib/auth/context';
import { useLesson } from '../../lib/library/context';
import { readPreferences } from '../../lib/preferences';
import { levelName } from '../../lib/levels';
import { Link } from '../../lib/router';
import { AppHeader } from '../shell/AppHeader';

// A stand-in for the sample lesson, which no ticket has built yet. It exists
// so first run's "Try a sample song first" has somewhere real to land.

const COPY = {
  sample: {
    title: 'Sample song',
    body: 'A short lesson to try before you upload anything.',
    note: 'Placeholder for the sample lesson.',
  },
} as const;

export type PlaceholderKind = keyof typeof COPY;

export function PlaceholderScreen({ screen, lessonId }: { screen: PlaceholderKind; lessonId?: string }) {
  const { session } = useAuth();
  const prefs = readPreferences();
  const c = COPY[screen];

  return (
    <div className="app">
      <AppHeader />
      <main className="placeholder">
        <div className="placeholder__card step-in">
          {lessonId !== undefined && <LessonName id={lessonId} />}
          <h1 className="display display--sm">{c.title}</h1>
          <p className="lede lede--sm">{c.body}</p>
          {lessonId !== undefined && (
            <Link to={PATHS.library} className="button button--secondary button--lg press">
              Back to your lessons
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

function LessonName({ id }: { id: string }) {
  const lesson = useLesson(id);
  if (lesson === undefined) return null;
  return <p className="eyebrow">{lesson ? lesson.title : 'No lesson with that link'}</p>;
}
