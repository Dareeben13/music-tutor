// Plain-words times for the Library cards: "yesterday", "3 days ago",
// "Dec 2". All in the learner's local time.

const MINUTE = 60_000;
const HOUR = 60 * MINUTE;

function startOfDay(t: number): number {
  const d = new Date(t);
  d.setHours(0, 0, 0, 0);
  return d.getTime();
}

/** Whole calendar days between two times, counted at local midnight. */
export function daysBetween(from: number, to: number): number {
  return Math.round((startOfDay(to) - startOfDay(from)) / (24 * HOUR));
}

/** "today", "yesterday", "3 days ago", then a date such as "Dec 2" after a week. */
export function relativeDay(iso: string, now: number): string {
  const t = Date.parse(iso);
  const days = daysBetween(t, now);
  if (days <= 0) return 'today';
  if (days === 1) return 'yesterday';
  if (days < 7) return `${days} days ago`;
  return shortDate(t, now);
}

/** Like relativeDay, but to the minute within the last hour, and the hour within the day. */
export function relativeTime(iso: string, now: number): string {
  const t = Date.parse(iso);
  const ms = now - t;
  if (ms < MINUTE) return 'just now';
  if (ms < 2 * MINUTE) return 'a minute ago';
  if (ms < HOUR) return `${Math.floor(ms / MINUTE)} minutes ago`;
  if (ms < 2 * HOUR && daysBetween(t, now) === 0) return 'an hour ago';
  if (daysBetween(t, now) === 0) return `${Math.floor(ms / HOUR)} hours ago`;
  return relativeDay(iso, now);
}

export function shortDate(t: number, now: number): string {
  const d = new Date(t);
  const sameYear = d.getFullYear() === new Date(now).getFullYear();
  return d.toLocaleDateString('en-US', { month: 'short', day: 'numeric', ...(sameYear ? {} : { year: 'numeric' }) });
}

/** 134 → "2:14". */
export function clipLength(sec: number): string {
  const s = Math.max(0, Math.round(sec));
  return `${Math.floor(s / 60)}:${String(s % 60).padStart(2, '0')}`;
}

/** Seconds left → "about 3 min", "under a minute". */
export function timeLeft(sec: number): string {
  if (sec < 60) return 'under a minute';
  return `about ${Math.round(sec / 60)} min`;
}
