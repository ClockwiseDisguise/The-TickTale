import { expect, it, vi } from 'vitest';
import { barber, baron, geling, gossip, imp, moonchild, spy, recluse, slayer, yishi } from '@ticktale/characters';
import { createDecisionGateway, type DecisionGateway } from '@ticktale/core';
import type { RoomId, AccountId, RoleId } from '@ticktale/core';
import { createInMemoryRoomRepository, createInMemoryJoinThrottle, createRoomManager, type RoomManager } from '@ticktale/room';
import { createTestRandom, createTestRegistry, createTestRoomKeyHasher, createHumanRoom, setTestPreset, startTestGame, createTestGameIds } from '../../../../packages/room/test/test-kit.js';
import { planPlayerActions, actionCommand, createSeatActionBindings, defaultAnswer, shortcutVoteAnswer } from '../../src/application/ai-player/runtime/room-ai-actions.js';
import { buildTurnContract, createInitialPlayerState, parseTurnOutput } from '@ticktale/llm/player';
import { mapGameSnapshot } from '../../src/application/rooms/view-mapper.js';
import type { SnapshotDto } from '@ticktale/protocol';
import { reviewDeclarationInRoomForTest } from '../../../../packages/room/test/day-test-helpers.js';
import { declarationClock } from '../support/declaration-clock.js';
import { renderJournalEntry } from '@ticktale/characters/journal-text';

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
  return { snapshot, plan };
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

it('炼金术士 AI 按本人获知的蛊雕配方，在处决后只猜公开存活者', () => {
  const snapshot = voteFixture({ alive:true }).snapshot;
  const game = snapshot.game!;
  Object.assign(game,{ dayNumber:2,dayStage:'complete',executedToday:false,voting:null });
  Object.assign(game.self!,{ role:'alchemist',dayAbilities:[{role:'alchemist',guessRole:'gudiao',remaining:1,epoch:'e2'}] });
  Object.assign(game.players[1]!,{alive:false});
  const guess = () => planPlayerActions(snapshot,false,1000).find(plan => plan.ability==='alchemist');
  expect(guess()).toBeUndefined();
  Object.assign(game,{executedToday:true});
  const plan = guess()!;
  expect(plan.task).toMatchObject({kind:'ability',allowSkip:true});
  expect(()=>actionCommand(plan,{kind:'ability',optionId:'2'},'invalid')).toThrow();
  expect(actionCommand(plan,{kind:'ability',optionId:'3'},'guess')).toMatchObject({
    type:'publicClaim',claim:{type:'custom',tag:'alchemist-gudiao',text:'3'},
  });
  Object.assign(game.self!,{dayAbilities:[]});
  expect(guess()).toBeUndefined();
});

it('失忆者 AI 只从公开目录和部分能力描述中私下猜测，与其他私访分别计次', () => {
  const snapshot = voteFixture({ alive: true }).snapshot;
  Object.assign(snapshot.game!, { dayNumber: 1, dayStage: 'chat', voting: null });
  const ability = { role: 'amnesiac', epoch: 'a1', remaining: 1 };
  Object.assign(snapshot.game!.self!, { role: 'amnesiac', dayAbilities: [ability, { role: 'privateQuestion', epoch: 'a2', remaining: 1 }] });
  const plans = () => planPlayerActions(snapshot, false, 1000);
  const guess = plans().find(plan => plan.ability === 'amnesiac')!;
  expect(guess.task).toMatchObject({ kind: 'ability', allowSkip: true });
  expect(() => actionCommand(guess, { kind: 'ability', optionId: '失忆者' }, 'bad')).toThrow();
  expect(actionCommand(guess, { kind: 'ability', optionId: '共情者' }, 'guess'))
    .toEqual({ type: 'privateVisit', request: { type: 'amnesiac', question: '共情者' }, intentId: 'guess' });
  ability.remaining = 0;
  expect(plans().some(plan => plan.ability === 'amnesiac')).toBe(false);
  const action = plans().find(plan => plan.ability === 'privateQuestion')!;
  expect(JSON.stringify(action)).not.toMatch(/artist|艺术家/);
  expect(actionCommand(action, {kind: 'ability', optionId: '1'}, 'ask')).toMatchObject({
    type: 'privateVisit', request: { type: 'privateQuestion' },
  });
});

it('labels ability targets from the generated action commands instead of option text', () => {
  const snapshot = voteFixture({ alive: true }).snapshot;
  Object.assign(snapshot.game!, { dayNumber: 1, dayStage: 'chat', voting: null });
  Object.assign(snapshot.game!.self!, { role: 'slayer', remaining: 1, dayAbilities: [
    { role: 'artist', epoch: 'a', remaining: 1 }, { role: 'juggler', epoch: 'j', remaining: 1, firstDay: 1 },
  ] });
  snapshot.setup.script = { id: 's', name: 's', minPlayers: 5, maxPlayers: 5, roles: ['slayer', 'imp'] };
  const plans = planPlayerActions(snapshot, false, 1000);
  const options = (ability: string) => {
    const plan = plans.find(plan => plan.ability === ability)!;
    return plan.task.kind === 'ability' ? plan.task.options : [];
  };
  expect(options('slayer').find(option => option.id === '3')).toMatchObject({ targetSeats: [3] });
  expect(options('artist').find(option => option.id === 'seat-3-good')).toMatchObject({ targetSeats: [3] });
  expect(options('juggler').find(option => option.id === 'g3r0')).toMatchObject({ targetSeats: [3] });
});

it.each([
  [{ canRaise: false, nominator: 1 }, false, false],
  [{ alive: true, nominator: 1 }, true, false],
  [{ nominator: 1 }, true, true],
  [{ nominee: 1 }, false, false],
] as const)('shortcuts vote policy from only legal own-seat and public facts %#', (options, raised, useDeadVote) => {
  const { snapshot, plan } = voteFixture(options);
  expect(shortcutVoteAnswer(snapshot, plan)).toEqual({ kind: 'vote', raised, useDeadVote });
});

it('reserves only chargeable ghost ballots with seven or more living players and respects the room switch', () => {
  const { snapshot, plan } = voteFixture({ aliveCount: 7 });
  expect(shortcutVoteAnswer(snapshot, plan)).toEqual({ kind: 'vote', raised: false, useDeadVote: false });
  expect(shortcutVoteAnswer(voteFixture({ aliveCount: 6 }).snapshot, plan)).toBeUndefined();
  expect(shortcutVoteAnswer(snapshot, { ...plan, task: { ...plan.task, consumeDeadVote: false } })).toBeUndefined();
  expect(shortcutVoteAnswer(snapshot, plan, { voteShortCircuitEarlyDeadVote: false, voteEarlyDeadVoteMinAlive: 7 })).toBeUndefined();
});

it('leaves the ghost ballot with the model before and after other hands are sealed', () => {
  const { snapshot, plan } = voteFixture();
  expect(shortcutVoteAnswer(snapshot, plan)).toBeUndefined();
  expect(shortcutVoteAnswer(voteFixture({ aliveCount: 4 }).snapshot, plan)).toBeUndefined();
  snapshot.game!.voting!.ballots = [{ seat: 2, raised: true, counted: true }, { seat: 4, raised: true }];
  expect(shortcutVoteAnswer(snapshot, plan)).toBeUndefined();
  snapshot.game!.nominations.push({ nominator: 4, nominee: 5, votes: 3, result: 'passed' });
  snapshot.game!.voting!.ballots.push({ seat: 5, raised: true });
  expect(shortcutVoteAnswer(snapshot, plan)).toBeUndefined();
});

it('preserves an explicit perceived-role exception for tactical self voting', () => {
  const { snapshot, plan } = voteFixture({ nominee: 1 });
  snapshot.game!.self!.role = 'goblin';
  expect(shortcutVoteAnswer(snapshot, plan)).toBeUndefined();
});

it('keeps a potentially pivotal dead vote when other seats have not yet been counted', () => {
  const { snapshot, plan } = voteFixture();
  snapshot.game!.voting!.cursor = 0;
  expect(shortcutVoteAnswer(snapshot, plan)).toBeUndefined();
});

it('keeps the model decision when raw hands appear unable to replace the leading execution', () => {
  const { snapshot, plan } = voteFixture();
  snapshot.game!.nominations.push({ nominator: 4, nominee: 5, votes: 5, result: 'passed' });
  snapshot.game!.voting!.ballots = [{ seat: 2, raised: true, counted: true }, { seat: 4, raised: true, counted: true }];
  expect(shortcutVoteAnswer(snapshot, plan)).toBeUndefined();
});

it('still raises a Goblin nominator vote against another seat', () => {
  const { snapshot, plan } = voteFixture({ nominator: 1, alive: true });
  snapshot.game!.self!.role = 'goblin';
  expect(shortcutVoteAnswer(snapshot, plan)).toEqual({ kind: 'vote', raised: true, useDeadVote: false });
});
const declarationClocks = new WeakMap<RoomManager, ReturnType<typeof declarationClock>>();
function managerFor(registry = createTestRegistry(), repository = createInMemoryRoomRepository(), gateway?: DecisionGateway) {
  const clock = declarationClock();
  const manager = createRoomManager({ registry, repository, random: createTestRandom(), manualProgression: true, createGateway: gateway ? () => gateway : undefined,
    roomId: () => rid, gameId: createTestGameIds(), now: clock.now, keys: createTestRoomKeyHasher(), joinThrottle: createInMemoryJoinThrottle() });
  declarationClocks.set(manager, clock);
  return manager;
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
      const snapshot = await read();
      const plan = planPlayerActions(snapshot, false, 1000)[0]!;
      const answer = kind === 'chooseRole' ? { kind, roleId: null } as const : kind === 'choosePlayers' ? { kind, seats: [] } as const : { kind, alignment: 'evil' } as const;
      if (kind === 'chooseRole') expect(plan.task).toMatchObject({ prompt: '原始问题', allowSkip: true });
      const command = actionCommand(plan, answer, kind);
      if (kind === 'choosePlayers') {
        snapshot.game!.decisions[0]!.allowedCounts!.push(1);
        expect(plan.task).toMatchObject({ min: 0, max: 2, allowedCounts: [0, 2] });
      }
      if (kind === 'choosePlayers') for (const seats of [[1], [1, 1], [1, 2, 3], [9]]) {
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

it('projects a real Barber swap and the Imp attack as distinct choices for the same authorized Demon', async () => {
  const registry = createTestRegistry();
  for (const plugin of [barber, baron, { ...imp, firstNightOrder: undefined, hooks: { onNight: imp.hooks.onNight } }]) registry.register(plugin);
  const manager = managerFor(registry);
  const demon = 'p5' as AccountId;
  try {
    await startRoom(manager, ['barber', 'butler', 'washerwoman', 'baron', 'imp']);
    await manager.dispatch(rid, host, { type: 'enterNight' }).completed;
    await manager.dispatch(rid, host, { type: 'enterDay' }).completed;
    const night = manager.dispatch(rid, host, { type: 'enterNight' });
    const pending = async (viewer: AccountId) => {
      await expect.poll(async () => (await manager.getGameSnapshot(rid, viewer)).decisions.length).toBeGreaterThan(0);
      return (await manager.getGameSnapshot(rid, viewer)).decisions[0]!.decision;
    };
    const confirm = async (reference: object) => {
      const ruling = await pending(host);
      expect(ruling).toMatchObject({ kind: 'storyteller', question: { form: { type: 'confirmation' }, reference } });
      await manager.answerDecision(rid, host, ruling.id, { confirmed: true });
    };
    const read = async () => ({ room: { status: 'playing' }, setup: {}, game: mapGameSnapshot(await manager.getGameSnapshot(rid, demon)) }) as SnapshotDto;
    const ownId = (await pending(demon)).id;
    const own = planPlayerActions(await read(), false, 1000)[0]!;
    expect(own.task).toMatchObject({ kind: 'choosePlayers', min: 1, max: 1 });
    expect(own.task).not.toHaveProperty('grantedByOther');
    await manager.answerDecision(rid, demon, ownId, [1]);
    await confirm({ action: 'kill', targets: [1] });
    const giftId = (await pending(demon)).id;
    const snapshot = await read();
    const gift = planPlayerActions(snapshot, false, 1000)[0]!;
    expect(snapshot.game!.decisions[0]).toMatchObject({ roleId: 'imp', actorSeat: 5, ownerSeat: 5 });
    expect((await manager.getGameSnapshot(rid, actor)).decisions).toEqual([]);
    expect(gift.task).toMatchObject({ kind: 'choosePlayers', grantedByOther: true, allowedCounts: [0, 2] });
    expect(gift.task).not.toHaveProperty('roleId');
    await expect(manager.answerDecision(rid, demon, giftId, [2])).rejects.toThrow();
    await manager.answerDecision(rid, demon, giftId, []);
    await confirm({ action: 'exchange', outcome: 'passed', targets: [] });
    await night.completed;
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
    expect(slayerPlan.task).toMatchObject({ allowSkip: true });
    expect(defaultAnswer(slayerPlan.task)).toBeUndefined();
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
    await reviewDeclarationInRoomForTest(manager, rid, host);
    expect((await manager.pendingDecisions(rid, host)).filter(d => d.kind === 'storyteller')).toEqual([]);
    await declarationClocks.get(manager)!.publish(manager, rid, host);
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
    expect(plan.task).toMatchObject({ kind: 'ability', allowSkip: false, options: expect.arrayContaining([{ id: '2', description: expect.any(String), targetSeats: [2] }]) });
    const state = createInitialPlayerState([2, 3, 4, 5], { cardId: 'test' });
    const scope = { seats: [1, 2, 3, 4, 5], roleIds: ['moonchild'] };
    expect(buildTurnContract(plan.task, state, scope).properties.answer).toMatchObject({ properties: { kind: { const: 'ability' } } });
    expect(() => parseTurnOutput({ update: {}, answer: { kind: 'skip' } }, plan.task, state, scope)).toThrow();
    const bound = createSeatActionBindings(manager).bind(actor, rid, gameId, 1);
    const fallback = defaultAnswer(plan.task, undefined, () => 0)!;
    const op = bound.execute('moon', actionCommand(plan, fallback, 'moon'), () => true);
    await op.accepted;
    await expect.poll(async () => (await manager.getGameSnapshot(rid, host)).pendingDeclarationReview).toBeTruthy();
    const review = (await manager.getGameSnapshot(rid, host)).pendingDeclarationReview!;
    expect(review.claim).toMatchObject({ type: 'moonchild', target: 2, intentId: 'moon' });
    await reviewDeclarationInRoomForTest(manager, rid, host);
    await declarationClocks.get(manager)!.publish(manager, rid, host);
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
    await reviewDeclarationInRoomForTest(manager, rid, host);
    const ruling = async () => (await manager.pendingDecisions(rid, host)).find(decision => decision.kind === 'storyteller');
    await expect.poll(ruling).toBeDefined();
    await manager.answerDecision(rid, host, (await ruling())!.id, true);
    await declarationClocks.get(manager)!.publish(manager, rid, host);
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

it('驿使 AI 仅从公开剧本选角，白天按次申报，声明结果只回到本人', async () => {
  const registry = createTestRegistry();
  registry.register(yishi);
  const manager = managerFor(registry);
  const script = ['yishi', ...roles.slice(1)];
  try {
    const gameId = await startRoom(manager, script);
    await manager.dispatch(rid, host, { type: 'enterNight' }).completed;
    await manager.dispatch(rid, host, { type: 'enterDay' }).completed;
    const read = async () => ({ room: { status: 'playing' }, setup: { script: { roles: script } },
      game: mapGameSnapshot(await manager.getGameSnapshot(rid, actor)) }) as SnapshotDto;
    const plans = async () => planPlayerActions(await read(), false, 1000).filter(p => p.ability === 'yishi');
    const plan = (await plans())[0]!;
    expect(plan.task.kind === 'ability' && plan.task.options.map(o => o.id)).toEqual(script);
    expect(() => actionCommand(plan, { kind: 'ability', optionId: 'monk' }, 'invalid')).toThrow();
    const bound = createSeatActionBindings(manager).bind(actor, rid, gameId, 1);
    const wrong = bound.execute('wrong', { type: 'publicClaim', intentId: 'wrong',
      claim: { type: 'custom', tag: 'yishi', text: 'monk' } }, () => true);
    await expect(wrong.accepted).rejects.toThrow();
    const command = actionCommand(plan, { kind: 'ability', optionId: 'imp' }, 'post');
    const declaration = bound.execute('post', command, () => true);
    await declaration.accepted;
    const review = await reviewDeclarationInRoomForTest(manager, rid, host);
    expect(review.claim).toEqual({ type: 'custom', tag: 'yishi', text: 'imp' });
    await declarationClocks.get(manager)!.publish(manager, rid, host);
    await declaration.completed;
    expect(await plans()).toEqual([]);
    expect((await read()).game!.self?.remaining).toBe(0);
    const night = manager.dispatch(rid, host, { type: 'enterNight' });
    const decision = async () => (await manager.pendingDecisions(rid, host))[0];
    await expect.poll(decision).toBeDefined();
    const question = (await decision())!;
    const { form } = question.question as { form: import('@ticktale/core').InformationPlanForm };
    expect(form.plan.options.map(o => o.message)).toEqual([{ type: 'yishiAnswer', role: 'imp', yes: true }]);
    await manager.answerDecision(rid, host, question.id, { planId: form.plan.id, revision: form.plan.revision, optionId: form.plan.options[0]!.id });
    await night.completed;
    await manager.dispatch(rid, host, { type: 'enterDay' }).completed;
    const history = async (seat: number) => (await manager.getSeatHistory(rid, ('p' + seat) as AccountId, gameId, seat))
      .events.flatMap(event => event.kind === 'journal' ? [renderJournalEntry(event.entry)] : []).join('\n');
    expect(await history(1)).toContain('你声明时，小恶魔在场');
    expect(await history(2)).toContain('以驿使身份声明小恶魔在场');
    expect(await history(2)).not.toContain('你声明时');
    expect((await read()).game!.self?.remaining).toBe(1);
    expect(await plans()).toHaveLength(1);
  } finally { manager.dispose(); }
});

it.each([1, 2])('歌伶由 %i 号发起，真假同流程，死者也可用 AI 任务报名，仅发起人重连后能选观众', async seat => {
  const registry = createTestRegistry();
  registry.register(geling);
  const manager = managerFor(registry);
  const script = ['geling', ...roles.slice(1)];
  const account = (n: number) => ('p' + n) as AccountId;
  try {
    const gameId = await startRoom(manager, script);
    await manager.dispatch(rid, host, { type: 'enterNight' }).completed;
    await manager.dispatch(rid, host, { type: 'enterDay' }).completed;
    await manager.dispatch(rid, host, { type: 'storytellerKill', target: 3 }).completed;
    const read = async (n: number) => ({ room: { status: 'playing' }, setup: { script: { roles: script } },
      game: mapGameSnapshot(await manager.getGameSnapshot(rid, account(n))) }) as SnapshotDto;
    const plans = async (n: number) => planPlayerActions(await read(n), false, 1000);
    const bind = (n: number) => createSeatActionBindings(manager).bind(account(n), rid, gameId, n);
    const plan = (await plans(seat)).find(p => p.ability === 'geling');
    expect(!!plan).toBe(seat === 1);
    const command = plan ? actionCommand(plan, { kind: 'ability', optionId: 'perform' }, 'show')
      : { type: 'publicClaim', intentId: 'show', claim: { type: 'custom', tag: 'geling', text: '我是歌伶，请大家来看我的演出。' } } as const;
    const performance = bind(seat).execute('show', command, () => true);
    await performance.accepted;
    await reviewDeclarationInRoomForTest(manager, rid, host);
    await expect.poll(async () => (await manager.pendingDecisions(rid, host)).length).toBe(5);
    for (const n of [1, 2, 3, 4, 5]) {
      const answer = (await plans(n))[0]!;
      expect(answer.task).toMatchObject({ kind: 'ability', allowSkip: false, group: { visibility: 'public' } });
      const op = actionCommand(answer, { kind: 'ability', optionId: n === 3 || n === 5 ? 'attend' : 'skipShow' }, 'hand');
      if (n === 3) await expect(manager.answerDecision(rid, host, (await manager.pendingDecisions(rid, host))[0]!.id, 'attend')).rejects.toThrow();
      await bind(n).execute('hand', op, () => true).accepted;
    }
    await expect.poll(async () => (await read(seat)).game?.decisions[0]?.type).toBe('choosePlayer');
    const choice = (await plans(seat))[0]!;
    expect(choice.task).toMatchObject({ kind: 'choosePlayers', candidates: [3, 5], min: 0, max: 2 });
    expect((await read(3)).game!.decisions).toEqual([]);
    // The private decision retains the seat's known role. The simulated declaration controls the host's display.
    expect((await read(seat)).game!.decisions[0]).toMatchObject({ ownerSeat: seat, roleId: script[seat - 1], choiceContext: '歌伶选择观众' });
    expect(mapGameSnapshot(await manager.getGameSnapshot(rid, host))!.decisions[0]).toMatchObject({
      ownerSeat: seat, roleId: 'geling', canAnswer: false,
    });
    const select = (seats: number[]) => actionCommand(choice, { kind: 'choosePlayers', seats }, 'pick');
    await expect(bind(3).execute('other', select([3]), () => true).accepted).rejects.toThrow();
    const reconnected = bind(seat);
    await expect(reconnected.execute('invalid', select([4]), () => true).accepted).rejects.toThrow();
    await reconnected.execute('pick', select([3, 5]), () => true).accepted;
    await declarationClocks.get(manager)!.publish(manager, rid, host);
    await performance.completed;
    const after = (await read(seat)).game!;
    expect(after.self?.completedDeclarationIntents).toContain('show');
    expect(after.self?.usedDeclarationsToday).toContain('geling');
    expect(after.declarationPresentation).toMatchObject({ stage: 'revealed', resultText: '' });
    const journal = (await manager.getSeatHistory(rid, account(3), gameId, 3)).events
      .flatMap(event => event.kind === 'journal' && event.entry.audience.kind === 'public' ? [renderJournalEntry(event.entry)] : []).join('\n');
    expect(journal).toContain(`${seat}号的演出观众：3号、5号。`);
    expect(journal).not.toMatch(/实际行动|命中|消耗本局能力|当时角色/);
    await manager.dispatch(rid, host, { type: 'enterNight' }).completed;
    await manager.dispatch(rid, host, { type: 'enterDay' }).completed;
    expect((await read(3)).game?.dawn?.deaths ?? []).toEqual(seat === 1 ? [1] : []);
  } finally { manager.dispose(); }
});

it('leaves a decisive ghost vote to the model when an unsealed player can raise multiple votes', () => {
  const {snapshot, plan} = voteFixture({nominator: 3, nominee: 2});
  const vote = snapshot.game!.voting!;
  vote.order = [3, 4, 5, 6, 1, 2];
  vote.cursor = 4;
  vote.ballots = [{seat: 2, raised: true, votes: 2}];
  expect(shortcutVoteAnswer(snapshot, plan)).toBeUndefined();
});
