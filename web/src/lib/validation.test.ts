import { describe, expect, test } from '@rstest/core';
import { checkEmail, isCodeFormatValid, normalizeCode } from './validation';

describe('checkEmail', () => {
  test('flags an empty field, including spaces', () => {
    expect(checkEmail('')).toBe('empty');
    expect(checkEmail('   ')).toBe('empty');
  });

  test('flags things that are not emails', () => {
    for (const bad of ['sam', 'sam@', 'sam@example', 'sam@example.c', 'sa m@example.com']) {
      expect(checkEmail(bad)).toBe('malformed');
    }
  });

  test('accepts an email with spaces around it', () => {
    expect(checkEmail('  sam@example.com ')).toBeNull();
  });
});

describe('invite codes', () => {
  test('normalizes case, spaces and dashes', () => {
    expect(normalizeCode(' k7q-2mx ')).toBe('K7Q2MX');
  });

  test('needs exactly 6 letters and numbers', () => {
    expect(isCodeFormatValid('K7Q2M')).toBe(false);
    expect(isCodeFormatValid('K7Q2MX')).toBe(true);
    expect(isCodeFormatValid('K7Q2MXA')).toBe(false);
  });
});
