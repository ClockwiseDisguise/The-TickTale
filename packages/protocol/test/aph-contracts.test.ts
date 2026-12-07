import { expect, it } from 'vitest';
import { gameInformationSchema, journalEventSchema } from '@ticktale/core';
import { publicClaimCommandSchema } from '../src/dto/game-shared.js';

it('accepts structured type guesses without requiring specific role identities', () => {
  const claim = { type: 'teamGuess', guesses: [{ target: 3, team: 'demon' }, { target: 2, team: 'minion' }] };
  expect(publicClaimCommandSchema.parse(claim)).toEqual(claim);
  expect(publicClaimCommandSchema.safeParse({ ...claim, guesses: [{ target: 3, team: 'evil' }] }).success).toBe(false);
  expect(journalEventSchema.parse({ type: 'public.claim', seat: 1, claim: { type: 'teamGuess', guesses: [{ target: { seat: 3 }, team: 'demon' }] } })).toMatchObject({ claim: { type: 'teamGuess' } });
});

it('records an alignment madness task without asserting the target true alignment', () => {
  expect(gameInformationSchema.parse({ type: 'madnessAlignment', player: { seat: 2 }, alignment: 'evil' })).toEqual({ type: 'madnessAlignment', player: { seat: 2 }, alignment: 'evil' });
});
