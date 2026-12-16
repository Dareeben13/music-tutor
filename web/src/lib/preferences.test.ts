import { describe, expect, test } from '@rstest/core';
import { memoryStorage } from '../test/memoryStorage';
import { DEFAULT_PREFERENCES, PREFERENCES_KEY, readPreferences, writePreferences } from './preferences';

describe('preferences', () => {
  test('default to beginner, right-handed', () => {
    expect(readPreferences(memoryStorage())).toEqual(DEFAULT_PREFERENCES);
  });

  test('round-trip through storage', () => {
    const storage = memoryStorage();
    writePreferences({ level: 'intermediate', leftHanded: true }, storage);
    expect(readPreferences(storage)).toEqual({ level: 'intermediate', leftHanded: true });
  });

  test('ignore junk in storage', () => {
    const storage = memoryStorage();
    storage.setItem(PREFERENCES_KEY, '{"level":"expert","leftHanded":"yes"}');
    expect(readPreferences(storage)).toEqual(DEFAULT_PREFERENCES);
    storage.setItem(PREFERENCES_KEY, 'not json');
    expect(readPreferences(storage)).toEqual(DEFAULT_PREFERENCES);
  });
});
