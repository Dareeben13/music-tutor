import { PATHS } from '../../app/routes';
import { useAuth } from '../../lib/auth/context';
import { useLesson } from '../../lib/library/context';
import { readPreferences } from '../../lib/preferences';
import { levelName } from '../../lib/levels';
import { Link } from '../../lib/router';
import { AppHeader } from '../shell/AppHeader';

// Stand-ins for screens other tickets build: upload (DAR-6), the sample
// lesson, processing (DAR-7, DAR-12), the part picker (DAR-8) and the lesson
// player (DAR-13). They exist so sign-in and the Library have somewhere real
// to land and can be checked end to end.

const COPY = {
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
  lesson: {
    title: 'Lesson',
    body: 'The phrase you left off on, on the fretboard.',
    note: 'Placeholder for the lesson player (DAR-13).',
  },
  parts: {
    title: 'Which part do you want to learn?',
    body: 'Each part the clip was split into, with a Listen button.',
    note: 'Placeholder for the part picker (DAR-8).',
  },
  processing: {
    title: 'Splitting your clip',
    body: 'Each stage ticks off as it finishes. You can leave, we’ll keep going.',
    note: 'Placeholder for Processing (DAR-7, DAR-12).',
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
