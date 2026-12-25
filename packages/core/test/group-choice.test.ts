import { expect, it } from 'vitest';
import { createTestHost } from './production-test-host.js';
import { makeRegistry, testPlayer, testState } from './night-test-kit.js';
import { journalEntriesFor } from '../src/journal/index.js';

const options = [{ id: 'life', label: '生' }, { id: 'death', label: '死' }];
function fixture() {
  const state = testState('night', 1, [testPlayer(1), testPlayer(2), testPlayer(3)]);
  const host = createTestHost(state, makeRegistry([]));
  return { ...host, state, ctx: host.factory.buildContext(state.players[0]!) };
}

it('knownIdentityFor exposes only an immutable delivered identity and never fills in the true role', async () => {
  const { ctx } = fixture();
  expect(ctx.knownIdentityFor({ seat: 2, alive: true })).toBeUndefined();
  await ctx.informPlayer({ seat: 2, alive: true }, { type: 'identity', role: 'perceived-role', alignment: 'good' });
  const identity = ctx.knownIdentityFor({ seat: 2, alive: true });
  expect(identity).toEqual({ role: 'perceived-role', alignment: 'good' });
  expect(Object.isFrozen(identity)).toBe(true);
});

it('parallel group choices keep independent owners including host zero, validate option ids and abandon missing answers', async () => {
  const { ctx, gateway, state } = fixture();
  const votes = state.players.map(player => player.votes);
  const pendingExecution = state.dayState.pendingExecution;
  const result = ctx.collectChoices({ seats: [1, 0, 3], mode: 'parallel', visibility: 'sealed', prompt: '对决',
    questionFor: () => ({ type: 'option', options }) });
  expect(gateway.pending().map(decision => decision.ownerSeat)).toEqual([1, 0, 3]);
  const [first, host, missing] = gateway.pending();
  expect(() => gateway.answer(first!.id, 'unknown')).toThrow();
  gateway.answer(first!.id, 'life');
  await Promise.resolve();
  expect(state.journal.entries.filter(entry => entry.event.type === 'group-choice.resolved')).toEqual([]);
  gateway.answer(host!.id, 'death'); gateway.abandon(missing!.id);
  expect([...await result]).toEqual([[1, 'life'], [0, 'death'], [3, undefined]]);
  expect(journalEntriesFor(state.journal, { kind: 'player', seat: 1 }).map(e => e.event))
    .toEqual([expect.objectContaining({ value: 'life', optionLabel: '生' })]);
  expect(state.players.map(player => player.votes)).toEqual(votes);
  expect(state.dayState.pendingExecution).toBe(pendingExecution);
  expect(journalEntriesFor(state.journal, { kind: 'player', seat: 2 })).toEqual([]);
});

it('withholds public parallel results until everyone has answered or timed out', async () => {
  const { ctx, gateway, state } = fixture();
  const result = ctx.collectChoices({ seats: [1, 2, 3], mode: 'parallel', visibility: 'public', prompt: '入教',
    questionFor: () => ({ type: 'option', options }) });
  const [first, second, third] = gateway.pending();
  gateway.answer(second!.id, 'life');
  gateway.answer(first!.id, 'death');
  await Promise.resolve();
  const published = () => journalEntriesFor(state.journal, { kind: 'player', seat: 3 })
    .flatMap(({ event }) => event.type === 'group-choice.resolved' ? [[event.seat, event.value]] : []);
  expect(published()).toEqual([]);
  gateway.abandon(third!.id);
  await result;
  expect(published()).toEqual([[1, 'death'], [2, 'life'], [3, undefined]]);
});

it('sequential beforeEach announces only the current owner before opening their private choice', async () => {
  const { ctx, gateway } = fixture(); const announced: number[] = [];
  const result = ctx.collectChoices({ seats: [2, 3], mode: 'sequential', visibility: 'sealed', prompt: '生死',
    beforeEach: async seat => { announced.push(seat); }, questionFor: () => ({ type: 'option', options }) });
  await expect.poll(() => gateway.pending().length).toBe(1);
  expect(announced).toEqual([2]);
  expect(JSON.stringify(gateway.pending()[0]!.question)).not.toContain('participants');
  gateway.answer(gateway.pending()[0]!.id, 'life');
  await expect.poll(() => gateway.pending()[0]?.ownerSeat).toBe(3);
  expect(announced).toEqual([2, 3]); gateway.answer(gateway.pending()[0]!.id, 'death');
  expect([...await result]).toEqual([[2, 'life'], [3, 'death']]);
});

it('mutable public pointing accepts revisions until host abandonment and returns the last legal draft', async () => {
  const { ctx, gateway, state } = fixture(); let finished = false;
  const result = ctx.collectChoices({ seats: [1, 2], mode: 'parallel', visibility: 'public', prompt: '指人', timeoutMs: 10_000,
    mutableUntilDeadline: true, questionFor: () => ({ type: 'player', candidates: ctx.players }) });
  void result.then(() => { finished = true; });
  const [first, second] = gateway.pending();
  gateway.answer(first!.id, 2); gateway.answer(first!.id, [3]);
  expect(() => gateway.answer(first!.id, 99)).toThrow();
  await Promise.resolve(); expect(finished).toBe(false); expect(gateway.pending()).toHaveLength(2);
  gateway.abandon(first!.id); gateway.abandon(second!.id);
  expect([...await result]).toEqual([[1, 3], [2, undefined]]);
  expect(journalEntriesFor(state.journal, { kind: 'player', seat: 3 }).some(entry => entry.event.type === 'group-choice.resolved')).toBe(true);
});
