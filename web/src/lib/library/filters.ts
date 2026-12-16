import type { Lesson, LessonStatus } from './types';

// The Library's filter chips, as on the board. "In progress" holds lessons
// being learnt and clips still processing; "Waiting on you" holds clips whose
// parts are ready to pick.

export type Filter = 'all' | 'in-progress' | 'waiting' | 'cleared';

export const FILTERS: { key: Filter; label: string }[] = [
  { key: 'all', label: 'All' },
  { key: 'in-progress', label: 'In progress' },
  { key: 'waiting', label: 'Waiting on you' },
  { key: 'cleared', label: 'Cleared' },
];

const FILTER_OF: Record<LessonStatus, Exclude<Filter, 'all'>> = {
  'in-progress': 'in-progress',
  processing: 'in-progress',
  ready: 'waiting',
  cleared: 'cleared',
};

export function inFilter(lesson: Lesson, filter: Filter): boolean {
  return filter === 'all' || FILTER_OF[lesson.status] === filter;
}

export function filterCounts(lessons: Lesson[]): Record<Filter, number> {
  const counts: Record<Filter, number> = { all: lessons.length, 'in-progress': 0, waiting: 0, cleared: 0 };
  for (const l of lessons) counts[FILTER_OF[l.status]] += 1;
  return counts;
}

// Card order: lessons being learnt first, then parts to pick, then clips still
// processing, then cleared ones. Within each, the most recent first.
const ORDER: Record<LessonStatus, number> = { 'in-progress': 0, ready: 1, processing: 2, cleared: 3 };

export function lastActivity(lesson: Lesson): number {
  switch (lesson.status) {
    case 'in-progress':
      return Date.parse(lesson.practisedAt);
    case 'cleared':
      return Date.parse(lesson.clearedAt);
    default:
      return Date.parse(lesson.uploadedAt);
  }
}

export function sortLessons(lessons: Lesson[]): Lesson[] {
  return [...lessons].sort((a, b) => ORDER[a.status] - ORDER[b.status] || lastActivity(b) - lastActivity(a));
}

export function visibleLessons(lessons: Lesson[], filter: Filter): Lesson[] {
  return sortLessons(lessons.filter((l) => inFilter(l, filter)));
}
