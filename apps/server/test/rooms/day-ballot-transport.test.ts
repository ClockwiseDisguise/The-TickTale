import { afterEach, expect, it } from 'vitest';
import type { AccountId, CharacterPlugin, GameId, RoleId, RoomId } from '@ticktale/core';
import { parseDecisionAnswer } from '@ticktale/llm/player';
import { JOURNAL_PAGE_SIZE, type SnapshotDto } from '@ticktale/protocol';
import { createInMemoryJoinThrottle, createInMemoryRoomRepository, createRoomManager } from '@ticktale/room';
import { nominateInRoomForTest } from '../../../../packages/room/test/day-test-helpers.js';
import { createTestGameIds, createTestRandom, createTestRegistry, createTestRoomKeyHasher, setTestPreset, startTestGame, TEST_SCRIPT } from '../../../../packages/room/test/test-kit.js';
import { actionCommand, createSeatActionBindings, planPlayerActions } from '../../src/application/ai-player/runtime/room-ai-actions.js';
import { mapGameSnapshot, mapJournalPage } from '../../src/application/rooms/view-mapper.js';

const host = 'host' as AccountId;
const observer = 'observer' as AccountId;
const player = (seat: number) => ('player-' + seat) as AccountId;
const close: (() => void)[] = [];
afterEach(() => { for (const dispose of close.splice(0)) dispose(); });

async function start(plugin: CharacterPlugin) {
  const registry = createTestRegistry();
  registry.register(plugin);
  const manager = createRoomManager({ registry, repository: createInMemoryRoomRepository(), manualProgression: true,
    roomId: () => '100001' as RoomId, now: () => 1000, keys: createTestRoomKeyHasher(),
    joinThrottle: createInMemoryJoinThrottle(), random: createTestRandom(), gameId: createTestGameIds() });
  close.push(() => manager.dispose());
  const room = await manager.create({ accountId: host, displayName: 'Host' }, { title: 'Ballot', roomKey: 'Night-26', seatCount: 5 });
  const roles = ['washerwoman', 'librarian', 'investigator', plugin.id, 'imp'] as RoleId[];
  await manager.setScript(room.id, host, { ...TEST_SCRIPT, roles });
  for (const [index, role] of roles.entries()) {
    const seat = index + 1;
    await manager.join(room.id, { accountId: player(seat), displayName: 'Player ' + seat }, 'Night-26');
    await manager.sit(room.id, player(seat), seat);
    await setTestPreset(manager, room.id, seat, role);
  }
  await manager.join(room.id, { accountId: observer, displayName: 'Observer' }, 'Night-26');
  await startTestGame(manager, room.id, host).completed;
  const dispatch = (command: Parameters<typeof manager.dispatch>[2], actor = host) => manager.dispatch(room.id, actor, command);
  const view = async (actor: AccountId) => mapGameSnapshot(await manager.getGameSnapshot(room.id, actor))!;
  const journal = async (actor: AccountId) => mapJournalPage(await manager.getGameJournal(room.id, actor, 0, (await view(actor)).journalEpoch, JOURNAL_PAGE_SIZE)).entries;
  const ai = async (seat: number) => planPlayerActions({ game: await view(player(seat)), setup: { script: { roles } }, room: { status: 'playing' } } as SnapshotDto, false, 1000);
  const nominate = (seat: number, target: number) => nominateInRoomForTest(manager, room.id, host, player(seat), target);
  const ballot = async () => {
    const operation = dispatch({ type: 'startVote' });
    await operation.accepted;
    await expect.poll(async () => (await view(host)).voting?.id).toBeTruthy();
    const voting = (await view(host)).voting!;
    const finish = async () => {
      for (let index = 0; index < voting.order.length; index++) await manager.advanceVote(room.id, host, voting.id);
      return operation.completed;
    };
    return { voting, finish };
  };
  await dispatch({ type: 'enterNight' }).completed;
  await dispatch({ type: 'enterDay' }).completed;
  await dispatch({ type: 'nominations' }).completed;
  return { manager, room, dispatch, view, journal, ai, nominate, ballot };
}

const rights = { allowWhileDead: true, maxNominationsPerDay: 2, maxNominationsPerGame: 2, maxVotesPerNomination: 2, consumeDeadVote: false };

it('freezes blind hands before the first snapshot and keeps later public hands separate from the concealed day tally', async () => {
  let blind = true;
  const { manager, room, view, journal, nominate, ballot } = await start({ id: 'blind-fixture', team: 'minion', hooks: {
    passive: { voteVisibility: () => blind ? 'blind' : 'public' },
  } });
  await nominate(1, 2);
  const first = await ballot();
  expect((await view(observer)).voting).toMatchObject({ visibility: 'blind', ballots: [] });
  blind = false;
  await manager.setVote(room.id, player(3), first.voting.id, true, false);
  expect((await view(host)).voting!.ballots).toContainEqual(expect.objectContaining({ seat: 3, raised: true }));
  expect((await view(player(3))).voting!.ballots).toEqual([expect.objectContaining({ seat: 3, raised: true })]);
  expect((await view(player(1))).voting!.ballots.map(b => b.seat)).toEqual([1]);
  await first.finish();
  for (const actor of [observer, player(1), player(3)]) {
    expect(await view(actor)).toMatchObject({ tallyConcealed: true, pendingExecution: null, nominations: [
      { nominator: 1, nominee: 2, visibility: 'blind', tallyConcealed: true },
    ] });
    expect((await view(actor)).nominations[0]).not.toHaveProperty('votes');
    const events = await journal(actor);
    expect(events.some(e => e.event.type === 'vote.completed')).toBe(true);
    expect(events.some(e => ['vote.settled', 'vote.cast'].includes(e.event.type))).toBe(false);
    expect(events.map(e => e.seq)).toEqual(events.map((_, i) => i + 1));
  }
  expect((await view(host)).nominations[0]).toMatchObject({ votes: 1 });
  await nominate(2, 3);
  const second = await ballot();
  await manager.setVote(room.id, player(2), second.voting.id, true, false);
  expect((await view(observer)).voting!.ballots).toContainEqual(expect.objectContaining({ seat: 2, raised: true }));
  await second.finish();
  expect((await view(observer)).nominations[1]).toEqual({ nominator: 2, nominee: 3, visibility: 'public', tallyConcealed: true });
  expect((await journal(observer)).some(e => e.event.type === 'vote.handsShown')).toBe(true);
});

it('uses public nomination limits and forwards a dead actor’s numeric AI vote without spending their token', async () => {
  const { manager, room, view, ai, dispatch, nominate, ballot } = await start({ id: 'rights-fixture', team: 'minion', hooks: {
    passive: { dayPolicy: (_ctx, target) => target.seat === 1 ? rights : undefined },
  }, dayAbilities: { publicPolicy: ({seat}) => seat === 1 ? rights : undefined } });
  await dispatch({ type: 'storytellerKill', target: 1 }).completed;
  expect((await view(player(1))).self?.dayPolicy).toEqual(rights);
  expect((await view(observer)).self).toBeUndefined();
  expect((await ai(1)).find(p => p.task.kind === 'nominate')?.task).toMatchObject({ candidates: [1, 2, 3, 4, 5] });
  await nominate(1, 2);
  const first = await ballot();
  const plan = (await ai(1)).find(p => p.task.kind === 'vote')!;
  expect(plan.task).toMatchObject({ isDead: true, canRaise: true, maxVotes: 2, consumeDeadVote: false });
  const answer = parseDecisionAnswer({ kind: 'vote', raised: true, useDeadVote: false, votes: 2 }, plan.task);
  const gameId = (await view(player(1))).id as GameId;
  const binding = createSeatActionBindings(manager).bind(player(1), room.id, gameId, 1);
  const submit = () => binding.execute('two-votes', actionCommand(plan, answer, 'two-votes'), () => true).completed;
  await submit();
  await submit();
  for (const invalid of [-1, 0.5, 3, Number.MAX_SAFE_INTEGER + 1]) {
    await expect(manager.setVote(room.id, player(1), first.voting.id, true, false, invalid)).rejects.toThrow();
  }
  await first.finish();
  expect((await view(host)).nominations[0]).toMatchObject({ votes: 2 });
  expect((await view(player(1))).players[0]?.deadVoteAvailable).toBe(true);
  const history = await manager.getSeatHistory(room.id, player(1), gameId, 1);
  expect(history.events.filter(e => e.kind === 'vote')).toEqual([expect.objectContaining({ votes: 2 })]);
  expect((await ai(1)).find(p => p.task.kind === 'nominate')?.task).toMatchObject({ candidates: [1, 3, 4, 5] });
  await nominate(1, 3);
  const second = await ballot();
  await second.finish();
  expect((await ai(1)).some(p => p.task.kind === 'nominate')).toBe(false);
});

it('publishes announced life and ability facts while acceptance is waiting, then resumes the original receipt once', async () => {
  let release!: () => void;
  const suspended = new Promise<void>(resolve => { release = resolve; });
  let calls = 0;
  const { view, journal, dispatch, nominate } = await start({ id: 'acceptance-fixture', team: 'minion', hooks: {
    onNomination: async (ctx, event) => {
      calls++;
      await ctx.kill(event.nominator);
      await ctx.announceLife(event.nominator);
      await ctx.announce('A public fact', { key: 'sample', seat: 1, value: true });
      await suspended;
      throw new Error('acceptance interrupted');
    },
  } });
  const work = nominate(1, 2);
  void work.catch(() => {});
  try {
    await expect.poll(async () => (await journal(observer)).some(e => e.event.type === 'ability.announced')).toBe(true);
    expect((await view(observer)).players[0]).toMatchObject({ alive: false });
  } finally { release(); }
  await expect(work).rejects.toThrow('acceptance interrupted');
  expect(await view(host)).toMatchObject({ lifecycle: 'running', dayStage: 'accepting', pendingNomination: { nominator: 1, nominee: 2 } });
  await expect(dispatch({ type: 'endDay' }).completed).rejects.toThrow();
  await dispatch({ type: 'nominate', nominee: 2 }, player(1)).completed;
  expect(await view(host)).toMatchObject({ lifecycle: 'running', dayStage: 'debate' });
  expect(calls).toBe(1);
  expect((await journal(observer)).filter(e => e.event.type === 'nomination.made')).toHaveLength(1);
});

it('resumes a completed ballot after an execution listener failure without reopening hands or repeating death', async () => {
  let post = 0;
  let execution = 0;
  const { view, journal, dispatch, nominate, ballot } = await start({ id: 'execution-fixture', team: 'minion', hooks: {
    onPostVote: async (_ctx, event) => { post++; return { immediateExecution: event.nominee }; },
    onExecution: async () => { execution++; throw new Error('after death'); },
  } });
  await nominate(1, 2);
  const first = await ballot();
  await expect(first.finish()).rejects.toThrow('after death');
  expect(await view(host)).toMatchObject({ lifecycle: 'running', dayStage: 'debate' });
  for (const type of ['endDay', 'execute'] as const) await expect(dispatch({ type }).completed).rejects.toThrow();
  await dispatch({ type: 'startVote' }).completed;
  expect(await view(host)).toMatchObject({ lifecycle: 'running', dayStage: 'complete', executedToday: true, executionResolved: true, voting: null });
  expect(post).toBe(1);
  expect(execution).toBe(1);
  expect((await journal(host)).filter(e => e.event.type === 'death.resolved')).toHaveLength(1);
});

it('fails closed when the death resolver itself stops before a receipt can be recorded', async () => {
  let deaths = 0;
  const { view, dispatch, nominate, ballot } = await start({ id: 'death-fixture', team: 'minion', hooks: {
    onPostVote: async (_ctx, event) => ({ immediateExecution: event.nominee }),
    onDeath: async () => { deaths++; throw new Error('inside death'); },
  } });
  await nominate(1, 4);
  const first = await ballot();
  await expect(first.finish()).rejects.toThrow('inside death');
  expect((await view(host)).lifecycle).toBe('failed');
  await expect(dispatch({ type: 'startVote' }).completed).rejects.toThrow();
  expect(deaths).toBe(1);
});

it('accepts the numeric-only and legacy wire forms and rejects conflicting, fractional or missing votes', async () => {
  const { clientRequestSchema, PROTOCOL_VERSION } = await import('@ticktale/protocol');
  const parse = (fields: object) => clientRequestSchema.safeParse({ version: PROTOCOL_VERSION, kind: 'request', requestId: 'vote-test', type: 'vote.set',
    payload: { roomId: '100001', voteId: 'vote-test', ...fields } }).success;
  for (const fields of [{ votes: 2 }, { votes: 0 }, { raised: true, useDeadVote: true }]) expect(parse(fields)).toBe(true);
  for (const fields of [{}, { votes: 1.5 }, { raised: true, votes: 0 }, { raised: false, votes: 2 }]) expect(parse(fields)).toBe(false);
});

it('keeps blind ghost spending and other seats’ live and reconnect observations identical to abstaining', async () => {
  async function scenario(raised: boolean) {
    const { manager, room, view, journal, dispatch, nominate, ballot } = await start({id: 'veil-test', team: 'minion',
      hooks: {passive: {voteVisibility: () => 'blind'}}});
    await dispatch({type: 'storytellerKill', target: 3}).completed;
    await nominate(1, 2);
    const {voting, finish} = await ballot();
    const before = await view(observer);
    if (raised) await manager.setVote(room.id, player(3), voting.id, true, true);
    expect(await view(observer)).toEqual(before);
    await finish();
    const game = await view(player(1));
    const owner = await view(player(3));
    const truth = await view(host);
    expect(game.players[2]?.deadVoteAvailable).toBe(true);
    expect(owner.players[2]?.deadVoteAvailable).toBe(!raised);
    expect(truth.players[2]?.deadVoteAvailable).toBe(!raised);
    const gameId = game.id as GameId;
    const seatHistory = await manager.getSeatHistory(room.id, player(1), gameId, 1);
    const ownHistory = await manager.getSeatHistory(room.id, player(3), gameId, 3);
    expect(ownHistory.events.filter(e => e.kind === 'vote')).toHaveLength(raised ? 1 : 0);
    return {game, history: seatHistory.events, publicJournal: await journal(observer), publicView: await view(observer)};
  }
  expect(await scenario(true)).toEqual(await scenario(false));
});

it('keeps the vote cap shown when the gateway opened even when a policy changes during debate or voting', async () => {
  let cap = 2;
  const {manager, room, view, nominate, ballot} = await start({id: 'cap-fixture', team: 'minion',
    dayAbilities: {publicPolicy: () => ({maxVotesPerNomination: cap})}, hooks: {passive: {dayPolicy: () => ({maxVotesPerNomination: cap})}}});
  await nominate(1, 2);
  const first = await ballot();
  cap = 1;
  expect((await view(player(1))).self?.dayPolicy?.maxVotesPerNomination).toBe(2);
  await manager.setVote(room.id, player(1), first.voting.id, true, false, 2);
  await first.finish();
  expect((await view(host)).nominations[0]?.votes).toBe(1);
  await nominate(2, 3);
  const next = await ballot();
  expect((await view(player(1))).self?.dayPolicy?.maxVotesPerNomination).toBe(1);
  await expect(manager.setVote(room.id, player(1), next.voting.id, true, false, 2)).rejects.toThrow();
  await next.finish();
});

it.each(['acceptance', 'completion'] as const)('fails closed for a nested death interrupted inside a %s listener', async stage => {
  let calls = 0;
  const game = await start({id: 'nested-death', team: 'minion', hooks: {
    onNomination: async ctx => { if (stage === 'acceptance') await ctx.kill(ctx.self); },
    onPostVote: async ctx => { if (stage === 'completion') await ctx.kill(ctx.self); },
    onDeath: async () => { calls++; throw Error('nested death interrupted'); },
  }});
  if (stage === 'acceptance') await expect(game.nominate(1, 2)).rejects.toThrow('nested death interrupted');
  else {
    await game.nominate(1, 2);
    await expect((await game.ballot()).finish()).rejects.toThrow('nested death interrupted');
  }
  expect((await game.view(host)).lifecycle).toBe('failed');
  await expect(game.dispatch({type: 'nominate', nominee: 2}, player(1)).completed).rejects.toThrow();
  await expect(game.dispatch({type: 'startVote'}).completed).rejects.toThrow();
  expect(calls).toBe(1);
});

it.each([0, 2])('uses delivery order for nomination admission, ballot order and the gateway at public cap %i', async cap => {
  let resume!: () => void;
  const gate = new Promise<void>(resolve => { resume = resolve; });
  const game = await start({id: 'delivery-order', team: 'minion', dayAbilities: {
    publicPolicy: ({seat, entries}) => {
      if (seat !== 3) return;
      const last = entries.findLast(entry => ['ability.announced', 'nomination.made'].includes(entry.event.type));
      const limit = last?.event.type === 'nomination.made' ? cap : 2 - cap;
      return {maxVotesPerNomination: limit, maxNominationsPerDay: limit};
    },
  }, hooks: {
    passive: {dayPolicy: () => ({maxVotesPerNomination: 2, maxNominationsPerDay: 2})},
    onNomination: async ctx => { await ctx.announce('Policy event'); await gate; },
  }});
  const nomination = game.nominate(1, 2);
  try { await expect.poll(async () => (await game.journal(player(3))).some(entry => entry.event.type === 'ability.announced')).toBe(true); }
  finally { resume(); }
  await nomination;
  expect((await game.view(player(3))).self?.dayPolicy?.maxVotesPerNomination).toBe(cap);
  const first = await game.ballot();
  expect(first.voting.order.includes(3)).toBe(cap > 0);
  if (cap) await game.manager.setVote(game.room.id, player(3), first.voting.id, true, false, cap);
  else await expect(game.manager.setVote(game.room.id, player(3), first.voting.id, true, false, 1)).rejects.toThrow();
  await first.finish();
  expect((await game.view(host)).nominations[0]?.votes).toBe(cap);
  expect((await game.view(player(3))).self?.nominationCandidates?.includes(1)).toBe(cap > 0);
  if (cap) await game.nominate(3, 1);
  else await expect(game.dispatch({type: 'nominate', nominee: 1}, player(3)).completed).rejects.toThrow();
});
