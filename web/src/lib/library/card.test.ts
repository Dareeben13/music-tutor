import { describe, expect, test } from '@rstest/core';
import { cardText } from './card';
import { sampleLessons } from './mock';
import { clipLength, relativeDay, relativeTime, timeLeft } from './time';

const NOW = new Date(2026, 11, 16, 15, 0).getTime();
const ago = (ms: number) => new Date(NOW - ms).toISOString();
const MIN = 60_000;
const DAY = 24 * 60 * MIN;

describe('card text', () => {
  test('each sample lesson reads as it does on the board', () => {
    const cards = Object.fromEntries(sampleLessons(NOW).map((l) => [l.id, cardText(l, NOW)]));

    expect(cards['ig-solo']).toMatchObject({
      meta: 'Lead guitar · A minor',
      status: '2 of 8 phrases',
      when: 'Practised yesterday',
      action: { label: 'Continue', to: '/lessons/ig-solo', ariaLabel: 'Continue ig_solo_screenrec' },
    });
    expect(cards['sunday-jam']).toMatchObject({ status: '5 of 6 phrases', when: 'Practised 3 days ago' });
    expect(cards['coffee-shop']).toMatchObject({
      meta: 'Split into 3 parts · 2:14',
      status: 'Ready for you',
      when: 'Uploaded today',
      action: { kind: 'pick', label: 'Pick a part', to: '/lessons/coffee-shop/parts' },
    });
    expect(cards['live-hall']).toMatchObject({
      meta: 'Uploaded a minute ago · 3:40',
      status: 'Splitting · about 3 min',
      when: 'You can leave, we’ll keep going',
      action: { label: 'View', to: '/lessons/live-hall/processing', ariaLabel: 'View progress of live_at_the_hall.webm' },
    });
    expect(cards['funk-bassline']).toMatchObject({
      meta: 'Bass, on guitar · E minor',
      status: 'All 5 phrases cleared',
      when: 'Cleared Dec 2',
      action: { label: 'Replay', to: '/lessons/funk-bassline' },
    });
    expect(cards['blues-lick']).toMatchObject({ when: 'Cleared Nov 28', status: 'All 4 phrases cleared' });
  });

  test('lesson ids are escaped in links', () => {
    const [lesson] = sampleLessons(NOW);
    expect(cardText({ ...lesson, id: 'a/b c' }, NOW).action.to).toBe('/lessons/a%2Fb%20c');
  });
});

describe('plain-words times', () => {
  test('days', () => {
    expect(relativeDay(ago(2 * 60 * MIN), NOW)).toBe('today');
    expect(relativeDay(ago(DAY), NOW)).toBe('yesterday');
    expect(relativeDay(ago(6 * DAY), NOW)).toBe('6 days ago');
    expect(relativeDay(ago(7 * DAY), NOW)).toBe('Dec 9');
    expect(relativeDay(new Date(2025, 10, 3).toISOString(), NOW)).toBe('Nov 3, 2025');
  });

  test('yesterday means the calendar day, not 24 hours', () => {
    const earlyMorning = new Date(2026, 11, 16, 0, 30).getTime();
    expect(relativeDay(new Date(2026, 11, 15, 23, 50).toISOString(), earlyMorning)).toBe('yesterday');
  });

  test('minutes and hours within the day', () => {
    expect(relativeTime(ago(20_000), NOW)).toBe('just now');
    expect(relativeTime(ago(MIN), NOW)).toBe('a minute ago');
    expect(relativeTime(ago(12 * MIN), NOW)).toBe('12 minutes ago');
    expect(relativeTime(ago(70 * MIN), NOW)).toBe('an hour ago');
    expect(relativeTime(ago(5 * 60 * MIN), NOW)).toBe('5 hours ago');
    expect(relativeTime(ago(DAY), NOW)).toBe('yesterday');
  });

  test('lengths and estimates', () => {
    expect(clipLength(134)).toBe('2:14');
    expect(clipLength(65)).toBe('1:05');
    expect(timeLeft(40)).toBe('under a minute');
    expect(timeLeft(180)).toBe('about 3 min');
  });
});
