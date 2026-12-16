import { nominateForTest, reviewDeclarationForTest } from './day-test-helpers.js';
import { expect, it } from 'vitest';
import { statusOf, type AccountId, type GameId, type RoomId } from '@ticktale/core';
import { butler, hermit } from '../../characters/src/index.js';
import { createGameSession } from '../src/index.js';
import { createTestRandom, createTestRegistry } from './test-kit.js';

const storyteller = { kind: 'storyteller' } as const;
const owner = { kind: 'player', seat: 1 } as const;

async function setup(options: { useHermit?: boolean; impaired?: boolean; noChoice?: boolean; master?: number } = {}) {
  let now = 1000;
  const registry = createTestRegistry();
  registry.register(options.noChoice ? { id: 'butler', team: 'outsider', hooks: {} } : butler);
  if (options.impaired) registry.register({ id: 'poisoner', team: 'minion', firstNightOrder: 1, hooks: {
    onFirstNight: ctx => ctx.update(draft => { draft.effects.create({ target: 1, kind: 'poisoned' }); }),
  } });
  const game = createGameSession({ roomId: '100001' as RoomId, gameId: 'butler-game' as GameId,
    registry, random: createTestRandom(), now: () => now });
  if (options.useHermit) registry.register(hermit);
  const roles = [options.useHermit ? 'hermit' : 'butler', 'washerwoman', 'librarian', 'investigator', 'poisoner', 'imp'];
  await game.start({ gameId: game.gameId, outsiderChoices: options.useHermit ? new Map([[1, 0]]) : undefined,
    script: { roles: options.useHermit ? [...roles, 'butler'] : roles, minPlayers: 6, maxPlayers: 6 },
    seats: roles.map((role, index) => ({ seat: index + 1, role })), options: { spectatorVisibility: 'public' } });
  const night = game.dispatch({ type: 'enterNight' }, storyteller);
  if (!options.noChoice) {
    await expect.poll(() => game.pending[0]?.kind).toBe('choose');
    game.answer(game.pending[0]!.id, [options.master ?? 2]);
    await expect.poll(() => game.pending[0]?.kind).toBe('storyteller');
    game.answer(game.pending[0]!.id, { confirmed: true }, true);
  }
  await night;
  await game.dispatch({ type: 'enterDay' }, storyteller);
  await game.dispatch({ type: 'nominations' }, storyteller);
  async function vote(nominator = 3, nominee = 6) {
    await nominateForTest(game, { type: 'nominate', nominee }, { kind: 'player', seat: nominator });
    const operation = game.dispatch({ type: 'startVote' }, storyteller);
    await expect.poll(() => game.snapshot(owner).voting?.id).toBeTruthy();
    return { id: game.snapshot(owner).voting!.id, operation };
  }
  function finish(id: string) {
    const current = game.snapshot(owner).voting!;
    for (let cursor = current.cursor; cursor < current.order.length; cursor++) game.advanceVote(id);
  }
  return { game, vote, finish, time: (value: number) => { now = value; } };
}

it.each([false, true])('Hermit=%s latches the first accepted raise, counts Butler after master lowers, and resets the next vote', async useHermit => {
  const { game, vote, finish } = await setup({ useHermit });
  const first = await vote();
  expect(game.snapshot(owner).butlerVote).toEqual({ master: 2, unlocked: false });
  expect(() => game.setVote(1, first.id, true, false)).toThrow();
  expect(game.snapshot(owner).voting!.ballots[0]!.raised).toBe(false);
  game.setVote(2, first.id, true, false);
  game.setVote(2, first.id, false, false);
  expect(game.snapshot(owner).butlerVote).toEqual({ master: 2, unlocked: true });
  game.setVote(1, first.id, true, false);
  game.advanceVote(first.id);
  expect(game.snapshot(owner).voting!.ballots[0]).toMatchObject({ seat: 1, counted: true });
  finish(first.id); await first.operation;
  expect(game.state.dayState.nominations[0]!.votes).toBe(1);
  const second = await vote(4, 5);
  expect(game.snapshot(owner).butlerVote).toEqual({ master: 2, unlocked: false });
  expect(() => game.setVote(2, first.id, true, false)).toThrow();
  expect(game.snapshot(owner).butlerVote!.unlocked).toBe(false);
  finish(second.id); await second.operation; game.close();
});

it('retains each accepted own vote write through settlement and excludes other seats and rejected writes', async () => {
  const { game, vote, finish } = await setup();
  const current = await vote();
  const history = () => game.seatHistory(1, 'p1' as AccountId).filter(event => event.kind === 'vote');
  try {
    expect(() => game.setVote(1, current.id, true, false)).toThrow();
    game.setVote(2, current.id, true, false);
    game.setVote(1, current.id, true, false);
    game.setVote(1, current.id, false, false);
    game.setVote(1, current.id, false, false);
    const records = history();
    expect(records.map(({ id, raised }) => [id, raised])).toEqual([['vote:1', true], ['vote:2', false], ['vote:3', false]]);
    expect(records[0]!.publishOrder).toBeLessThan(records[1]!.publishOrder);
    expect(records[1]!.publishOrder).toBeLessThan(records[2]!.publishOrder);
    finish(current.id); await current.operation;
    expect(history()).toEqual(records);
  } finally { game.close(); await current.operation.catch(() => {}); }
});

it('projects the private gate only to the living owner, never to master, other players, or spectators', async () => {
  const { game, vote, finish } = await setup(); const current = await vote();
  for (const viewer of [{ kind: 'player', seat: 2 }, { kind: 'player', seat: 3 }, { kind: 'spectator' }, storyteller] as const) {
    expect(game.snapshot(viewer)).not.toHaveProperty('butlerVote');
  }
  expect(game.snapshot({ kind: 'player', seat: 2 }).actions).toEqual([]);
  const publicVote = (viewer: Parameters<typeof game.snapshot>[0]) => { const vote = game.snapshot(viewer).voting!; return { ...vote, ballots: vote.ballots.map(({ useDeadVote: _, ...ballot }) => ballot) }; };
  expect(publicVote(owner)).toEqual(publicVote({ kind: 'player', seat: 2 }));
  expect(game.snapshot(owner).voting!.ballots.filter(ballot => ballot.useDeadVote !== undefined).map(ballot => ballot.seat)).toEqual([1]);
  expect(game.snapshot(storyteller).voting!.ballots.every(ballot => ballot.useDeadVote === undefined)).toBe(true);
  finish(current.id); await current.operation; game.close();
});

it('requires a dead master to consent to an available ghost vote before unlocking', async () => {
  const { game, vote, finish } = await setup();
  await game.dispatch({ type: 'storytellerKill', target: 2 }, storyteller);
  const first = await vote();
  expect(() => game.setVote(2, first.id, true, false)).toThrow();
  expect(game.snapshot(owner).butlerVote!.unlocked).toBe(false);
  game.setVote(2, first.id, true, true);
  expect(game.snapshot(owner).butlerVote!.unlocked).toBe(true);
  finish(first.id); await first.operation;
  expect(game.state.players[1]!.votes).toBe(0);
  const second = await vote(4, 5);
  game.setVote(2, second.id, true, true); // An exhausted seat keeps a raw attempt without publicly unlocking its dependent voter.
  expect(game.snapshot(owner).butlerVote!.unlocked).toBe(false);
  finish(second.id); await second.operation; game.close();
});

it('does not unlock on an expired raise or let a late master raise revise a sealed Butler ballot', async () => {
  const { game, vote, finish, time } = await setup();
  const first = await vote(3, 1); // master is first, Butler is last
  time(game.snapshot(owner).voting!.deadline);
  expect(() => game.setVote(2, first.id, true, false)).toThrow();
  expect(game.snapshot(owner).butlerVote!.unlocked).toBe(false);
  expect(() => game.setVote(2, first.id, true, false)).toThrow();
  finish(first.id); await first.operation;
  const second = await vote(4, 6); // Butler is first, master follows
  game.advanceVote(second.id);
  game.setVote(2, second.id, true, false);
  expect(game.snapshot(owner).butlerVote!.unlocked).toBe(true);
  expect(() => game.setVote(1, second.id, true, false)).toThrow();
  expect(game.snapshot(owner).voting!.ballots[0]!.counted).toBe(false);
  finish(second.id); await second.operation; game.close();
});

it('keeps the impaired submitted master and reconnect gate without an impairment tell', async () => {
  const { game, vote, finish } = await setup({ impaired: true }); const current = await vote();
  expect(statusOf(game.state.players[0]!).poisoned).toBe(true);
  expect(game.snapshot(owner).actions[0]).toMatchObject({ targets: [2] });
  expect(game.snapshot(owner).butlerVote).toEqual({ master: 2, unlocked: false });
  expect(() => game.setVote(1, current.id, true, false)).toThrow();
  game.setVote(2, current.id, true, false); game.setVote(2, current.id, false, false);
  expect(game.snapshot(owner).butlerVote).toEqual({ master: 2, unlocked: true });
  expect(game.snapshot(owner).view!.players[0]).not.toHaveProperty('status');
  game.setVote(1, current.id, true, false); finish(current.id); await current.operation;
  expect(game.state.dayState.nominations[0]!.votes).toBe(1); game.close();
});

it('lets a dead Butler use the ordinary ghost-vote consent path without a master restriction', async () => {
  const { game, vote, finish } = await setup();
  await game.dispatch({ type: 'storytellerKill', target: 1 }, storyteller);
  const current = await vote();
  expect(game.snapshot(owner)).not.toHaveProperty('butlerVote');
  expect(() => game.setVote(1, current.id, true, false)).toThrow();
  game.setVote(1, current.id, true, true); finish(current.id); await current.operation;
  expect(game.state.players[0]!.votes).toBe(0);
  expect(game.state.dayState.nominations[0]!.votes).toBe(1); game.close();
});

it('keeps an unknown master locked and never reuses a choice from an earlier identity instance', async () => {
  const unknown = await setup({ noChoice: true }); const first = await unknown.vote();
  expect(unknown.game.snapshot(owner).butlerVote).toEqual({ master: null, unlocked: false });
  expect(() => unknown.game.setVote(1, first.id, true, false)).toThrow();
  unknown.finish(first.id); await first.operation; unknown.game.close();
  const { game, vote, finish } = await setup(); const second = await vote();
  game.rememberIdentity(1, { role: 'monk', alignment: 'good' });
  expect(game.snapshot(owner)).not.toHaveProperty('butlerVote');
  game.rememberIdentity(1, { role: 'butler', alignment: 'good' });
  expect(game.snapshot(owner).actions[0]!.targets).toEqual([2]);
  expect(game.snapshot(owner).butlerVote).toEqual({ master: null, unlocked: false });
  expect(() => game.setVote(1, second.id, true, false)).toThrow();
  finish(second.id); await second.operation; game.close();
});

it('keeps the master first-raise latch and counted ballot across a serialized Slayer interruption', async () => {
  const { game, vote, finish, time } = await setup(); const current = await vote();
  game.setVote(2, current.id, true, false); game.setVote(2, current.id, false, false);
  game.setVote(1, current.id, true, false); game.advanceVote(current.id);
  const declaration = game.interruptDeclaration({ type: 'publicClaim', claim: { type: 'slayer', target: 6, intentId: 'butler-pause' } }, { kind: 'player', seat: 3 });
  await expect.poll(() => game.snapshot(storyteller).pendingDeclarationReview?.actor).toBe(3);
  expect(game.snapshot(owner).butlerVote).toEqual({ master: 2, unlocked: true });
  expect(game.snapshot(owner).voting).toMatchObject({ cursor: 1, threshold: 3 });
  await reviewDeclarationForTest(game);
  await expect.poll(() => game.snapshot(storyteller).declarationPresentation?.stage).toBe('revealing');
  time(game.snapshot(storyteller).declarationPresentation!.revealAt);
  game.tick();
  await declaration;
  expect(game.snapshot(owner).butlerVote).toEqual({ master: 2, unlocked: true });
  finish(current.id); await current.operation;
  expect(game.state.dayState.nominations[0]!.votes).toBe(1);
  game.close();
});
