import { expect, it } from 'vitest';
import { publicClaimCommandSchema } from '../src/dto/game-shared.js';
import { journalPageSchema } from '../src/index.js';

it('accepts structured type guesses without requiring specific role identities', () => {
  const claim = { type: 'teamGuess', guesses: [{ target: 3, team: 'demon' }, { target: 2, team: 'minion' }] };
  expect(publicClaimCommandSchema.parse(claim)).toEqual(claim);
  expect(publicClaimCommandSchema.safeParse({ ...claim, guesses: [{ target: 3, team: 'evil' }] }).success).toBe(false);
  const event = { type: 'public.claim', seat: 1, claim: { type: 'teamGuess', guesses: [{ target: { seat: 3 }, team: 'demon' }] } };
  expect(journalPageSchema.parse({ entries: [{ id: 'j1', seq: 1, day: 1, phase: 'day', category: 'publicAction', audience: { kind: 'public' }, event }],
    head: 1, epoch: 'game:public', hasMore: false }).entries[0]?.event).toEqual(event);
});

it('transports an alignment madness task without substituting the target true alignment', () => {
  const event = { type: 'information.received', recipientSeat: 2, channel: 'ability',
    actualMessage: { type: 'madnessAlignment', player: { seat: 3 }, alignment: 'evil' } };
  expect(journalPageSchema.parse({ entries: [{ id: 'j1', seq: 1, day: 1, phase: 'day', category: 'ability', audience: { kind: 'seat', seat: 2 }, event }],
    head: 1, epoch: 'game:seat2', hasMore: false }).entries[0]?.event).toEqual(event);
});
