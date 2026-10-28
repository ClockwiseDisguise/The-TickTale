import { createHash } from 'node:crypto';
import { describe, expect, it } from 'vitest';
import { createPasswordHasher } from '../src/auth/password.js';
import { createSessionTokens } from '../src/auth/token.js';

describe('password hashing', () => {
  it('stores a salted Argon2id hash and verifies the original password only', async () => {
    const passwords = createPasswordHasher();
    const password = '  a long passphrase 🔔  ';
    const encoded = await passwords.hash(password);
    expect(encoded).toMatch(/^\$argon2id\$v=19\$m=19456,t=2,p=1\$/);
    expect(encoded).not.toContain(password);
    expect(await passwords.hash(password)).not.toBe(encoded);
    expect(await passwords.verify(password, encoded)).toBe(true);
    expect(await passwords.verify(password.trim(), encoded)).toBe(false);
    expect(await passwords.verify('a different passphrase', encoded)).toBe(false);
  });

  it('rejects an unknown account even after doing password work', async () => {
    expect(await createPasswordHasher().verify('a long passphrase', undefined)).toBe(false);
  });

  it('surfaces a corrupt stored hash as an infrastructure error', async () => {
    await expect(createPasswordHasher().verify('a long passphrase', 'broken')).rejects.toThrow();
  });
});

describe('session tokens', () => {
  it('creates URL-safe random tokens and persists only their digest', () => {
    const tokens = createSessionTokens();
    const first = tokens.create();
    expect(first).toMatch(/^[A-Za-z0-9_-]{43}$/);
    expect(tokens.create()).not.toBe(first);
    expect(tokens.digest(first)).toBe(createHash('sha256').update(first).digest('hex'));
    expect(tokens.digest(first)).not.toBe(first);
    // 固定向量独立于生成器：若摘要换成常量或截断原文，这里也会发现。
    expect(tokens.digest('abc')).toBe('ba7816bf8f01cfea414140de5dae2223b00361a396177a9cb410ff61f20015ad');
  });
});
