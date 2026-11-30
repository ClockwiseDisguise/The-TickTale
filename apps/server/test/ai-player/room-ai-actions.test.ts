import { expect, it, vi } from 'vitest';
import { baron, gossip, moonchild, spy, recluse, slayer } from '@ticktale/characters';
import { createDecisionGateway, type DecisionGateway } from '@ticktale/core';
import type { RoomId, AccountId, RoleId } from '@ticktale/core';
import { createInMemoryRoomRepository, createInMemoryJoinThrottle, createRoomManager, type RoomManager } from '@ticktale/room';
import { createTestRandom, createTestRegistry, createTestRoomKeyHasher, createHumanRoom, setTestPreset, startTestGame, createTestGameIds } from '../../../../packages/room/test/test-kit.js';
import { planPlayerActions, actionCommand, createSeatActionBindings, shortcutVoteAnswer } from '../../src/application/ai-player/runtime/room-ai-actions.js';
import { createInitialPlayerState } from '@ticktale/llm/player';
import { playerTiming } from '../../src/application/ai-player/runtime/player-timing.js';
import { mapGameSnapshot } from '../../src/application/rooms/view-mapper.js';
import type { SnapshotDto } from '@ticktale/protocol';

const host = 'host' as AccountId, actor = 'p1' as AccountId, rid = '123456' as RoomId;
const roles = ['washerwoman', 'librarian', 'investigator', 'poisoner', 'imp'] as const;

function voteFixture(overrides: { alive?: boolean; canRaise?: boolean; nominator?: number; nominee?: number; aliveCount?: number } = {}) {
  const { alive = false, canRaise = true, nominator = 2, nominee = 3, aliveCount = 5 } = overrides;
  const snapshot = { room: { status: 'playing' }, setup: {}, game: {
    id: 'g', lifecycle: 'running', phase: 'day', dayStage: 'vote', self: { seat: 1, role: 'washerwoman', alignment: 'good' },
    players: Array.from({ length: aliveCount + (alive ? 0 : 1) }, (_, i) => ({ seat: i + 1, alive: i === 0 ? alive : true })),
    voting: { id: 'v', nominator, nominee, order: [2, 3, 4, 5, 6, 1], cursor: 5, threshold: 3, deadline: 10000, ballots: [] }, nominations: [], decisions: [],
  } } as unknown as SnapshotDto;
  const plan = { key: 'vote-v', voteId: 'v', task: { kind: 'vote' as const, nominator, nominee, isDead: !alive, deadVoteAvailable: !alive, canRaise } };
  return { snapshot, plan, state: createInitialPlayerState([2, 3, 4, 5, 6], { cardId: 'test' }) };
}

it('keeps nomination opportunity keys stable for the day while refreshing candidates', () => {
  const snapshot = voteFixture({ alive: true }).snapshot;
  const game = snapshot.game!;
  Object.assign(game, { dayNumber: 2, dayStage: 'nominations', phaseDeadline: 10000, voting: null, executionResolved: false, executedToday: false });
  const before = planPlayerActions(snapshot, false, 1000).find(plan => plan.task.kind === 'nominate')!;
  game.nominations.push({ nominator: 2, nominee: 3, votes: 0, result: 'rejected' });
  const after = planPlayerActions(snapshot, false, 1000).find(plan => plan.task.kind === 'nominate')!;
  expect(before.key).toBe('nominate-2');
  expect(after.key).toBe(before.key);
  expect(after.task).toMatchObject({ candidates: [1, 2, 4, 5] });
});

it.each([
  [{ canRaise: false, nominator: 1 }, false, false],
  [{ alive: true, nominator: 1 }, true, false],
  [{ nominator: 1 }, true, true],
  [{ nominee: 1 }, false, false],
  [{}, false, false],
] as const)('shortcuts vote policy from only legal own-seat and public facts %#', (options, raised, useDeadVote) => {
  const { snapshot, plan, state } = voteFixture(options);
  expect(shortcutVoteAnswer(snapshot, plan, state)).toEqual({ kind: 'vote', raised, useDeadVote });
});

it('keeps endgame, intended targets, disabled early filtering and pivotal dead votes for the model', () => {
  const { snapshot, plan, state } = voteFixture();
  expect(shortcutVoteAnswer(snapshot, plan, state, { ...playerTiming, voteShortCircuitEarlyDeadVote: false })).toBeUndefined();
  expect(shortcutVoteAnswer(voteFixture({ aliveCount: 4 }).snapshot, plan, state)).toBeUndefined();
  expect(shortcutVoteAnswer(snapshot, plan, { ...state, strategy: { ...state.strategy, push: { target: 3 } } })).toBeUndefined();
  snapshot.game!.voting!.ballots = [{ seat: 2, raised: true, counted: true }, { seat: 4, raised: true }];
  expect(shortcutVoteAnswer(snapshot, plan, state)).toBeUndefined();
  snapshot.game!.nominations.push({ nominator: 4, nominee: 5, votes: 3, result: 'passed' });
  snapshot.game!.voting!.ballots.push({ seat: 5, raised: true });
  expect(shortcutVoteAnswer(snapshot, plan, state)).toBeUndefined();
});

it('preserves an explicit perceived-role exception for tactical self voting', () => {
  const { snapshot, plan, state } = voteFixture({ nominee: 1 });
  snapshot.game!.self!.role = 'goblin';
  expect(shortcutVoteAnswer(snapshot, plan, state)).toBeUndefined();
});

it('keeps a potentially pivotal dead vote when other seats have not yet been counted', () => {
  const { snapshot, plan, state } = voteFixture();
  snapshot.game!.voting!.cursor = 0;
  expect(shortcutVoteAnswer(snapshot, plan, state)).toBeUndefined();
});

it('keeps a dead vote when crossing the threshold still cannot tie or replace the leading execution', () => {
  const { snapshot, plan, state } = voteFixture();
  snapshot.game!.nominations.push({ nominator: 4, nominee: 5, votes: 5, result: 'passed' });
  snapshot.game!.voting!.ballots = [{ seat: 2, raised: true, counted: true }, { seat: 4, raised: true, counted: true }];
  expect(shortcutVoteAnswer(snapshot, plan, state)).toEqual({ kind: 'vote', raised: false, useDeadVote: false });
});

it('still raises a Goblin nominator vote against another seat', () => {
  const { snapshot, plan, state } = voteFixture({ nominator: 1, alive: true });
  snapshot.game!.self!.role = 'goblin';
  expect(shortcutVoteAnswer(snapshot, plan, state)).toEqual({ kind: 'vote', raised: true, useDeadVote: false });
});
function managerFor(registry = createTestRegistry(), repository = createInMemoryRoomRepository(), gateway?: DecisionGateway) {
  return createRoomManager({ registry, repository, random: createTestRandom(), manualProgression: true, createGateway: gateway ? () => gateway : undefined,
    roomId: () => rid, gameId: createTestGameIds(), now: () => 1000, keys: createTestRoomKeyHasher(), joinThrottle: createInMemoryJoinThrottle() });
}
async function startRoom(manager: RoomManager, roles: readonly RoleId[]) {
  const room = await createHumanRoom(manager, { accountId: host, displayName: host }, { title: 'test', roomKey: 'Night-26', seatCount: 5 });
  for (const [index, role] of roles.entries()) {
    const accountId = ('p' + (index + 1)) as AccountId;
    await manager.join(room.id, { accountId, displayName: accountId }, 'Night-26');
    await manager.sit(room.id, accountId, index + 1);
    setTestPreset(manager, room.id, index + 1, role);
  }
  await manager.setScript(rid, host, { id: 'custom', name: 'test', roles: [...roles], minPlayers: 5, maxPlayers: 5 });
  return (await startTestGame(manager, rid, host).completed).gameId;
}
it('passes optional role and empty targets through the real player decision gateway and advances the night', async () => {
  const registry = createTestRegistry();
  const results: unknown[] = [];
  const gateway = createDecisionGateway();
  registry.register({ id: 'washerwoman', team: 'townsfolk', firstNightOrder: 1, hooks: { onFirstNight: async ctx => {
    results.push(await ctx.choose.role({ prompt: '原始问题', optional: true, candidates: [{ id: 'imp', name: 'imp', team: 'demon' }] }));
    results.push(await ctx.choose.players({ prompt: 'targets', candidates: ctx.players, count: 2, optional: true }));
    results.push(await gateway.open({ kind: 'choose', ownerSeat: ctx.self.seat,
      question: { type: 'chooseAlignment', prompt: 'alignment' }, parse(value) {
        if (value !== 'evil' && value !== 'good') throw Error('invalid alignment');
        return value;
      } }));

  } } });
  const manager = managerFor(registry, createInMemoryRoomRepository(), gateway);
  const gameId = await startRoom(manager, roles);
  const night = manager.dispatch(rid, host, { type: 'enterNight' });
  try {
    const bound = createSeatActionBindings(manager).bind(actor, rid, gameId, 1);
    const read = async () => ({ room: { status: 'playing' }, setup: {}, game: mapGameSnapshot(await manager.getGameSnapshot(rid, actor)) }) as SnapshotDto;
    for (const kind of ['chooseRole', 'choosePlayers', 'chooseAlignment'] as const) {
      await expect.poll(async () => (await read()).game?.decisions[0]?.type).toBe(kind === 'choosePlayers' ? 'choosePlayer' : kind);
      const plan = planPlayerActions(await read(), false, 1000)[0]!;
      const answer = kind === 'chooseRole' ? { kind, roleId: null } as const : kind === 'choosePlayers' ? { kind, seats: [] } as const : { kind, alignment: 'evil' } as const;
      if (kind === 'chooseRole') expect(plan.task).toMatchObject({ prompt: '原始问题', allowSkip: true });
      const command = actionCommand(plan, answer, kind);
      if (kind === 'choosePlayers') for (const seats of [[1, 1], [1, 2, 3], [9]]) {
        await expect(bound.execute('invalid-' + seats.join('-'), { type: 'decision.answer', decisionId: plan.decisionId!, answer: seats }, () => true).accepted).rejects.toThrow();
      }
      const denied = createSeatActionBindings(manager).bind(actor, rid, 'old-game', 1).execute('late', command, () => true);
      await expect(denied.accepted).rejects.toThrow();
      const execution = bound.execute(kind, command, () => true);
      await expect(execution.accepted).resolves.toMatchObject({ operationId: kind, gameId, playerId: actor });
      await execution.completed;
    }
    await night.completed;
    expect(results).toEqual([undefined, undefined, 'evil']);
  } finally { manager.dispose(); }
});

it('rejects a suspended public claim after its room code and actor are reused for a new game', async () => {
  const repository = createInMemoryRoomRepository();
  const manager = managerFor(createTestRegistry(), repository);
  try {
    const first = await startRoom(manager, roles);
    await manager.dispatch(rid, host, { type: 'enterNight' }).completed;
    await manager.dispatch(rid, host, { type: 'enterDay' }).completed;
    const read = repository.find.bind(repository);
    let release!: () => void;
    const held = new Promise<void>(resolve => { release = resolve; });
    vi.spyOn(repository, 'find').mockImplementationOnce(async id => {
      const old = await read(id);
      await held;
      return old;
    });
    const claim = { type: 'publicClaim', claim: { type: 'slayer', target: 2, intentId: 'late' } } as const;
    const delayed = createSeatActionBindings(manager).bind(actor, rid, first, 1).execute('late', claim, () => true);
    await manager.dispatch(rid, host, { type: 'forceEnd', winner: 'good', reason: 'end' }).completed;
    await manager.close(rid, host);
    const second = await startRoom(manager, roles);
    expect(second).not.toBe(first);
    await manager.dispatch(rid, host, { type: 'enterNight' }).completed;
    await manager.dispatch(rid, host, { type: 'enterDay' }).completed;
    release();
    await expect(delayed.accepted).rejects.toMatchObject({ code: 'game-not-started' });
    expect((await manager.getGameSnapshot(rid, host)).pendingDeclarationReview).toBeUndefined();
  } finally { manager.dispose(); }
});

it('keeps the real nomination, vote and declaration acceptance independent of storyteller settlement', async () => {
  const registry = createTestRegistry(); registry.register(slayer);
  const manager = managerFor(registry);
  try {
    const gameId = await startRoom(manager, ['slayer', ...roles.slice(1)]);
    const bindings = createSeatActionBindings(manager);
    const bound = bindings.bind(actor, rid, gameId, 1);
    await manager.dispatch(rid, host, { type: 'enterNight' }).completed;
    await manager.dispatch(rid, host, { type: 'enterDay' }).completed;
    const snapshot = { room: { status: 'playing' }, setup: {}, game: mapGameSnapshot(await manager.getGameSnapshot(rid, actor)) } as SnapshotDto;
    const slayerPlan = planPlayerActions(snapshot, false, 1000).find(p => p.ability === 'slayer')!;
    await manager.chatSend(rid, actor, { kind: 'public' }, '我开枪');
    expect((await manager.getGameSnapshot(rid, host)).pendingDeclarationReview).toBeUndefined();
    await manager.dispatch(rid, host, { type: 'nominations' }).completed;
    const nomination = bound.execute('n', { type: 'nominate', nominee: 2 }, () => true);
    await nomination.accepted;
    const pending = async () => (await manager.pendingDecisions(rid, host))[0];
    await expect.poll(pending).toBeDefined();
    expect((await manager.pendingDecisions(rid, actor))).toEqual([]);
    await manager.answerDecision(rid, host, (await pending())!.id, { confirmed: true });
    await nomination.completed;
    const ballot = manager.dispatch(rid, host, { type: 'startVote' });
    await ballot.accepted;
    const vote = async () => (await manager.getGameSnapshot(rid, actor)).voting;
    await expect.poll(vote).toBeTruthy();
    const voteId = (await vote())!.id;
    await bound.execute('v', { type: 'vote.set', voteId, raised: true, useDeadVote: false }, () => true).accepted;
    const reconnected = bindings.bind(actor, rid, gameId, 1);
    await reconnected.execute('v', { type: 'vote.set', voteId, raised: false, useDeadVote: false }, () => true).accepted;
    expect(await reconnected.lookup('v')).toMatchObject({ accepted: true, operationId: 'v' });
    expect((await vote())?.ballots.find(row => row.seat === 1)?.raised).toBe(true);
    const claim = actionCommand(slayerPlan, { kind: 'ability', optionId: '2' }, 'shot');
    const shot = bound.execute('shot', claim, () => true);
    let done = false;
    void shot.completed.then(() => { done = true; }, () => {});
    await shot.accepted;
    expect(done).toBe(false);
    await expect.poll(async () => (await manager.getGameSnapshot(rid, host)).pendingDeclarationReview).toBeTruthy();
    const review = (await manager.getGameSnapshot(rid, host)).pendingDeclarationReview!;
    expect(review).toMatchObject({ actor: 1, claim: { target: 2 } });
    await manager.dispatch(rid, host, { type: 'reviewDeclaration', id: review.id, actor: 1, day: review.day, allow: true }).completed;
    const ruling = async () => (await manager.pendingDecisions(rid, host)).find(d => d.kind === 'storyteller');
    await expect.poll(ruling).toBeDefined();
    await manager.answerDecision(rid, host, (await ruling())!.id, { confirmed: true });
    await shot.completed;
    expect((await manager.getGameSnapshot(rid, actor)).declarationResult).toMatchObject({ ability: 'slayer', target: 2, intentId: 'shot' });
    expect(bound.execute('shot', claim, () => true)).toBe(shot);
    for (let index = 0; index < 5; index++) await manager.advanceVote(rid, host, voteId);
    await ballot.completed;
  } finally { manager.dispose(); }
});

it.each(['day', 'night'])('offers the real Moonchild declaration on the day of its %s death', async when => {
  const registry = createTestRegistry();
  for (const plugin of [baron, moonchild, recluse]) registry.register(plugin);
  if (when === 'night') registry.register({ id: 'imp', team: 'demon', firstNightOrder: 1,
    hooks: { onFirstNight: async ctx => { await ctx.kill(ctx.players[0]!); } } });
  const manager = managerFor(registry);
  try {
    const gameId = await startRoom(manager, ['moonchild', 'washerwoman', 'recluse', 'baron', 'imp']);
    await manager.dispatch(rid, host, { type: 'enterNight' }).completed;
    await manager.dispatch(rid, host, { type: 'enterDay' }).completed;
    const read = async () => ({ room: { status: 'playing' }, setup: {}, game: mapGameSnapshot(await manager.getGameSnapshot(rid, actor)) }) as SnapshotDto;
    if (when === 'day') {
      expect(planPlayerActions(await read(), false, 1000)).toEqual([]);
      await manager.dispatch(rid, host, { type: 'storytellerKill', target: 1 }).completed;
    }
    const history = await manager.getSeatHistory(rid, actor, gameId, 1);
    const death = history.events.some(e => e.kind === 'journal' && e.entry.day === 1 && e.entry.audience.kind === 'public'
      && e.entry.event.type === 'life.announced' && e.entry.event.seat === 1 && !e.entry.event.alive);
    const snapshot = await read();
    if (when === 'night') expect(snapshot.game?.dawn?.deaths).toContain(1);
    else expect(death).toBe(true);
    const plan = planPlayerActions(snapshot, when === 'day' && death, 1000).find(p => p.ability === 'moonchild')!;
    expect(plan.task).toMatchObject({ kind: 'ability', options: expect.arrayContaining([{ id: '2', description: expect.any(String) }]) });
    const bound = createSeatActionBindings(manager).bind(actor, rid, gameId, 1);
    const op = bound.execute('moon', actionCommand(plan, { kind: 'ability', optionId: '2' }, 'moon'), () => true);
    await op.accepted;
    await expect.poll(async () => (await manager.getGameSnapshot(rid, host)).pendingDeclarationReview).toBeTruthy();
    const review = (await manager.getGameSnapshot(rid, host)).pendingDeclarationReview!;
    expect(review.claim).toMatchObject({ type: 'moonchild', target: 2, intentId: 'moon' });
    await manager.dispatch(rid, host, { type: 'reviewDeclaration', id: review.id, actor: 1, day: review.day, allow: true }).completed;
    await op.completed;
    expect((await read()).game?.declarationResult).toMatchObject({ ability: 'moonchild', target: 2 });
    expect(planPlayerActions(await read(), true, 1000).some(p => p.ability === 'moonchild')).toBe(false);
  } finally { manager.dispose(); }
});

it('opens a real Spy grant only for its owner, records one display, and finishes the waiting night', async () => {
  const registry = createTestRegistry(); registry.register(spy);
  const manager = managerFor(registry);
  try {
    const gameId = await startRoom(manager, ['spy', 'washerwoman', 'investigator', 'librarian', 'imp']);
    const night = manager.dispatch(rid, host, { type: 'enterNight' });
    const player = createSeatActionBindings(manager).bind(actor, rid, gameId, 1);
    const other = createSeatActionBindings(manager).bind('p2' as AccountId, rid, gameId, 2);
    const pending = async () => (await manager.pendingDecisions(rid, host))[0];
    await expect.poll(pending).toBeDefined();
    await expect(player.execute('early', { type: 'grimoire.open', grantId: 'none' }, () => true).accepted).rejects.toThrow();
    await manager.answerDecision(rid, host, (await pending())!.id, { confirmed: true });
    const grantId = (await manager.getGameSnapshot(rid, actor)).grimoire!.id!;
    await expect(other.execute('wrong', { type: 'grimoire.open', grantId }, () => true).accepted).rejects.toThrow();
    await player.execute('open', { type: 'grimoire.open', grantId }, () => true).accepted;
    expect((await manager.getGameSnapshot(rid, actor)).grimoire?.state).toBe('viewing');
    await player.execute('finish', { type: 'grimoire.finish', grantId }, () => true).accepted;
    await night.completed;
    const own = await manager.getSeatHistory(rid, actor, gameId, 1);
    const theirs = await manager.getSeatHistory(rid, 'p2' as AccountId, gameId, 2);
    expect(own.events.filter(e => e.kind === 'journal' && e.grimoire)).toHaveLength(1);
    expect(theirs.events.filter(e => e.kind === 'journal' && e.grimoire)).toEqual([]);
  } finally { manager.dispose(); }
});

it('admits an AI Gossip option as a real public declaration and stops planning after its daily quota is used', async () => {
  const registry = createTestRegistry(); registry.register(gossip);
  const manager = managerFor(registry);
  try {
    const gameId = await startRoom(manager, ['gossip', ...roles.slice(1)]);
    await manager.dispatch(rid, host, { type: 'enterNight' }).completed;
    await manager.dispatch(rid, host, { type: 'enterDay' }).completed;
    const read = async () => ({ room: { status: 'playing' }, setup: {}, game: mapGameSnapshot(await manager.getGameSnapshot(rid, actor)) }) as SnapshotDto;
    const plan = planPlayerActions(await read(), false, 1000).find(plan => plan.ability === 'gossip');
    expect(plan).toBeDefined();
    const command = actionCommand(plan!, { kind: 'ability', optionId: 'seat-2-evil' }, 'ai-gossip');
    const bound = createSeatActionBindings(manager).bind(actor, rid, gameId, 1);
    const declaration = bound.execute('ai-gossip', command, () => true);
    await declaration.accepted;
    await expect.poll(async () => (await manager.getGameSnapshot(rid, host)).pendingDeclarationReview).toBeTruthy();
    const review = (await manager.getGameSnapshot(rid, host)).pendingDeclarationReview!;
    expect(review.claim).toEqual({ type: 'custom', tag: 'gossip', text: '2号是邪恶阵营。' });
    await manager.dispatch(rid, host, { type: 'reviewDeclaration', id: review.id, actor: 1, day: review.day, allow: true }).completed;
    const ruling = async () => (await manager.pendingDecisions(rid, host)).find(decision => decision.kind === 'storyteller');
    await expect.poll(ruling).toBeDefined();
    await manager.answerDecision(rid, host, (await ruling())!.id, true);
    await declaration.completed;
    const after = await read();
    expect(after.game?.self?.usedDeclarationsToday).toContain('gossip');
    expect(planPlayerActions(after, false, 1000).some(plan => plan.ability === 'gossip')).toBe(false);
    const history = await manager.getSeatHistory(rid, actor, gameId, 1);
    expect(history.events.some(event => event.kind === 'journal' && event.entry.event.type === 'public.claim'
      && event.entry.event.claim.type === 'custom' && event.entry.event.claim.tag === 'gossip')).toBe(true);
    expect(bound.execute('ai-gossip', command, () => true)).toBe(declaration);
  } finally { manager.dispose(); }
});
