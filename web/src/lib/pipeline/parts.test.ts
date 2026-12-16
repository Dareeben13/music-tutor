import { describe, expect, test } from '@rstest/core';
import { BAND_MIX, FOUR_PARTS_MIX, mockStems } from './mock';
import { arrangeParts, defaultPick, dockTitle, isNearSilent, joinAnd, nextPick, NEAR_SILENT_DB } from './parts';
import type { Stem } from './types';

const stem = (source: Stem['source'], rmsDb: number, teachable = source !== 'drums'): Stem => ({
  id: source,
  source,
  name: source,
  waveform: [],
  rmsDb,
  teachable,
});

describe('part picker rules', () => {
  test('loudest teachable part first, drums last, and the loudest teachable one is recommended', () => {
    const parts = arrangeParts([stem('drums', -12), stem('bass', -20), stem('guitar', -15), stem('other', -28)]);
    expect(parts.audible.map((s) => s.id)).toEqual(['guitar', 'bass', 'other', 'drums']);
    expect(parts.recommendedId).toBe('guitar');
    expect(parts.quiet).toEqual([]);
  });

  test('near-silent stems are collapsed, and count as not found', () => {
    const parts = arrangeParts([stem('guitar', -15), stem('vocals', -60), stem('piano', -70), stem('bass', -20)]);
    expect(parts.audible.map((s) => s.id)).toEqual(['guitar', 'bass']);
    expect(parts.quiet.map((s) => s.id)).toEqual(['vocals', 'piano']);
    expect(parts.missingNote).toBe('No vocals or piano found in this clip.');
    expect(isNearSilent(stem('x' as never, NEAR_SILENT_DB))).toBe(false);
    expect(isNearSilent(stem('x' as never, NEAR_SILENT_DB - 0.1))).toBe(true);
  });

  test('the missing note names only what is missing', () => {
    expect(arrangeParts([stem('guitar', -15), stem('vocals', -18)]).missingNote).toBe('No piano found in this clip.');
    expect(arrangeParts([stem('guitar', -15), stem('vocals', -18), stem('piano', -20)]).missingNote).toBeNull();
  });

  test('with nothing teachable there is no recommendation and no default pick', () => {
    const parts = arrangeParts([stem('drums', -10)]);
    expect(parts.recommendedId).toBeNull();
    expect(defaultPick(parts)).toBeNull();
  });

  test('the default pick is the earlier pick if there was one, else the recommendation', () => {
    const parts = arrangeParts([stem('guitar', -15), stem('bass', -20), stem('drums', -10), stem('vocals', -60)]);
    expect(defaultPick(parts)).toBe('guitar');
    expect(defaultPick(parts, 'bass')).toBe('bass');
    expect(defaultPick(parts, 'vocals')).toBe('vocals');
    expect(defaultPick(parts, 'drums')).toBe('guitar');
  });

  test('arrow keys move between pickable parts and wrap, skipping drums', () => {
    const order = [stem('guitar', -15), stem('bass', -20), stem('drums', -10), stem('other', -25)];
    expect(nextPick(order, 'guitar', 1)).toBe('bass');
    expect(nextPick(order, 'bass', 1)).toBe('other');
    expect(nextPick(order, 'other', 1)).toBe('guitar');
    expect(nextPick(order, 'guitar', -1)).toBe('other');
    expect(nextPick(order, null, 1)).toBe('guitar');
    expect(nextPick([stem('drums', -10)], null, 1)).toBeNull();
  });

  test('the mock band mix reads like the board', () => {
    const band = arrangeParts(mockStems(3, BAND_MIX).stems);
    expect(band.audible.map((s) => s.name)).toEqual(['Guitar', 'Bass', 'Keys and pads', 'Drums']);
    expect(band.quiet.map((s) => s.name)).toEqual(['Vocals']);
    expect(band.missingNote).toBe('No vocals or piano found in this clip.');
    const four = arrangeParts(mockStems(3, FOUR_PARTS_MIX).stems);
    expect(four.quiet).toEqual([]);
    expect(four.recommendedId).toBe('guitar');
  });

  test('words', () => {
    expect(joinAnd(['guitar', 'bass', 'keys', 'drums'])).toBe('Guitar, bass, keys and drums');
    expect(joinAnd(['guitar'])).toBe('Guitar');
    expect(dockTitle(stem('bass', -20))).toBe('Bass line, on guitar');
    expect(dockTitle({ ...stem('other', -20), name: 'Keys and pads' })).toBe('Keys and pads part, on guitar');
  });
});
