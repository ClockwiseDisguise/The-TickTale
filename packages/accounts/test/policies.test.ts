import { describe, expect, it } from 'vitest';
import { normalizeDisplayName } from '../src/policies/display-name.js';
import { normalizeEmail } from '../src/policies/email.js';
import { normalizeUsername, validatePassword } from '../src/policies/registration.js';

describe('registration policies', () => {
  it('canonicalizes the login name without accepting lookalike Unicode names', () => {
    expect(normalizeUsername(' Alice_01 ')).toBe('alice_01');
    expect(normalizeUsername('A'.repeat(32))).toBe('a'.repeat(32));
    expect(() => normalizeUsername('Ａlice')).toThrow();
  });

  it.each(['', 'ab', 'a'.repeat(33), '1alice', 'ali ce', 'alice@example.com', 'alice\nsmith', 'Kevin'])(
    'rejects an invalid username: %j',
    (value) => expect(() => normalizeUsername(value)).toThrow(),
  );

  it('allows passphrases and counts Unicode code points without rewriting the password', () => {
    expect(() => validatePassword('  a passphrase  ')).not.toThrow();
    expect(() => validatePassword('🔑'.repeat(15))).not.toThrow();
    expect(() => validatePassword('a'.repeat(128))).not.toThrow();
  });

  it.each(['', 'a'.repeat(14), 'a'.repeat(129), 'valid passphrase\ud800'])(
    'rejects a password outside the registration policy: %j',
    (value) => expect(() => validatePassword(value)).toThrow(),
  );
});

describe('email policy', () => {
  it('trims and lowercases addresses from supported providers', () => {
    expect(normalizeEmail(' Alice@Gmail.COM ')).toBe('alice@gmail.com');
    expect(normalizeEmail('first.last+tag@qq.com')).toBe('first.last+tag@qq.com');
    expect(normalizeEmail('user@163.com')).toBe('user@163.com');
    expect(normalizeEmail('user@outlook.com')).toBe('user@outlook.com');
  });

  it.each([
    '', 'alice', 'alice@', '@gmail.com', 'alice@gmail', 'alice@example.com',
    'alice@gmail.com.evil.test', 'alice@sub.gmail.com', 'alice @gmail.com',
    'ali..ce@gmail.com', '.alice@gmail.com', 'alice.@gmail.com',
    'Alice＠gmail.com', 'Kevin@gmail.com', `${'a'.repeat(65)}@gmail.com`,
  ])('rejects an unsupported or malformed address: %j', (value) => {
    expect(() => normalizeEmail(value)).toThrow();
  });

  it('rejects addresses longer than the RFC limit', () => {
    expect(() => normalizeEmail(`${'a'.repeat(64)}@${'b'.repeat(190)}.com`)).toThrow();
  });
});

describe('display name policy', () => {
  it('trims and normalizes names while retaining Chinese and supplementary characters', () => {
    expect(normalizeDisplayName('  爱丽丝  ')).toBe('爱丽丝');
    expect(normalizeDisplayName('Cafe\u0301')).toBe('Café');
    expect(normalizeDisplayName('🔔'.repeat(24))).toBe('🔔'.repeat(24));
  });

  it.each(['', '  ', '铃'.repeat(25), 'a\nb', 'a\u202eb', 'a\u200bb', 'a\u2028b', 'a\ud800b', 'Alice\n'])(
    'rejects an empty, long or invisible-control name: %j',
    (value) => expect(() => normalizeDisplayName(value)).toThrow(),
  );
});
