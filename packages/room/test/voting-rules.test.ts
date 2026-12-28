import { type GameId, type RoomId } from '@ticktale/core';
import { gameActionSchema, votingSchema } from '@ticktale/protocol';
import { atheist } from '../../characters/src/atheist/index.js';
import { riot } from '../../characters/src/demons/riot.js';
import { officialInteractions } from '../../characters/src/interactions/index.js';
import { renderJournalEntry } from '../../characters/src/journal-text.js';
import { expect, it } from 'vitest';
import { createGameSession, type GameSession } from '../src/index.js';
import { nominateForTest } from './day-test-helpers.js';
import { createTestRandom, createTestRegistry } from './test-kit.js';

const storyteller = { kind: 'storyteller' } as const;
const roles = ['washerwoman', 'librarian', 'investigator', 'monk', 'chef', 'poisoner', 'imp'];

async function setup(storytellerNomination?: 'dealt' | 'bluff' | 'riot') {
  const registry = { ...createTestRegistry(), interactions: officialInteractions };
  registry.register({ ...atheist, hooks: {} });
  registry.register(riot);
  registry.register({ id: 'chef', team: 'townsfolk', hooks: {} });
  const scriptRoles = storytellerNomination ? [...roles, 'slayer', 'atheist', 'riot'] : roles;
  const dealt = storytellerNomination === 'dealt' ? [...roles.slice(0, 5), 'atheist', 'slayer']
    : storytellerNomination === 'riot' ? [...roles.slice(0, 6), 'riot'] : roles;
  const game = createGameSession({ roomId: '100001' as RoomId, gameId: 'voting-rules' as GameId,
    registry, random: createTestRandom(), now: () => 1000 });
  await game.start({ gameId: game.gameId, script: { roles: scriptRoles, minPlayers: 7, maxPlayers: 7 },
    seats: dealt.map((role, index) => ({ seat: index + 1, role })), options: { spectatorVisibility: 'public' } });
  await nextDay(game);
  if (storytellerNomination === 'riot') for (let day = 1; day < 3; day++) {
    await game.dispatch({ type: 'endNominations' }, storyteller);
    await game.dispatch({ type: 'execute' }, storyteller);
    await nextDay(game);
  }
  return game;
}

async function nextDay(game: GameSession) {
  await game.dispatch({ type: 'enterNight' }, storyteller);
  await game.dispatch({ type: 'enterDay' }, storyteller);
  await game.dispatch({ type: 'nominations' }, storyteller);
}

async function startVote(game: GameSession, nominator: number, nominee: number) {
  await nominateForTest(game, { type: 'nominate', nominee }, { kind: 'player', seat: nominator });
  return openBallot(game);
}

async function openBallot(game: GameSession) {
  const operation = game.dispatch({ type: 'startVote' }, storyteller);
  await expect.poll(() => game.snapshot(storyteller).voting?.order.length).toBeGreaterThan(0);
  return { ...game.snapshot(storyteller).voting!, operation };
}

it.each(['nomination', 'dusk'] as const)('暴乱连续提名转为对说书人的投票，通过后立即终局 (%s)', async source => {
  const game = await setup('riot');
  try {
    const chain = source === 'nomination'
      ? nominateForTest(game, {type:'nominate', nominee:2}, {kind:'player', seat:1})
      : game.dispatch({type:'endDay'}, storyteller);
    if (source === 'dusk') {
      await expect.poll(() => game.pending[0]?.kind).toBe('storyteller');
      game.answer(game.pending[0]!.id, [2], true);
    }
    await expect.poll(() => game.pending[0]?.ownerSeat).toBe(2);
    game.answer(game.pending[0]!.id, '说书人');
    await chain;
    expect(game.snapshot(storyteller)).toMatchObject({dayStage:'debate', pendingNomination:{nominator:2, nominee:0}});
    const ballot = await openBallot(game);
    expect(ballot.threshold).toBe(3);
    await finishVote(game, ballot, [1,3,4]);
    expect(game.state.verdict).toEqual({winner:'evil', reason:'storyteller-executed'});
  } finally { game.close(); }
});

it('暴乱先提名说书人，投票未通过则由说书人继续提名', async () => {
  const game = await setup('riot');
  try {
    const ballot = await startVote(game, 1, 0);
    const work = finishVote(game, ballot, []);
    await expect.poll(() => game.pending[0]?.kind).toBe('storyteller');
    game.answer(game.pending[0]!.id, [7], true);
    await expect.poll(() => game.pending[0]?.ownerSeat).toBe(7);
    game.answer(game.pending[0]!.id, [6]);
    await work;
    expect(game.state.verdict).toEqual({winner:'good', reason:'all-demons-dead'});
  } finally { game.close(); }
});

async function finishVote(game: GameSession, vote: Awaited<ReturnType<typeof startVote>>, yes: readonly number[]) {
  for (const seat of yes) game.setVote(seat, vote.id, true, !game.state.players.find(player => player.seat === seat)!.alive);
  for (const _ of vote.order) game.advanceVote(vote.id);
  await vote.operation;
}

it.each(['dealt', 'bluff'] as const)('按剧本提名说书人，处决时才检查真实角色 (%s)', async mode => {
  const game = await setup(mode);
  const actor = { kind: 'player', seat: 1 } as const;
  try {
    // 两局都是同一剧本，同一人死亡，死亡玩家在其中一局为无神论者。
    await game.dispatch({ type: 'storytellerKill', target: 6 }, storyteller);
    expect(game.snapshot(actor).nominationCandidates).toEqual([1,2,3,4,5,6,7,0]);
    expect(game.snapshot({kind:'player', seat:6}).nominationCandidates).toEqual([]);
    expect(gameActionSchema.safeParse({type:'nominate', nominee:0}).success).toBe(true);
    expect(gameActionSchema.safeParse({type:'storytellerKill', target:0}).success).toBe(false);
    const vote = await startVote(game, 1, 0);
    expect(votingSchema.parse(game.snapshot(actor).voting)).toMatchObject({nominee:0, order:[1,2,3,4,5,6,7], threshold:3});
    await finishVote(game, vote, [1,2,6]);
    expect(game.state.dayState.pendingExecution).toBe(0);
    expect(game.state.status).toBe('running');
    expect(game.snapshot({kind:'player', seat:2}).nominationCandidates).not.toContain(0);
    const before = game.state.players.map(p => p.alive);
    await game.dispatch({type:'endNominations'}, storyteller);
    await game.dispatch({type:'execute'}, storyteller);
    expect(game.state.verdict).toEqual({winner:mode === 'dealt' ? 'good' : 'evil', reason:'storyteller-executed'});
    expect(game.state.players.map(p => p.alive)).toEqual(before);
    const text = game.state.journal.entries.map(entry => renderJournalEntry(entry)).join('\n');
    expect(text).toContain('说书人被处决');
    expect(text).not.toContain('0号');
  } finally { game.close(); }
});

it('剧本未开放时不能提名说书人，开放时同票照常撤销待处决项', async () => {
  const ordinary = await setup();
  try {
    await expect(ordinary.dispatch({type:'nominate', nominee:0}, {kind:'player', seat:1})).rejects.toThrow(/storyteller/);
  } finally { ordinary.close(); }
  const game = await setup('bluff');
  try {
    await finishVote(game, await startVote(game, 1, 0), [1,2,3,4]);
    await finishVote(game, await startVote(game, 2, 7), [1,2,3,4]);
    expect(game.state.dayState.pendingExecution).toBeNull();
    await game.dispatch({ type:'endDay' }, storyteller);
    expect(game.state.verdict).toBeNull();
  } finally { game.close(); }
});

it('lets living players vote on every nomination while retaining daily nomination limits and the unique highest tally', async () => {
  const game = await setup();
  try {
    const first = await startVote(game, 1, 7);
    expect(first.threshold).toBe(4);
    await finishVote(game, first, [1, 2, 3, 4]);
    expect(game.state.dayState.pendingExecution).toBe(7);

    const second = await startVote(game, 2, 6);
    expect(second.id).not.toBe(first.id);
    expect(second.ballots.every(ballot => !ballot.raised && ballot.counted === undefined)).toBe(true);
    expect(() => game.setVote(1, first.id, true, false)).toThrow();
    await finishVote(game, second, [1, 2, 3, 4]);
    expect(game.state.dayState.pendingExecution).toBeNull();

    const third = await startVote(game, 3, 5);
    await finishVote(game, third, [1, 2, 3, 4, 5]);
    expect(game.state.dayState.pendingExecution).toBe(5);
    expect(game.state.dayState.nominations).toEqual([
      { nominator: 1, nominee: 7, votes: 4, result: 'passed' },
      { nominator: 2, nominee: 6, votes: 4, result: 'rejected' },
      { nominator: 3, nominee: 5, votes: 5, result: 'passed' },
    ]);
    const ballots = game.state.journal.entries.flatMap(entry => entry.event.type === 'vote.cast' ? [entry.event] : []);
    expect(ballots.map(event => event.casts.find(cast => cast.voter === 1))).toEqual([
      { voter: 1, inFavor: true, deadVoteConsumed: false },
      { voter: 1, inFavor: true, deadVoteConsumed: false },
      { voter: 1, inFavor: true, deadVoteConsumed: false },
    ]);
    await expect(game.dispatch({ type: 'nominate', nominee: 4 }, { kind: 'player', seat: 1 })).rejects.toThrow(/already nominated/);
    await expect(game.dispatch({ type: 'nominate', nominee: 7 }, { kind: 'player', seat: 4 })).rejects.toThrow(/already been nominated/);
    expect(game.snapshot(storyteller).dayStage).toBe('nominations');
  } finally { game.close(); }
});

it('preserves a withdrawn ghost vote, consumes it once when counted, and never refreshes it on later nominations or days', async () => {
  const game = await setup();
  const ghost = { kind: 'player', seat: 4 } as const;
  try {
    await game.dispatch({ type: 'storytellerKill', target: 4 }, storyteller);
    const first = await startVote(game, 1, 7);
    expect(first.threshold).toBe(3); // Six living players; the available ghost vote does not raise the threshold.
    game.setVote(4, first.id, true, true);
    game.setVote(4, first.id, false, false);
    await finishVote(game, first, [1, 2, 3]);
    expect(game.snapshot(ghost).deadVoteAvailable).toBe(true);

    const second = await startVote(game, 2, 6);
    expect(() => game.setVote(4, second.id, true, false)).toThrow();
    await finishVote(game, second, [1, 2, 4]);
    expect(game.snapshot(ghost).deadVoteAvailable).toBe(false);
    expect(game.state.dayState.pendingExecution).toBeNull();

    const third = await startVote(game, 3, 4); // Dead players may still be nominated.
    expect(third.order).toEqual([5, 6, 7, 1, 2, 3, 4]);
    game.setVote(4, third.id, true, true);
    await finishVote(game, third, []);
    await game.dispatch({ type: 'endNominations' }, storyteller);
    await game.dispatch({ type: 'execute' }, storyteller);
    await nextDay(game);

    const tomorrow = await startVote(game, 1, 7);
    expect(game.state.dayNumber).toBe(2);
    expect(tomorrow.order).toContain(4);
    expect(game.snapshot(ghost).deadVoteAvailable).toBe(false);
    await finishVote(game, tomorrow, [1, 2, 3]);
    expect(game.state.dayState.nominations).toEqual([{ nominator: 1, nominee: 7, votes: 3, result: 'passed' }]);
    const casts = game.state.journal.entries.flatMap(entry => entry.event.type === 'vote.cast' ? entry.event.casts : []);
    expect(casts.filter(cast => cast.deadVoteConsumed)).toEqual([{ voter: 4, inFavor: true, deadVoteConsumed: true }]);
  } finally { game.close(); }
});
