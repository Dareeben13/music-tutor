import { useState } from 'react';
import { PATHS } from '../../app/routes';
import { useReportScreenState, type ScreenState } from '../../app/screenState';
import { useLessons } from '../../lib/library/context';
import { FILTERS, filterCounts, visibleLessons, type Filter } from '../../lib/library/filters';
import { Link } from '../../lib/router';
import { AppHeader } from '../shell/AppHeader';
import { LessonCard } from './LessonCard';

// "Your lessons": every clip the learner has uploaded, with its progress.
// Built from the "Lessons library" board, Cream theme.

type Props = {
  /** Which dev-bar state this is, so the bar can highlight it. */
  devState?: ScreenState;
  initialFilter?: Filter;
};

export function LibraryScreen({ devState, initialFilter = 'all' }: Props) {
  const lessons = useLessons();
  const [filter, setFilter] = useState<Filter>(initialFilter);
  const [now] = useState(() => Date.now());
  const isEmpty = lessons.status === 'ready' && lessons.lessons.length === 0;
  useReportScreenState(devState ?? (isEmpty ? 'library-empty' : 'library'));

  return (
    <div className="app">
      <AppHeader />
      <main className="library">
        <div className="library__top">
          <div className="library__intro">
            <h1 className="library__title">Your lessons</h1>
            <p className="library__lede">
              Everything you upload stays here. Open any lesson and you’re back on the phrase you left.
            </p>
          </div>
          <Link to={PATHS.upload} className="button button--primary button--lg library__upload press">
            <svg width="16" height="16" viewBox="0 0 16 16" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" aria-hidden="true">
              <path d="M8 3v10M3 8h10" />
            </svg>
            Upload a clip
          </Link>
        </div>

        {lessons.status === 'error' && (
          <p className="library__note" role="alert">
            We couldn’t load your lessons.{' '}
            <button type="button" className="library__retry" onClick={lessons.retry}>
              Try again
            </button>
          </p>
        )}

        {isEmpty && (
          <p className="library__note">Nothing here yet. Upload a clip and its lesson will wait for you here.</p>
        )}

        {lessons.status === 'ready' && !isEmpty && (
          <LessonList lessons={lessons.lessons} filter={filter} onFilter={setFilter} now={now} />
        )}
      </main>
    </div>
  );
}

function LessonList({
  lessons,
  filter,
  onFilter,
  now,
}: {
  lessons: Parameters<typeof visibleLessons>[0];
  filter: Filter;
  onFilter: (f: Filter) => void;
  now: number;
}) {
  const counts = filterCounts(lessons);
  const shown = visibleLessons(lessons, filter);
  return (
    <>
      <div className="segmented library__filters" role="group" aria-label="Show">
        {FILTERS.map(({ key, label }) => (
          <button
            key={key}
            type="button"
            className="segmented__option"
            aria-pressed={filter === key}
            data-filter={key}
            onClick={() => onFilter(key)}
          >
            {label}{' '}
            <span className="count num">{counts[key]}</span>
          </button>
        ))}
      </div>

      {shown.length > 0 && (
        <div className="library__grid">
          {shown.map((l) => (
            <LessonCard key={l.id} lesson={l} now={now} />
          ))}
        </div>
      )}
      {shown.length === 0 && <p className="library__note">Nothing here yet. Lessons move here as you clear them.</p>}
    </>
  );
}
