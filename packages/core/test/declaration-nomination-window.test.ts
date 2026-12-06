import { expect, it } from 'vitest';
import { validatePublicClaim } from '../src/day/public-claim.js';
import { makeRegistry, testPlayer, testState } from './night-test-kit.js';

const claim = { type: 'custom' as const, tag: 'nominee-announcement' };
const definition = { id: 'nominee-announcement', matches: () => true, nomination: 'nominee' as const, allowDead: true };
const registry = makeRegistry([{ id: 'window-plugin', team: 'townsfolk', hooks: {}, dayAbilities: { declarations: [definition] } }]);
const state = () => testState('day', 1, [testPlayer(1), testPlayer(2)]);

it('admits a bluff by the current nominee using only the public nomination window', () => {
  const game = state();
  game.dayState.acceptedNomination = { token: 'one', nominator: 1, nominee: 2 };
  expect(() => validatePublicClaim(game, { player: 2, claim }, registry)).not.toThrow();
});

it('rejects nominee declarations outside a nomination window or from another player', () => {
  const game = state();
  expect(() => validatePublicClaim(game, { player: 2, claim }, registry)).toThrow(/nomination/i);
  game.dayState.acceptedNomination = { token: 'one', nominator: 1, nominee: 2 };
  expect(() => validatePublicClaim(game, { player: 1, claim }, registry)).toThrow(/nomination/i);
});

it('closes the declaration window as soon as voting starts, before voting finishes', () => {
  const game = state();
  game.dayState.acceptedNomination = { token: 'one', nominator: 1, nominee: 2, votingStarted: true };
  expect(() => validatePublicClaim(game, { player: 2, claim }, registry)).toThrow(/nomination/i);
});
