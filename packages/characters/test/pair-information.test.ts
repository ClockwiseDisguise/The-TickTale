import { describe, expect, it } from 'vitest';
import { pairInformationSchema } from '../src/validation/pair-information.js';

const players = [{ seat: 1, alive: true }, { seat: 2, alive: false }, { seat: 3, alive: true }];
const schema = pairInformationSchema({
  type: 'pairInformation', pairs: [{ first: 1, second: 2, roles: ['librarian'] }],
  allowNone: true, noneType: 'noOutsiders',
}, players);
const info = (first: number, second: number, role = 'librarian') => ({
  type: 'twoPlayersOneRole', players: [{ seat: first, alive: false }, { seat: second, alive: true }], role,
});

describe('character pair information adjudication', () => {
  it('accepts either pair order and restores actual public player status', () => {
    expect(schema.parse(info(2, 1))).toEqual({
      type: 'twoPlayersOneRole', players: [players[1], players[0]], role: 'librarian',
    });
  });
  it('rejects unknown players, duplicate players, disallowed pairs and roles', () => {
    for (const answer of [info(1, 4), info(1, 1), info(1, 3), info(1, 2, 'imp'), null]) {
      expect(() => schema.parse(answer)).toThrow();
    }
  });
  it('permits absence only when the character policy explicitly allows it', () => {
    expect(schema.parse({ type: 'noOutsiders', ignored: 'extra data' })).toEqual({ type: 'noOutsiders' });
    const required = pairInformationSchema({ type: 'pairInformation', pairs: [], allowNone: false, noneType: 'noOutsiders' }, players);
    expect(() => required.parse({ type: 'noOutsiders' })).toThrow();
  });
});
