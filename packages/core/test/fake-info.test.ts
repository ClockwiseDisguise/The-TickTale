import { describe, expect, it } from 'vitest';
import { FakeInfoError, fakeStatusSchema, validateFakeInfo } from '../src/storyteller/fake-info.js';

describe('validateFakeInfo', () => {
  it('accepts a well-formed LearnQuery and returns it unchanged', () => {
    const lie = { type: 'empathCount', count: 1 };
    expect(validateFakeInfo(lie)).toBe(lie);
  });

  it('rejects non-object payloads', () => {
    for (const garbage of [null, undefined, 42, 'twoPlayersOneRole', [], true]) {
      expect(() => validateFakeInfo(garbage)).toThrow(FakeInfoError);
    }
  });

  it('rejects payloads without a usable "type" tag', () => {
    expect(() => validateFakeInfo({ payload: 'no type' })).toThrow(FakeInfoError);
    expect(() => validateFakeInfo({ type: '' })).toThrow(FakeInfoError);
    expect(() => validateFakeInfo({ type: 7 })).toThrow(FakeInfoError);
  });
});

describe('fakeStatusSchema', () => {
  it('accepts a PlayerStatus-shaped answer', () => {
    expect(fakeStatusSchema.parse({ alive: true, drunk: false, poisoned: true })).toEqual({
      alive: true,
      drunk: false,
      poisoned: true,
    });
  });

  it('rejects malformed answers', () => {
    expect(() => fakeStatusSchema.parse(null)).toThrow(FakeInfoError);
    expect(() => fakeStatusSchema.parse([true, false, false])).toThrow(FakeInfoError);
    expect(() => fakeStatusSchema.parse({ alive: 'yes', drunk: false, poisoned: false })).toThrow(
      FakeInfoError,
    );
    expect(() => fakeStatusSchema.parse({ alive: true, drunk: false })).toThrow(FakeInfoError);
    expect(() =>
      fakeStatusSchema.parse({ alive: true, drunk: false, poisoned: false, extra: 1 }),
    ).toThrow(FakeInfoError);
  });
});
