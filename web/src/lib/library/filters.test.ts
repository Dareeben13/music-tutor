import { describe, expect, test } from '@rstest/core';
import { filterCounts, inFilter, sortLessons, visibleLessons } from './filters';
import { sampleLessons } from './mock';
import type { Lesson } from './types';

const NOW = new Date(2026, 11, 16, 15, 0).getTime();
const samples = sampleLessons(NOW);
const titles = (ls: Lesson[]) => ls.map((l) => l.title);

describe('Library filters', () => {
  test('counts match the board: 6 in all, 3 in progress, 1 waiting, 2 cleared', () => {
    expect(filterCounts(samples)).toEqual({ all: 6, 'in-progress': 3, waiting: 1, cleared: 2 });
  });

  test('In progress holds lessons being learnt and clips still processing', () => {
    expect(titles(visibleLessons(samples, 'in-progress'))).toEqual([
      'ig_solo_screenrec',
      'sunday_jam_take3.mov',
      'live_at_the_hall.webm',
    ]);
  });

  test('Waiting on you holds clips with parts to pick; Cleared holds cleared lessons', () => {
    expect(titles(visibleLessons(samples, 'waiting'))).toEqual(['coffee_shop_cover.mp4']);
    expect(titles(visibleLessons(samples, 'cleared'))).toEqual(['funk_bassline.mp3', 'blues_lick_slow.m4a']);
  });

  test('every lesson is in All and in exactly one other filter', () => {
    for (const l of samples) {
      expect(inFilter(l, 'all')).toBe(true);
      const others = (['in-progress', 'waiting', 'cleared'] as const).filter((f) => inFilter(l, f));
      expect(others.length).toBe(1);
    }
  });

  test('cards sort as on the board: learning, to pick, processing, cleared, newest first in each', () => {
    const shuffled = [...samples].reverse();
    expect(titles(sortLessons(shuffled))).toEqual([
      'ig_solo_screenrec',
      'sunday_jam_take3.mov',
      'coffee_shop_cover.mp4',
      'live_at_the_hall.webm',
      'funk_bassline.mp3',
      'blues_lick_slow.m4a',
    ]);
  });

  test('an empty library counts zero everywhere', () => {
    expect(filterCounts([])).toEqual({ all: 0, 'in-progress': 0, waiting: 0, cleared: 0 });
    expect(visibleLessons([], 'all')).toEqual([]);
  });
});
