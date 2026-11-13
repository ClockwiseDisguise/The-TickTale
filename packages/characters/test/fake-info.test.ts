import { describe, expect, it } from 'vitest';
import { FakeInfoError, validateFakeInfo } from '../src/validation/fake-info.js';
describe('validateFakeInfo', () => {
  it('accepts a well-formed GameInformation and returns it unchanged', () => {
    const lie = {
      type: 'evilNeighborCount', count: 1
    };
    expect(validateFakeInfo(lie)).toEqual(lie);
  });
  it('rejects non-object payloads', () => {
    for (const garbage of [null, undefined, 42, 'twoPlayersOneRole', [], true]) {
      expect(() => validateFakeInfo(garbage)).toThrow(FakeInfoError);
    }
  });
  it('rejects payloads without a usable "type" tag', () => {
    expect(() => validateFakeInfo({
      payload: 'no type'
    })).toThrow(FakeInfoError);
    expect(() => validateFakeInfo({
      type: ''
    })).toThrow(FakeInfoError);
    expect(() => validateFakeInfo({
      type: 7
    })).toThrow(FakeInfoError);
  });
});
