import { nominateForTest, confirmNominationForTest, reviewDeclarationForTest } from './day-test-helpers.js';
import { type GameId, type RoomId } from '@ticktale/core';
import { expect, it } from 'vitest';
import { slayer, virgin, scarletWoman, recluse, spy, drunk, mayor } from '../../characters/src/index.js';
import { createGameSession } from '../src/index.js';
import { createTestRandom, createTestRegistry } from './test-kit.js';
const st = { kind: 'storyteller' } as const;
async function setup(roles = ['slayer', 'virgin', 'monk', 'scarlet-woman', 'imp'], poisoned = 0, disguise?: 'slayer' | 'virgin') {
  const registry = createTestRegistry();
  for (const role of [slayer, virgin, scarletWoman, recluse, spy, drunk, mayor]) registry.register(role);
  registry.register({ ...spy, hooks: { onIdentityRegistration: spy.hooks.onIdentityRegistration } });
  if (poisoned) registry.register({ id: 'imp', team: 'demon', firstNightOrder: 1, hooks: { onFirstNight: ctx => ctx.update(draft => { draft.effects.create({ target: poisoned, kind: 'poisoned' }); }) } });
  let now = 0;
  const game = createGameSession({ roomId: '100001' as RoomId, gameId: 'roles' as GameId, registry, random: createTestRandom(), now: () => now });
  await game.start({ gameId: game.gameId, script: { roles: [...new Set([...roles, ...(disguise ? [disguise] : [])])], minPlayers: roles.length, maxPlayers: roles.length },
    seats: roles.map((role, i) => ({ seat: i + 1, role })), options: { spectatorVisibility: 'public' }, ...(disguise ? { setupChoices: new Map([[1, { disguise }]]) } : {}) });
  await game.dispatch({ type: 'enterNight' }, st);
  await game.dispatch({ type: 'enterDay' }, st);
  async function revealDeclaration() {
    await expect.poll(() => game.snapshot(st).declarationPresentation?.stage).toBe('revealing');
    now = game.snapshot(st).declarationPresentation!.revealAt;
    game.tick();
  }
  return Object.assign(game, { revealDeclaration });
}
async function approveDeclaration(game: Awaited<ReturnType<typeof setup>>, work: Promise<unknown>) {
  const review = await reviewDeclarationForTest(game);
  await game.revealDeclaration();
  await work;
  expect(game.snapshot(st).declarationReviewResult).toMatchObject({ id: review.id, allowed: true });
}
async function shot(game: Awaited<ReturnType<typeof setup>>, target: number, id: string, actor = 1) {
  const work = game.dispatch({ type: 'publicClaim', claim: { type: 'slayer', target, intentId: id } }, { kind: 'player', seat: actor });
  await approveDeclaration(game, work);
}
it('resolves real Slayer death through Scarlet Woman succession before checking victory and spent bluffs remain identical', async () => {
  const game = await setup();
  await shot(game, 5, 'hit');
  expect(game.state.players[4]!.alive).toBe(false);
  expect(game.state.players[3]!.role).toBe('imp');
  expect(game.state.status).toBe('running');
  await game.dispatch({ type: 'enterNight' }, st);
  await game.dispatch({ type: 'enterDay' }, st);
  await shot(game, 4, 'spent');
  expect(game.state.players[3]!.alive).toBe(true);
  expect(game.snapshot({ kind: 'player', seat: 2 }).declarationResult!.text).toBe('没有发生任何事');
  game.close();
});
it.each(['miss', 'dead-target', 'impaired', 'dead-actor'] as const)('spends only living first uses: %s', async kind => {
  const game = await setup(undefined, kind === 'impaired' ? 1 : 0);
  if (kind === 'dead-actor') game.state.players[0]!.alive = false;
  if (kind === 'dead-target') game.state.players[2]!.alive = false;
  await shot(game, kind === 'impaired' || kind === 'dead-actor' ? 5 : 3, 'first');
  expect(game.snapshot({ kind: 'player', seat: 2 }).declarationResult!.text).toBe('没有发生任何事');
  if (kind === 'dead-actor') game.state.players[0]!.alive = true;
  if (kind === 'impaired') game.state.players[0]!.status.effects = [];
  await game.dispatch({ type: 'enterNight' }, st);
  await game.dispatch({ type: 'enterDay' }, st);
  await shot(game, 5, 'next');
  expect(game.state.players[4]!.alive).toBe(kind !== 'dead-actor');
  game.close();
});
it('executes the Virgin nominator at acceptance, clears the old candidate and never opens a ballot', async () => {
  const game = await setup();
  game.state.dayState.nominations.push({ nominator: 3, nominee: 4, votes: 3, result: 'passed' });
  game.state.dayState.pendingExecution = 4;
  await game.dispatch({ type: 'nominations' }, st);
  const accepted = game.dispatch({ type: 'nominate', nominee: 2 }, { kind: 'player', seat: 1 });
  await confirmNominationForTest(game);
  await expect.poll(() => game.pending[0]?.kind).toBe('storyteller');
  expect(game.snapshot(st).dayStage).toBe('accepting');
  expect(game.pending.some(p => p.kind === 'vote')).toBe(false);
  game.answer(game.pending[0]!.id, { confirmed: true }, true);
  await accepted;
  expect(game.state.players[0]!.alive).toBe(false);
  expect(game.state.players[1]!.alive).toBe(true);
  expect(game.state.dayState).toMatchObject({ executedToday: true, pendingExecution: null });
  expect(game.state.dayState.nominations).toHaveLength(1);
  expect(game.snapshot(st)).toMatchObject({ dayStage: 'complete', voting: null });
  expect(game.snapshot(st)).not.toHaveProperty('phaseDeadline');
  expect(game.state.journal.entries.some(e => e.event.type === 'vote.settled')).toBe(false);
  game.close();
});
it.each([false, true])('preserves an unused dead Virgin opportunity (Drunk disguise: %s)', async disguise => {
  const game = disguise
    ? await setup(['drunk', 'monk', 'librarian', 'investigator', 'poisoner', 'imp'], 0, 'virgin')
    : await setup();
  const seat = disguise ? 1 : 2;
  const owner = { kind: 'player', seat } as const;
  await game.dispatch({ type: 'storytellerKill', target: seat }, st);
  expect(game.snapshot(owner).view!.players[seat - 1]!.alive).toBe(false);
  await game.dispatch({ type: 'nominations' }, st);
  await nominateForTest(game, { type: 'nominate', nominee: seat }, { kind: 'player', seat: 3 });
  expect(game.snapshot(owner).knownAbilityRemaining).toBe(1);
  expect(game.snapshot(owner).dayStage).toBe('debate');
  expect(game.state.journal.entries.some(entry => entry.event.type === 'rule.applied' && entry.event.rule === 'abilityConsumed')).toBe(false);
  game.close();
});
it('keeps Saint previews private and omits passive Mayor reminders', async () => {
  const game = await setup();
  game.state.players[0]!.role = 'saint';
  game.state.players[1]!.role = 'mayor';
  game.state.players[2]!.alive = false; game.state.players[3]!.alive = false;
  game.state.dayState.pendingExecution = 1;
  expect(game.snapshot(st).dayPreview!.join(' ')).toContain('实际死亡');
  expect(game.snapshot({ kind: 'player', seat: 3 })).not.toHaveProperty('dayPreview');
  game.state.dayState.pendingExecution = null;
  expect(game.snapshot(st).executedToday).toBe(false);
  expect(game.snapshot(st).dayPreview).toEqual([]);
  game.close();
});

it('waits for storyteller confirmation before announcing a triggered Mayor victory', async () => {
  const game = await setup(['mayor', 'monk', 'librarian', 'poisoner', 'imp']);
  game.state.players[1]!.alive = false; game.state.players[2]!.alive = false;
  expect(game.snapshot(st).dayPreview).toEqual([]);
  const work = game.dispatch({ type: 'endDay' }, st);
  await expect.poll(() => game.pending.length).toBe(1);
  expect(game.pending[0]).toMatchObject({ kind: 'storyteller', question: { form: { type: 'confirmation' }, reference: { action: 'mayor-victory' } } });
  expect(game.state.status).toBe('running');
  expect(game.state.verdict).toBeNull();
  game.answer(game.pending[0]!.id, { confirmed: true }, true);
  await work;
  expect(game.state.verdict).toMatchObject({ winner: 'good', reason: 'mayor-three-alive' });
  game.close();
});

it('publishes each dawn death list without including earlier daytime deaths', async () => {
  const game = await setup();
  expect(game.snapshot(st).dawn).toEqual({ day: 1, deaths: [] });
  await game.dispatch({ type: 'storytellerKill', target: 2 }, st);
  expect(game.snapshot(st).dawn).toEqual({ day: 1, deaths: [] });
  await game.dispatch({ type: 'endDay' }, st);
  await game.dispatch({ type: 'enterNight' }, st);
  await game.dispatch({ type: 'storytellerKill', target: 3 }, st);
  await game.dispatch({ type: 'enterDay' }, st);
  expect(game.snapshot(st).dawn).toEqual({ day: 2, deaths: [3] });
  expect(game.snapshot({ kind: 'player', seat: 4 }).dawn).toEqual({ day: 2, deaths: [3] });
  game.close();
});

it.each(['slayer', 'virgin'] as const)('keeps Drunk perceived %s day interactions and known-use summaries without real effects', async disguise => {
  const game = await setup(['drunk', 'monk', 'librarian', 'investigator', 'poisoner', 'imp'], 0, disguise);
  const owner = { kind: 'player' as const, seat: 1 };
  expect(game.snapshot(owner).knownAbilityRemaining).toBe(1);
  if (disguise === 'slayer') await shot(game, 6, 'drunk-shot');
  else {
    await game.dispatch({ type: 'nominations' }, st);
    await nominateForTest(game, { type: 'nominate', nominee: 1 }, { kind: 'player', seat: 2 });
    expect(game.snapshot(owner).dayStage).toBe('debate');
  }
  expect(game.state.players.every(player => player.alive)).toBe(true);
  expect(game.snapshot(owner).knownAbilityRemaining).toBe(0);
  expect(game.snapshot(owner).view).toMatchObject({ self: { identity: { role: disguise } } });
  game.close();
});


it('allows Recluse demon registration to die without triggering Scarlet Woman succession', async () => {
  const game = await setup(['slayer', 'virgin', 'monk', 'recluse', 'scarlet-woman', 'imp']);
  const work = game.dispatch({ type: 'publicClaim', claim: { type: 'slayer', target: 4, intentId: 'registered-hit' } }, { kind: 'player', seat: 1 });
  await expect.poll(() => game.snapshot(st).declarationReviewDetails?.registrationPlan?.queries)
    .toMatchObject([{ targetSeat: 4, reading: 'team', purpose: 'slayerShot' }]);
  const { pendingDeclarationReview: review, declarationReviewDetails } = game.snapshot(st);
  const plan = declarationReviewDetails!.registrationPlan!;
  const query = plan.queries[0]!;
  const identity = query.candidates.find(candidate => candidate.team === 'demon')!;
  expect(identity).toMatchObject({ seat: 4, role: 'recluse', team: 'demon' });
  await game.dispatch({ type: 'reviewDeclaration', id: review!.id, actor: review!.actor, day: review!.day, allow: true,
    registration: { planId: plan.id, revision: plan.revision, authorityRevision: plan.authorityRevision,
      choices: [{ queryId: query.id, identity }] } }, st);
  await game.revealDeclaration();
  await work;
  expect(game.state.players[3]!.alive).toBe(false);
  expect(game.state.players[4]!.role).toBe('scarlet-woman');
  expect(game.state.status).toBe('running'); game.close();
});
it.each(['impaired', 'non-town'] as const)('consumes the first legal Virgin nomination even when %s, across subsequent days', async kind => {
  const game = await setup(undefined, kind === 'impaired' ? 2 : 0);
  await game.dispatch({ type: 'nominations' }, st);
  await nominateForTest(game, { type: 'nominate', nominee: 2 }, { kind: 'player', seat: kind === 'impaired' ? 1 : 5 });
  expect(game.snapshot(st).dayStage).toBe('debate');
  const ballot = game.dispatch({ type: 'startVote' }, st);
  await expect.poll(() => game.snapshot(st).voting?.order.length).toBe(5);
  const id = game.snapshot(st).voting!.id;
  for (let i = 0; i < 5; i++) game.advanceVote(id);
  await ballot;
  game.state.players[1]!.status.effects = [];
  await game.dispatch({ type: 'enterNight' }, st);
  await game.dispatch({ type: 'enterDay' }, st);
  await game.dispatch({ type: 'nominations' }, st);
  await nominateForTest(game, { type: 'nominate', nominee: 2 }, { kind: 'player', seat: 3 });
  expect(game.state.players[2]!.alive).toBe(true);
  expect(game.pending).toEqual([]);
  expect(game.snapshot(st).dayStage).toBe('debate'); game.close();
});
it('does not consume an invalid nomination, then permits Virgin self nomination', async () => {
  const game = await setup();
  await game.dispatch({ type: 'nominations' }, st);
  await game.dispatch({type: 'storytellerKill', target: 1}, st);
  await expect(game.dispatch({ type: 'nominate', nominee: 2 }, { kind: 'player', seat: 1 })).rejects.toThrow();
  expect(game.snapshot({ kind: 'player', seat: 2 }).knownAbilityRemaining).toBe(1);
  const work = game.dispatch({ type: 'nominate', nominee: 2 }, { kind: 'player', seat: 2 });
  await confirmNominationForTest(game);
  await expect.poll(() => game.pending[0]?.kind).toBe('storyteller');
  game.answer(game.pending[0]!.id, { confirmed: true }, true); await work;
  expect(game.state.players[1]!.alive).toBe(false);
  expect(game.state.dayState.executedToday).toBe(true); game.close();
});
it('terminates an interrupted vote cleanly when Slayer ends the game without writing a fake ballot result', async () => {
  const game = await setup(['slayer', 'virgin', 'monk', 'poisoner', 'imp']);
  await game.dispatch({ type: 'nominations' }, st);
  await nominateForTest(game, { type: 'nominate', nominee: 3 }, { kind: 'player', seat: 1 });
  const ballot = game.dispatch({ type: 'startVote' }, st);
  await expect.poll(() => game.snapshot(st).voting?.order.length).toBe(5);
  const hit = game.interruptDeclaration({ type: 'publicClaim', claim: { type: 'slayer', target: 5, intentId: 'winning-shot' } }, { kind: 'player', seat: 1 });
  await approveDeclaration(game, hit);
  await ballot;
  expect(game.state.status).toBe('ended'); expect(game.pending).toEqual([]);
  expect(game.snapshot(st).voting).toBeNull();
  expect(game.state.dayState.nominations).toEqual([]);
  expect(game.state.journal.entries.some(e => e.event.type === 'vote.settled')).toBe(false); game.close();
});

it('rejects malformed Slayer targets before recording any known or real use', async () => {
  const game = await setup();
  await expect(game.dispatch({ type: 'publicClaim', claim: { type: 'slayer', target: 99, intentId: 'invalid' } }, { kind: 'player', seat: 1 })).rejects.toThrow();
  expect(game.snapshot({ kind: 'player', seat: 1 }).knownAbilityRemaining).toBe(1);
  await shot(game, 5, 'valid'); expect(game.state.players[4]!.alive).toBe(false); game.close();
});

it('uses Spy registration as townsfolk at Virgin acceptance without granting Spy another ability', async () => {
  const game = await setup(['slayer', 'virgin', 'monk', 'spy', 'imp']);
  await game.dispatch({ type: 'nominations' }, st);
  const work = game.dispatch({ type: 'nominate', nominee: 2 }, { kind: 'player', seat: 4 });
  await confirmNominationForTest(game);
  await expect.poll(() => game.pending[0]?.question).toMatchObject({
    type: 'registerPlayer', player: { seat: 4 }, registrationQuery: { reading: 'team', purpose: 'nominationTrigger' },
  });
  game.answer(game.pending[0]!.id, { team: 'townsfolk' }, true);
  await expect.poll(() => (game.pending[0]?.question as { form?: { type?: string } })?.form?.type).toBe('confirmation');
  game.answer(game.pending[0]!.id, { confirmed: true }, true); await work;
  expect(game.state.players[3]!.alive).toBe(false); expect(game.state.players[3]!.role).toBe('spy'); game.close();
});
it('freezes the vote-start threshold across a real Slayer death and keeps already sealed ballots', async () => {
  const game = await setup();
  await game.dispatch({ type: 'nominations' }, st);
  await nominateForTest(game, { type: 'nominate', nominee: 3 }, { kind: 'player', seat: 1 });
  const ballot = game.dispatch({ type: 'startVote' }, st);
  await expect.poll(() => game.snapshot(st).voting?.order.length).toBe(5);
  const id = game.snapshot(st).voting!.id;
  game.setVote(4, id, true, false); game.advanceVote(id);
  game.setVote(1, id, true, false);
  const hit = game.interruptDeclaration({ type: 'publicClaim', claim: { type: 'slayer', target: 5, intentId: 'threshold' } }, { kind: 'player', seat: 1 });
  await approveDeclaration(game, hit);
  expect(game.snapshot(st).voting).toMatchObject({ cursor: 1, threshold: 3 });
  for (let i = 1; i < 5; i++) game.advanceVote(id);
  const result = await ballot;
  expect(result).toMatchObject({ nomination: { votes: 2, threshold: 3, result: 'rejected' } });
  expect(game.state.dayState.pendingExecution).toBeNull(); game.close();
});
it('generic role guesses do not fire or spend Slayer', async () => {
  const game = await setup();
  const guess = game.dispatch({ type: 'publicClaim', claim: { type: 'roleGuess', guesses: [{ target: { seat: 5, alive: true }, role: 'imp' }] } }, { kind: 'player', seat: 1 });
  await approveDeclaration(game, guess);
  expect(game.state.players[4]!.alive).toBe(true);
  expect(game.snapshot({ kind: 'player', seat: 1 }).knownAbilityRemaining).toBe(1);
  expect(game.snapshot({ kind: 'player', seat: 1 }).usedDeclarationsToday).toEqual(['roleGuess']);
  await game.dispatch({ type: 'enterNight' }, st);
  await game.dispatch({ type: 'enterDay' }, st);
  await shot(game, 5, 'explicit-shot'); expect(game.state.players[4]!.alive).toBe(false); game.close();
});

it('preserves a newly dead voter ghost vote when its living ballot was sealed just before Slayer interruption', async () => {
  const game = await setup();
  await game.dispatch({ type: 'nominations' }, st);
  await nominateForTest(game, { type: 'nominate', nominee: 4 }, { kind: 'player', seat: 1 });
  const ballot = game.dispatch({ type: 'startVote' }, st);
  await expect.poll(() => game.snapshot(st).voting?.order.length).toBe(5);
  const id = game.snapshot(st).voting!.id;
  expect(game.snapshot(st).voting!.order).toEqual([5, 1, 2, 3, 4]);
  game.setVote(5, id, true, false); game.advanceVote(id);
  // No await: queue the death before the original writer accounts this sealed ballot.
  const hit = game.interruptDeclaration({ type: 'publicClaim', claim: { type: 'slayer', target: 5, intentId: 'sealed-living-voter' } }, { kind: 'player', seat: 1 });
  await approveDeclaration(game, hit);
  for (let i = 1; i < 5; i++) game.advanceVote(id);
  expect(await ballot).toMatchObject({ nomination: { votes: 1, threshold: 3 } });
  expect(game.state.players[4]!.alive).toBe(false);
  expect(game.state.players[3]!.role).toBe('imp');
  expect(game.state.players[4]!.votes).toBe(1);
  expect(game.snapshot({ kind: 'player', seat: 5 }).deadVoteAvailable).toBe(true);
  game.close();
});
