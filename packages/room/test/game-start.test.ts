import { createHumanRoom, setTestPreset, startTestGame } from './test-kit.js';
import { nominateInRoomForTest } from './day-test-helpers.js';
import type {
  AccountId, DecisionGateway, DecisionId, PendingDecision, RoleId, RoomId, StorytellerContextSnapshot,
} from '@ticktale/core';
import { createDecisionGateway } from '@ticktale/core';
import { createOfficialRegistry } from '../../characters/src/registry.js';
import { describe, expect, it, onTestFinished } from 'vitest';
import {
  createInMemoryJoinThrottle, createInMemoryRoomRepository, createRoomManager,
} from '../src/index.js';
import type {
  FinishedGame, RoomActor, RoomGameCommand, RoomManager, RoomManagerDeps, RoomRepository, RoomScript,
} from '../src/index.js';
import {
  createTestGameIds, createTestRandom, createTestRegistry, createTestRoomKeyHasher, TEST_SCRIPT,
} from './test-kit.js';

const KEY = 'Night-26';
const host: RoomActor = { accountId: 'host' as AccountId, displayName: '说书人' };
const bob: RoomActor = { accountId: 'bob' as AccountId, displayName: '鲍勃' };
const charlie: RoomActor = { accountId: 'charlie' as AccountId, displayName: '查理' };
const dave: RoomActor = { accountId: 'dave' as AccountId, displayName: '戴夫' };
const eve: RoomActor = { accountId: 'eve' as AccountId, displayName: '伊芙' };
const frank: RoomActor = { accountId: 'frank' as AccountId, displayName: '弗兰克' };
const grace: RoomActor = { accountId: 'grace' as AccountId, displayName: '格蕾丝' };
const watcher: RoomActor = { accountId: 'watcher' as AccountId, displayName: '旁观者' };

const FIVE: readonly RoomActor[] = [bob, charlie, dave, eve, frank];
/** 单房间限制下，第二间房需要另一组账号。 */
const secondHost: RoomActor = { accountId: 'host2' as AccountId, displayName: '二席说书人' };
const SECOND_FIVE: readonly RoomActor[] = ['bob2', 'charlie2', 'dave2', 'eve2', 'frank2']
  .map((accountId, index) => ({ accountId: accountId as AccountId, displayName: `替补${index + 1}` }));
const START_ROLES: readonly RoleId[] = ['washerwoman', 'librarian', 'investigator', 'poisoner', 'imp'];
const SIX_ROLES: readonly RoleId[] = ['washerwoman', 'librarian', 'investigator', 'butler', 'poisoner', 'imp'];
// 七人起恶魔需要三个场外善良角色。小剧本只有五个善良角色，最高支持六人。
const SEVEN_PLAYER_SCRIPT: RoomScript = {
  ...TEST_SCRIPT, roles: [...TEST_SCRIPT.roles, 'slayer', 'gossip', 'artist'], maxPlayers: 7,
};

function kit(overrides: Partial<RoomManagerDeps> = {}) {
  const repository = createInMemoryRoomRepository();
  const clock = { time: 1000 };
  let nextRoom = 100000;
  const deps: RoomManagerDeps = {
    repository,
    now: () => clock.time,
    roomId: () => String(++nextRoom) as RoomId,
    keys: createTestRoomKeyHasher(),
    joinThrottle: createInMemoryJoinThrottle(),
    registry: createTestRegistry(),
    random: createTestRandom(7),
    gameId: createTestGameIds(),
    ...overrides,
  };
  const manager = createRoomManager(deps);
  onTestFinished(() => manager.dispose());
  return { manager, clock };
}

interface PrepareOptions {
  readonly seatCount?: number;
  readonly players?: readonly RoomActor[];
  /** 省略即用 TEST_SCRIPT；显式 null 表示不选剧本。 */
  readonly script?: RoomScript | null;
  readonly presets?: readonly RoleId[];
  readonly deps?: Partial<RoomManagerDeps>;
}

/** 建一间房并让 `watcher` 以旁观身份加入；返回时所有参数玩家已按顺序入座。 */
async function prepare(options: PrepareOptions = {}) {
  const { manager } = kit(options.deps);
  const players = options.players ?? FIVE;
  const room = await createHumanRoom(manager, host, {
    title: '准备间',
    roomKey: KEY,
    seatCount: options.seatCount ?? players.length,
  });
  await manager.join(room.id, watcher, KEY);
  for (const [index, player] of players.entries()) {
    await manager.join(room.id, player, KEY);
    await manager.sit(room.id, player.accountId, index + 1);
  }
  const script = options.script === undefined ? TEST_SCRIPT : options.script;
  if (script) await manager.setScript(room.id, host.accountId, script);
  for (const [index, role] of (options.presets ?? []).entries()) {
    await setTestPreset(manager, room.id, index + 1, role);
  }
  return { manager, roomId: room.id };
}

/** 只推进已完成的阶段；涉及开局失败或首夜挂起的操作由用例自己发起。 */
async function startFiveSeatGame(stage: 'dealt' | 'night' | 'day', deps: Partial<RoomManagerDeps> = {}) {
  const { manager, roomId } = await prepare({ presets: START_ROLES, deps });
  const started = await startTestGame(manager, roomId, host.accountId).completed;
  if (stage !== 'dealt') await manager.dispatch(roomId, host.accountId, { type: 'enterNight' }).completed;
  if (stage === 'day') await manager.dispatch(roomId, host.accountId, { type: 'enterDay' }).completed;
  return { manager, roomId, started };
}

async function finishedRoomWithTtl() {
  const clock = { time: 1000 };
  const deps = { repository: createInMemoryRoomRepository(), now: () => clock.time, finishedRoomTtlMs: 60_000 };
  const { manager, roomId } = await startFiveSeatGame('dealt', deps);
  clock.time = 2000;
  await manager.dispatch(roomId, host.accountId, {
    type: 'forceEnd', winner: 'good', reason: '测试终局',
  }).completed;
  return { manager, roomId, clock, deps, expiresAt: clock.time + deps.finishedRoomTtlMs };
}

async function waitForPendingDecision(
  manager: RoomManager,
  roomId: RoomId,
  actorId: AccountId,
): Promise<readonly PendingDecision[]> {
  for (let attempt = 0; attempt < 100; attempt += 1) {
    await new Promise((resolve) => setTimeout(resolve, 0));
    try {
      const pending = await manager.pendingDecisions(roomId, actorId);
      if (pending.length > 0) return pending;
    } catch {
      // 房间还没切到 playing，继续等初始化或首夜开点。
    }
  }
  throw new Error('the game never opened a decision');
}

async function promptly<T>(operation: Promise<T>): Promise<T> {
  let timer: ReturnType<typeof setTimeout> | undefined;
  try {
    return await Promise.race([operation, new Promise<never>((_, reject) => {
      timer = setTimeout(() => reject(new Error('operation queued behind pending game writer')), 500);
    })]);
  } finally { if (timer) clearTimeout(timer); }
}

describe('room preparation and game start', () => {
  it('小怪宝局可预留提线木偶，真实发牌和公开准备信息均不暴露预留', async () => {
    const roles = ['soldier', 'slayer', 'virgin', 'mayor', 'goblin'];
    const script = { id: 'reserved', name: '小怪宝', roles: [...roles, 'marionette', 'lil-monsta', 'imp'], minPlayers: 5, maxPlayers: 5 };
    const { manager, roomId } = await prepare({ script, deps: { registry: createOfficialRegistry() } });
    const initial = await manager.getConfiguration(roomId, host.accountId);
    expect(initial.canReserveMarionette).toBe(true);
    const config = { seatCount: 5, times: initial.times, script, reservedMinion: 'marionette' as const,
      rolePresets: roles.map((role, i) => ({ seat: i + 1, role })) };
    await expect(manager.startGame(roomId, host.accountId, { ...config,
      rolePresets: config.rolePresets.map(preset => preset.seat === 4 ? { ...preset, role: 'imp' } : preset),
    }).completed).rejects.toMatchObject({ code: 'invalid-game-setup' });
    await manager.startGame(roomId, host.accountId, config).completed;
    expect(await manager.getConfiguration(roomId, host.accountId)).toMatchObject({
      reservedMinion: 'marionette', canReserveMarionette: true, readiness: { canStart: true }, setupIssues: [],
      distribution: { target: { townsfolk: 4, outsider: 0, minion: 1, demon: 0 } },
    });
    const dealt = await manager.getGameView(roomId, host.accountId);
    expect(dealt).toMatchObject({ players: roles.map(role => ({ role })) });
    for (const viewer of [bob, watcher]) {
      const setup = await manager.getSetup(roomId, viewer.accountId);
      expect(setup).not.toHaveProperty('reservedMinion');
      expect(setup).not.toHaveProperty('canReserveMarionette');
      expect(await manager.get(roomId, viewer.accountId)).not.toHaveProperty('reservedMinion');
    }
  });

  it('gives both model and human storyteller the poison already applied during the current night', async () => {
    const registry = createTestRegistry();
    registry.register({ id: 'poisoner', team: 'minion', firstNightOrder: 1, hooks: {
      onFirstNight: async ctx => { await ctx.update(draft => { draft.effects.create({ target: 1, kind: 'poisoned' }); }); },
    } });
    registry.register({ id: 'imp', team: 'demon', firstNightOrder: 2, hooks: {
      onFirstNight: async ctx => { await ctx.storyteller.decide({ type: 'chooseAlignment', prompt: '当前夜间裁决' }); },
    } });
    let observed: StorytellerContextSnapshot | undefined;
    let release!: () => void;
    const answer = new Promise<void>(resolve => { release = resolve; });
    const { manager, roomId } = await startFiveSeatGame('dealt', {
      registry,
      decideStoryteller: (_id, _owner, getSnapshot) => async () => {
        observed = getSnapshot();
        await answer;
        return 'good';
      },
    });
    await manager.setStorytellerMode(roomId, host.accountId, 'automated');
    const night = manager.dispatch(roomId, host.accountId, { type: 'enterNight' });
    try {
      await waitForPendingDecision(manager, roomId, host.accountId);
      manager.tick();
      await expect.poll(() => observed).toBeTruthy();
      expect(observed).toMatchObject({ phase: 'night' });
      if (!observed) throw new Error('storyteller context missing');
      expect(observed.players.find(player => player.seat === 1)?.poisoned).toBe(true);
      const client = await manager.getGameSnapshot(roomId, host.accountId);
      expect(client.view?.kind === 'storyteller' && client.view.players[0]!.status.poisoned).toBe(true);
    } finally {
      release();
      await night.completed;
    }
  });

  it('requires a complete final configuration for human hosting without changing the lobby on rejection', async () => {
    const { manager, roomId } = await prepare({ presets: START_ROLES });
    const before = await manager.get(roomId, host.accountId);
    await expect(manager.startGame(roomId, host.accountId).completed).rejects.toMatchObject({ code: 'invalid-game-setup' });
    expect(await manager.get(roomId, host.accountId)).toEqual(before);
    expect((await manager.getConfiguration(roomId, host.accountId)).rolePresets).toEqual([]);
    await expect(startTestGame(manager, roomId, host.accountId).completed).resolves.toHaveProperty('gameId');
  });

  it('exposes an accepted manager snapshot while first night waits and only authorized answers complete it', async () => {
    const registry = createTestRegistry();
    registry.register({ id: 'imp', team: 'demon', firstNightOrder: 1, hooks: {
      onFirstNight: async ctx => { await ctx.storyteller.decide({ type: 'freeform', prompt: 'Continue?', schema: { parse: String } }); },
    } });
    const { manager, roomId, started: dealt } = await startFiveSeatGame('dealt', { registry });
    expect(await manager.getGameSnapshot(roomId, host.accountId)).toMatchObject({ lifecycle: 'ready', busy: false, decisions: [] });
    const operation = manager.dispatch(roomId, host.accountId, { type: 'enterNight' });
    expect(operation.accepted).toBeInstanceOf(Promise);
    await expect(operation.accepted).resolves.toMatchObject({ gameId: dealt.gameId });
    const pending = await waitForPendingDecision(manager, roomId, host.accountId);
    expect(await manager.getGameSnapshot(roomId, host.accountId)).toMatchObject({ lifecycle: 'ready', busy: true, decisions: [{ decision: { id: pending[0]!.id }, canAnswer: true }] });
    await expect(manager.answerDecision(roomId, bob.accountId, pending[0]!.id, 'yes')).rejects.toMatchObject({ code: 'decision-not-owner' });
    await manager.answerDecision(roomId, host.accountId, pending[0]!.id, 'yes');
    await expect(operation.completed).resolves.toMatchObject({ type: 'enterNight', ended: false });
    expect((await manager.get(roomId, host.accountId)).status).toBe('playing');
    expect(await manager.getGameSnapshot(roomId, bob.accountId)).toMatchObject({ lifecycle: 'running', busy: false });
  });

  it('reserves writer admission before the first asynchronous lookup', async () => {
    const { manager, roomId } = await startFiveSeatGame('night');
    const first = manager.dispatch(roomId, host.accountId, { type: 'enterDay' });
    const competing = manager.dispatch(roomId, host.accountId, { type: 'enterDay' });
    await expect(competing.accepted).rejects.toMatchObject({ code: 'game-busy' });
    await expect(competing.completed).rejects.toMatchObject({ code: 'game-busy' });
    await first.completed;
    expect(await manager.getGameSnapshot(roomId, bob.accountId)).toMatchObject({ view: { phase: 'day' } });
  });

  it('keeps first-night truth withheld while delivering explicit private information', async () => {
    const registry = createTestRegistry();
    registry.register({ id: 'imp', team: 'demon', firstNightOrder: 1, hooks: {
      onFirstNight: async ctx => {
        await ctx.kill({ seat: 2, alive: true });
        await ctx.informPlayer({ seat: 1, alive: true }, { type: 'evilNeighborCount', count: 0 });
        await ctx.storyteller.decide({ type: 'freeform', prompt: 'Continue?', schema: { parse: String } });
      },
    } });
    const { manager, roomId } = await prepare({ presets: START_ROLES, deps: { registry } });
    await manager.setVisibility(roomId, host.accountId, 'storyteller');
    await startTestGame(manager, roomId, host.accountId).completed;
    const operation = manager.dispatch(roomId, host.accountId, { type: 'enterNight' });
    await operation.accepted;
    const pending = await waitForPendingDecision(manager, roomId, host.accountId);
    const player = await manager.getGameSnapshot(roomId, bob.accountId);
    expect(player.view).toMatchObject({ players: expect.arrayContaining([expect.objectContaining({ seat: 2, alive: true })]) });
    const delivered = await manager.getGameJournal(roomId, bob.accountId, 0, player.journalEpoch, 500);
    expect(JSON.stringify(delivered.entries)).toContain('evilNeighborCount');
    expect(delivered.head).toBe(player.journalHead);
    const spectator = await manager.getGameSnapshot(roomId, watcher.accountId);
    expect(spectator.decisions).toEqual([]);
    expect(spectator.view).toMatchObject({ players: expect.arrayContaining([expect.objectContaining({ seat: 2, alive: true })]) });
    await expect(manager.answerDecision(roomId, watcher.accountId, pending[0]!.id, 'yes')).rejects.toMatchObject({ code: 'decision-not-owner' });
    await manager.answerDecision(roomId, host.accountId, pending[0]!.id, 'yes');
    await operation.completed;
    expect(await manager.getGameView(roomId, host.accountId)).toMatchObject({ players: expect.arrayContaining([expect.objectContaining({ seat: 2, alive: false })]) });
    await manager.dispatch(roomId, host.accountId, { type: 'enterDay' }).completed;
    expect(await manager.getGameView(roomId, bob.accountId)).toMatchObject({ players: expect.arrayContaining([expect.objectContaining({ seat: 2, alive: false })]) });
  });

  it('uses the selected six-player setup in the sole runtime', async () => {
    const { manager, roomId } = await prepare({ players: [...FIVE, grace], presets: SIX_ROLES, script: { ...TEST_SCRIPT, minPlayers: 6, maxPlayers: 6 } });
    await startTestGame(manager, roomId, host.accountId).completed;
    const snapshot = await manager.getGameSnapshot(roomId, host.accountId);
    expect(snapshot.view?.players).toHaveLength(6);
    expect(snapshot.view).toMatchObject({ players: expect.arrayContaining([expect.objectContaining({ seat: 4, role: 'butler' })]) });
  });

  it('exposes safe pre-deal snapshots and invalidates delayed automation after mode changes and disposal', async () => {
    const registry = createTestRegistry();
    registry.register({ id: 'washerwoman', team: 'townsfolk', hooks: {
      onSetup: async ctx => { await ctx.storyteller.decide({ type: 'freeform', prompt: 'Identity?', schema: { parse: String } }); return { role: 'monk', alignment: 'good' }; },
    } });
    const answers: Array<(answer: unknown) => void> = [];
    let settled = 0;
    const gateway = createDecisionGateway({ onSettled: () => { settled++; } });
    const { manager, roomId } = await prepare({ presets: START_ROLES, deps: { registry, createGateway: () => gateway,
      decideStoryteller: () => () => new Promise(resolve => { answers.push(resolve); }),
    } });
    const operation = startTestGame(manager, roomId, host.accountId);
    const accepted = await operation.accepted;
    await waitForPendingDecision(manager, roomId, host.accountId);
    expect(await manager.getGameSnapshot(roomId, bob.accountId)).toMatchObject({ gameId: accepted.gameId, view: null, decisions: [] });
    await manager.setStorytellerMode(roomId, host.accountId, 'automated');
    await expect.poll(() => answers.length).toBe(1);
    await manager.setStorytellerMode(roomId, host.accountId, 'human');
    answers[0]!('obsolete');
    await new Promise(resolve => setTimeout(resolve, 0));
    expect(settled).toBe(0);
    expect(await manager.getGameSnapshot(roomId, host.accountId)).toMatchObject({
      gameId: accepted.gameId, view: null, decisions: [expect.objectContaining({ canAnswer: true })],
    });
    await manager.setStorytellerMode(roomId, host.accountId, 'automated');
    await expect.poll(() => answers.length).toBe(2);
    manager.dispose();
    answers[1]!('after-disposal');
    await expect(operation.completed).rejects.toThrow();
    expect(gateway.closed).toBe(true);
    expect(settled).toBe(1);
    expect((await manager.get(roomId, host.accountId)).status).toBe('lobby');
  });

  it('preserves injected open callback failures and closes an unused session after initial CAS rejection', async () => {
    const repository = createInMemoryRoomRepository();
    let rejectStart = false;
    const gateway = createDecisionGateway();
    const { manager, roomId } = await prepare({ presets: START_ROLES, deps: { createGateway: () => gateway,
      repository: { ...repository, save: async (room, version) => rejectStart ? false : repository.save(room, version) },
    } });
    rejectStart = true;
    const operation = startTestGame(manager, roomId, host.accountId);
    await expect(operation.accepted).rejects.toMatchObject({ code: 'version-conflict' });
    await expect(operation.completed).rejects.toMatchObject({ code: 'version-conflict' });
    expect(gateway.closed).toBe(true);
    expect((await manager.get(roomId, host.accountId)).status).toBe('lobby');
    manager.dispose();

    const registry = createTestRegistry();
    registry.register({ id: 'imp', team: 'demon', hooks: {
      onSetup: async ctx => { await ctx.storyteller.decide({ type: 'freeform', prompt: '?', schema: { parse: String } }); },
    } });
    const injected = createDecisionGateway({ onOpened: () => { throw new Error('persist-open failed'); } });
    const other = await prepare({ presets: START_ROLES, deps: { registry, createGateway: () => injected } });
    const accepted = startTestGame(other.manager, other.roomId, host.accountId);
    await accepted.accepted;
    await expect(accepted.completed).rejects.toThrow('persist-open failed');
    expect(injected.closed).toBe(true);
    expect((await other.manager.get(other.roomId, host.accountId)).status).toBe('lobby');
  });

  it('seals mutated failed commands and retains the last committed snapshot', async () => {
    const registry = createTestRegistry();
    registry.register({ id: 'washerwoman', team: 'townsfolk', hooks: {
      onDusk: async ctx => { await ctx.kill({ seat: 2, alive: true }); throw new Error('dusk exploded'); },
    } });
    const { manager, roomId } = await startFiveSeatGame('day', { registry });
    const ending = manager.dispatch(roomId, host.accountId, { type: 'endDay' });
    await ending.accepted;
    await expect(ending.completed).rejects.toThrow('dusk exploded');
    expect(await manager.getGameSnapshot(roomId, host.accountId)).toMatchObject({ lifecycle: 'failed', error: expect.any(String), view: { players: expect.arrayContaining([expect.objectContaining({ seat: 2, alive: true })]) } });
    expect((await manager.close(roomId, host.accountId)).status).toBe('closed');
  });

  it('seals real-time ballots at the pointer, requires dead-vote consent and permits controlled storyteller abstention', async () => {
    const clock = { now: 1000 };
    const { manager, roomId } = await startFiveSeatGame('day', { now: () => clock.now });
    await manager.dispatch(roomId, host.accountId, { type: 'storytellerKill', target: 3 }).completed;
    await manager.dispatch(roomId, host.accountId, { type: 'nominations' }).completed;
    await expect(nominateInRoomForTest(manager, roomId, host.accountId, bob.accountId, 2)).resolves.toMatchObject({ type: 'nominate', ended: false });
    const voteOperation = manager.dispatch(roomId, host.accountId, { type: 'startVote' });
    await voteOperation.accepted;
    await expect.poll(async () => (await manager.getGameSnapshot(roomId, host.accountId)).voting?.order.length).toBe(5);
    const voting = (await manager.getGameSnapshot(roomId, host.accountId)).voting!;
    expect(voting.order).toEqual([3, 4, 5, 1, 2]);
    const decisions = await manager.pendingDecisions(roomId, host.accountId);
    const current = decisions.find(decision => decision.ownerSeat === 3)!;
    const next = decisions.find(decision => decision.ownerSeat === 4)!;
    await expect(manager.answerDecision(roomId, host.accountId, current.id, 'inFavor')).rejects.toMatchObject({ code: 'forbidden' });
    await expect(manager.abandonDecision(roomId, host.accountId, next.id)).rejects.toMatchObject({ code: 'forbidden' });
    await expect(manager.setVote(roomId, dave.accountId, voting.id, true, false)).rejects.toMatchObject({ code: 'invalid-game' });
    await manager.setVote(roomId, dave.accountId, voting.id, true, true);
    await manager.advanceVote(roomId, host.accountId, voting.id);
    await expect(manager.setVote(roomId, dave.accountId, voting.id, false, false)).rejects.toMatchObject({ code: 'stale-vote' });
    await expect(manager.abandonDecision(roomId, eve.accountId, next.id)).rejects.toMatchObject({ code: 'forbidden' });
    await manager.abandonDecision(roomId, host.accountId, next.id);
    clock.now += 5000;
    await expect(manager.setVote(roomId, frank.accountId, voting.id, true, false)).rejects.toMatchObject({ code: 'stale-vote' });
    await manager.setVote(roomId, bob.accountId, voting.id, true, false);
    await manager.advanceVote(roomId, host.accountId, voting.id);
    await manager.setVote(roomId, charlie.accountId, voting.id, true, false);
    await manager.advanceVote(roomId, host.accountId, voting.id);
    const result = await voteOperation.completed;
    expect('nomination' in result).toBe(true);
    expect(await manager.getGameSnapshot(roomId, host.accountId)).toMatchObject({ busy: false, voting: null, dayStage: 'nominations' });
    expect(await manager.getGameSnapshot(roomId, dave.accountId)).toMatchObject({ deadVoteAvailable: false });
    await expect(manager.advanceVote(roomId, host.accountId, voting.id)).rejects.toMatchObject({ code: 'stale-vote' });
  });

  it('schedules debate expiry through the manager writer and lets the vote clock finish it', async () => {
    const clock = { now: 1000 };
    const { manager, roomId } = await startFiveSeatGame('day', { now: () => clock.now });
    clock.now += 300_000; manager.tick();
    expect(await manager.getGameSnapshot(roomId, host.accountId)).toMatchObject({ dayStage: 'nominations' });
    await nominateInRoomForTest(manager, roomId, host.accountId, bob.accountId, 2);
    clock.now += 60_000; manager.tick();
    await expect.poll(async () => (await manager.getGameSnapshot(roomId, host.accountId)).voting?.order.length).toBe(5);
    await expect(manager.dispatch(roomId, host.accountId, { type: 'endDay' }).accepted).rejects.toMatchObject({ code: 'decision-pending' });
    for (let seat = 0; seat < 5; seat++) { clock.now += 5000; manager.tick(); }
    await expect.poll(async () => (await manager.getGameSnapshot(roomId, host.accountId)).busy).toBe(false);
    expect(await manager.getGameSnapshot(roomId, host.accountId)).toMatchObject({ dayStage: 'nominations', voting: null });
  });

  it('returns the day to debate when opening the vote fails', async () => {
    // 开票失败时若阶段停在 'vote'，tick() 没有 vote 分支、setVote/advanceVote
    // 都会报 stale-vote，界面就永久停在"逐座投票"而没有任何推进路径。
    const gateway = createDecisionGateway({
      onOpened: (decision) => { if (decision.kind === 'vote') throw new Error('vote open failed'); },
    });
    const { manager, roomId } = await startFiveSeatGame('day', { createGateway: () => gateway });
    await manager.dispatch(roomId, host.accountId, { type: 'nominations' }).completed;
    await nominateInRoomForTest(manager, roomId, host.accountId, bob.accountId, 2);
    expect(await manager.getGameSnapshot(roomId, host.accountId)).toMatchObject({ dayStage: 'debate' });

    const vote = manager.dispatch(roomId, host.accountId, { type: 'startVote' });
    await vote.accepted;
    await expect(vote.completed).rejects.toThrow();

    // 阶段必须退回辩论、悬空的投票句柄必须清空，提名事实保留以便说书人重试。
    expect(await manager.getGameSnapshot(roomId, host.accountId)).toMatchObject({
      dayStage: 'debate', voting: null, pendingNomination: { nominator: 1, nominee: 2 },
    });
  });

  it('keeps the original start error and rollback when injected cleanup also fails', async () => {
    const registry = createTestRegistry();
    registry.register({ id: 'imp', team: 'demon', hooks: {
      onSetup: async () => { throw new Error('original start failure'); },
    } });
    const source = createDecisionGateway();
    const gateway: DecisionGateway = { ...source, get closed() { return source.closed; }, close() { source.close(); throw new Error('cleanup failed'); } };
    const { manager, roomId } = await prepare({ presets: START_ROLES, deps: { registry, createGateway: () => gateway } });
    const operation = startTestGame(manager, roomId, host.accountId);
    await operation.accepted;
    await expect(operation.completed).rejects.toThrow('original start failure');
    expect((await manager.get(roomId, host.accountId)).status).toBe('lobby');
  });

  it('disposes every owned room and invalidates delayed automation when the first gateway close throws', async () => {
    const registry = createTestRegistry();
    let parsedAnswers = 0;
    registry.register({ id: 'imp', team: 'demon', hooks: {
      onSetup: async ctx => { await ctx.storyteller.decide({ type: 'freeform', prompt: 'Continue?', schema: {
        parse: value => { parsedAnswers++; return String(value); },
      } }); },
    } });
    const sources = [createDecisionGateway(), createDecisionGateway()];
    const cleanupFailure = new Error('first gateway cleanup failed');
    let created = 0;
    let answerLater: ((answer: unknown) => void) | undefined;
    const { manager } = kit({ registry, createGateway: () => {
      const source = sources[created++]!;
      return source === sources[0] ? { ...source, get closed() { return source.closed; }, close() {
        source.close(); throw cleanupFailure;
      } } : source;
    }, decideStoryteller: () => () => new Promise(resolve => { answerLater = resolve; }) });
    const roomIds: RoomId[] = [];
    const hosts = [host, secondHost];
    const seatings = [FIVE, SECOND_FIVE];
    for (let index = 0; index < 2; index++) {
      const owner = hosts[index]!;
      const room = await createHumanRoom(manager, owner, { title: 'Shutdown test', roomKey: KEY, seatCount: 5 });
      roomIds.push(room.id);
      for (const [seat, player] of seatings[index]!.entries()) {
        await manager.join(room.id, player, KEY);
        await manager.sit(room.id, player.accountId, seat + 1);
      }
      await manager.setScript(room.id, owner.accountId, TEST_SCRIPT);
      for (const [seat, role] of START_ROLES.entries()) await setTestPreset(manager, room.id, seat + 1, role);
    }
    const first = startTestGame(manager, roomIds[0]!, host.accountId);
    await first.accepted;
    await waitForPendingDecision(manager, roomIds[0]!, host.accountId);
    const second = startTestGame(manager, roomIds[1]!, secondHost.accountId);
    await second.accepted;
    await waitForPendingDecision(manager, roomIds[1]!, secondHost.accountId);
    await manager.setStorytellerMode(roomIds[1]!, secondHost.accountId, 'automated');
    await expect.poll(() => typeof answerLater).toBe('function');

    expect(() => manager.dispose()).toThrow(cleanupFailure);
    expect(sources.map(source => source.closed)).toEqual([true, true]);
    expect(() => manager.dispose()).not.toThrow();
    answerLater!('too late');
    await expect(first.completed).rejects.toThrow('abandoned');
    await expect(second.completed).rejects.toThrow('abandoned');
    expect(parsedAnswers).toBe(0);
    for (const [index, roomId] of roomIds.entries()) expect((await manager.get(roomId, hosts[index]!.accountId)).status).toBe('lobby');
  });

  it('rolls back a start disposed during the playing save even when gateway close throws', async () => {
    const repository = createInMemoryRoomRepository();
    let releaseSave!: () => void;
    let savingPlaying = false;
    const source = createDecisionGateway();
    const gateway: DecisionGateway = { ...source, get closed() { return source.closed; }, close() {
      source.close(); throw new Error('unattached cleanup failed');
    } };
    const { manager, roomId } = await prepare({ presets: START_ROLES, deps: { createGateway: () => gateway,
      repository: { ...repository, save: async (room, version) => {
        if (room.status === 'playing') {
          savingPlaying = true;
          await new Promise<void>(resolve => { releaseSave = resolve; });
        }
        return repository.save(room, version);
      } },
    } });
    const starting = startTestGame(manager, roomId, host.accountId);
    await expect.poll(() => savingPlaying).toBe(true);
    manager.dispose();
    releaseSave();
    await expect(starting.accepted).rejects.toMatchObject({ code: 'invalid-game' });
    await expect(starting.completed).rejects.toMatchObject({ code: 'invalid-game' });
    expect(source.closed).toBe(true);
    expect((await manager.get(roomId, host.accountId)).status).toBe('lobby');
    expect((await manager.getConfiguration(roomId, host.accountId)).rolePresets.map(preset => preset.role)).toEqual(START_ROLES);
  });

  it('rejects lobby writes promptly during pending first night while reconnect and answers bypass the writer', async () => {
    const registry = createTestRegistry();
    registry.register({ id: 'imp', team: 'demon', firstNightOrder: 1, hooks: {
      onFirstNight: async ctx => { await ctx.storyteller.decide({ type: 'freeform', prompt: 'Continue?', schema: { parse: String } }); },
    } });
    const { manager, roomId } = await startFiveSeatGame('dealt', { registry });
    const firstNight = manager.dispatch(roomId, host.accountId, { type: 'enterNight' });
    await firstNight.accepted;
    const pending = await waitForPendingDecision(manager, roomId, host.accountId);
    try {
      await Promise.all([
        manager.stand(roomId, bob.accountId),
        manager.setScript(roomId, host.accountId, TEST_SCRIPT),
        manager.leave(roomId, bob.accountId),
        manager.join(roomId, grace, KEY),
        manager.close(roomId, host.accountId),
      ].map(operation => expect(promptly(operation)).rejects.toMatchObject({ code: 'room-started' })));
      await expect(promptly(manager.join(roomId, bob))).resolves.toMatchObject({ status: 'playing' });
      await expect(promptly(manager.answerDecision(roomId, watcher.accountId, pending[0]!.id, 'yes'))).rejects.toMatchObject({ code: 'decision-not-owner' });
      expect(await manager.pendingDecisions(roomId, host.accountId)).toHaveLength(1);
    } finally {
      await manager.answerDecision(roomId, host.accountId, pending[0]!.id, 'yes');
      await firstNight.completed;
    }
  });

  it('rejects lobby admission promptly when startup reserved the writer before its playing CAS', async () => {
    const repository = createInMemoryRoomRepository();
    let releaseSave!: () => void;
    let saving = false;
    const { manager, roomId } = await prepare({ presets: START_ROLES, deps: { repository: {
      ...repository, save: async (room, version) => {
        if (room.status === 'playing') {
          saving = true;
          await new Promise<void>(resolve => { releaseSave = resolve; });
        }
        return repository.save(room, version);
      },
    } } });
    const start = startTestGame(manager, roomId, host.accountId);
    await expect.poll(() => saving).toBe(true);
    try {
      expect((await manager.get(roomId, host.accountId)).status).toBe('lobby');
      await Promise.all([
        manager.stand(roomId, bob.accountId),
        manager.leave(roomId, bob.accountId),
        manager.join(roomId, grace, KEY),
        manager.close(roomId, host.accountId),
      ].map(operation => expect(promptly(operation)).rejects.toMatchObject({ code: 'game-busy' })));
      await expect(promptly(manager.join(roomId, bob))).resolves.toMatchObject({ status: 'lobby' });
    } finally {
      releaseSave();
      await start.completed;
    }
  });

  it('shows readiness to every member but role presets and pending choices only to the storyteller', async () => {
    const { manager, roomId } = await prepare({ presets: START_ROLES });
    const setup = await manager.getSetup(roomId, bob.accountId);
    expect(setup).toEqual({
      times: { night: 45, chat: 300, nomination: 30, debate: 60, vote: 5 },
      deliveryDelay: { minSeconds: 0, maxSeconds: 0 },
      aiSpeech: { preset: 'balanced' },
      script: { ...TEST_SCRIPT, maxPlayers: 6 },
      seatCount: 5,
      readiness: {
        scriptSelected: true,
        seatCountInRange: true,
        allSeatsOccupied: true,
        allSeatsPreset: false,
        assignmentValid: false,
        canStart: false,
      },
    });
    expect(Object.keys(setup)).toEqual(['times', 'deliveryDelay', 'aiSpeech', 'script', 'seatCount', 'readiness']);

    await expect(manager.getConfiguration(roomId, bob.accountId))
      .rejects.toMatchObject({ code: 'forbidden' });
    const configuration = await manager.getConfiguration(roomId, host.accountId);
    expect(configuration.pendingChoices).toEqual([]);
    expect(configuration.rolePresets).toEqual([]);

    const view = await manager.get(roomId, bob.accountId);
    expect(Object.keys(view)).not.toContain('script');
    expect(Object.keys(view)).not.toContain('rolePresets');
  });



  it('adds and removes seats without persisting a client draft', async () => {
    const { manager, roomId } = await prepare({
      script: SEVEN_PLAYER_SCRIPT,
      seatCount: 6,
      players: [...FIVE, grace],
      presets: SIX_ROLES,
    });
    await expect(manager.addSeat(roomId, bob.accountId))
      .rejects.toMatchObject({ code: 'forbidden' });

    const added = await manager.addSeat(roomId, host.accountId);
    expect(added.seatCount).toBe(7);
    expect((await manager.getConfiguration(roomId, host.accountId)).rolePresets).toEqual([]);

    const removed = await manager.removeSeat(roomId, host.accountId, 3);
    expect(removed.seatCount).toBe(6);
    expect(removed.members.find((member) => member.accountId === dave.accountId)?.seat).toBeNull();
    expect(removed.members.find((member) => member.accountId === eve.accountId)?.seat).toBe(3);
    expect(removed.members.find((member) => member.accountId === frank.accountId)?.seat).toBe(4);
    expect(removed.members.find((member) => member.accountId === grace.accountId)?.seat).toBe(5);
    // 被删除座位上的预设消失，其后预设随座位前移；其余预设保持原样。
    expect((await manager.getConfiguration(roomId, host.accountId)).rolePresets).toEqual([]);

    await expect(manager.removeSeat(roomId, host.accountId, 7))
      .rejects.toMatchObject({ code: 'invalid-seat' });
    expect((await manager.removeSeat(roomId, host.accountId, 6)).seatCount).toBe(5);
    await expect(manager.removeSeat(roomId, host.accountId, 1))
      .rejects.toMatchObject({ code: 'invalid-player-count' });

    const capped = await prepare({ seatCount: 5, script: { ...TEST_SCRIPT, maxPlayers: 5 } });
    await expect(capped.manager.addSeat(capped.roomId, host.accountId))
      .rejects.toMatchObject({ code: 'invalid-player-count' });

    const unscripted = await prepare({ script: null, seatCount: 15 });
    await expect(unscripted.manager.addSeat(unscripted.roomId, host.accountId))
      .rejects.toMatchObject({ code: 'invalid-player-count' });
    const floor = await prepare({ script: null, seatCount: 5 });
    await expect(floor.manager.removeSeat(floor.roomId, host.accountId, 1))
      .rejects.toMatchObject({ code: 'invalid-player-count' });
  });

  it('sets the seat count while protecting occupied seats', async () => {
    const { manager, roomId } = await prepare({
      script: SEVEN_PLAYER_SCRIPT,
      seatCount: 7,
      players: [...FIVE, grace],
      presets: SIX_ROLES,
    });
    await expect(manager.setSeatCount(roomId, bob.accountId, 6))
      .rejects.toMatchObject({ code: 'forbidden' });
    await expect(manager.setSeatCount(roomId, host.accountId, 4))
      .rejects.toMatchObject({ code: 'invalid-player-count' });
    await expect(manager.setSeatCount(roomId, host.accountId, 16))
      .rejects.toMatchObject({ code: 'invalid-player-count' });

    const shrunk = await manager.setSeatCount(roomId, host.accountId, 6);
    expect(shrunk.seatCount).toBe(6);
    expect((await manager.getConfiguration(roomId, host.accountId)).rolePresets).toEqual([]);

    // 6 号仍有人入座，不能再缩到 5；也不需要静默把玩家退回旁观。
    await expect(manager.setSeatCount(roomId, host.accountId, 5))
      .rejects.toMatchObject({ code: 'invalid-player-count' });

    const expanded = await manager.setSeatCount(roomId, host.accountId, 7);
    expect(expanded.seatCount).toBe(7);
    expect((await manager.getConfiguration(roomId, host.accountId)).rolePresets).toEqual([]);

    const capped = await prepare({ seatCount: 5, script: { ...TEST_SCRIPT, maxPlayers: 5 } });
    await expect(capped.manager.setSeatCount(capped.roomId, host.accountId, 6))
      .rejects.toMatchObject({ code: 'invalid-player-count' });
  });



  it('reports distinct blocking conditions and starts once the room is fixed', async () => {
    const noScript = await prepare({ script: null });
    await expect(startTestGame(noScript.manager, noScript.roomId, host.accountId).completed)
      .rejects.toMatchObject({ code: 'invalid-game-setup' });

    const tooFew = await prepare({ script: { ...SEVEN_PLAYER_SCRIPT, minPlayers: 7 }, presets: START_ROLES });
    await expect(startTestGame(tooFew.manager, tooFew.roomId, host.accountId).completed)
      .rejects.toMatchObject({ code: 'invalid-player-count' });

    const empty = await prepare({
      seatCount: 5,
      players: FIVE.slice(0, 4),
      presets: START_ROLES,
    });
    await expect(startTestGame(empty.manager, empty.roomId, host.accountId).completed)
      .rejects.toMatchObject({ code: 'unfilled-seats' });

    const unpreset = await prepare();
    await expect(startTestGame(unpreset.manager, unpreset.roomId, host.accountId).completed)
      .rejects.toMatchObject({ code: 'invalid-role-assignment' });

    const badComposition = await prepare({
      presets: ['washerwoman', 'librarian', 'investigator', 'monk', 'imp'],
    });
    await expect(startTestGame(badComposition.manager, badComposition.roomId, host.accountId).completed)
      .rejects.toMatchObject({ code: 'invalid-game-setup' });

    const rooms = [noScript, tooFew, empty, unpreset, badComposition];
    for (const room of rooms) {
      expect((await room.manager.get(room.roomId, host.accountId)).status).toBe('lobby');
    }

    const guarded = await prepare({ presets: START_ROLES });
    await expect(startTestGame(guarded.manager, guarded.roomId, bob.accountId).completed)
      .rejects.toMatchObject({ code: 'forbidden' });
    expect((await guarded.manager.get(guarded.roomId, host.accountId)).status).toBe('lobby');

    for (const [index, role] of START_ROLES.entries()) {
      await setTestPreset(unpreset.manager, unpreset.roomId, index + 1, role);
    }
    const retried = await startTestGame(unpreset.manager, unpreset.roomId, host.accountId).completed;
    expect(retried.room.status).toBe('playing');
  });

  it('locks the room into playing, projects by viewer and finishes when the game ends', async () => {
    const { manager, roomId, started } = await startFiveSeatGame('dealt');
    expect(started.room.status).toBe('playing');
    expect(started.gameId).toBe('game-1');

    await expect(manager.addSeat(roomId, host.accountId))
      .rejects.toMatchObject({ code: 'room-started' });
    await expect(manager.join(roomId, grace, KEY))
      .rejects.toMatchObject({ code: 'room-started' });
    await expect(manager.join(roomId, bob, undefined))
      .resolves.toMatchObject({ status: 'playing' });

    expect((await manager.getSetup(roomId, bob.accountId)).readiness.canStart).toBe(true);
    expect((await manager.getConfiguration(roomId, host.accountId)).rolePresets).toEqual(
      START_ROLES.map((role, index) => ({
        seat: index + 1,
        role,
        requirements: [],
      })),
    );

    const hostView = await manager.getGameView(roomId, host.accountId);
    expect(hostView).toMatchObject({
      kind: 'storyteller',
      phase: 'night',
      dayNumber: 0,
      players: START_ROLES.map((role, index) => ({
        seat: index + 1,
        role,
        alignment: index >= 3 ? 'evil' : 'good',
      })),
    });
    const bobView = await manager.getGameView(roomId, bob.accountId);
    expect(bobView).toMatchObject({
      kind: 'player',
      self: { seat: 1, identity: { role: 'washerwoman', alignment: 'good' } },
    });
    const watcherView = await manager.getGameView(roomId, watcher.accountId);
    expect(watcherView).toMatchObject({
      kind: 'public',
      players: [1, 2, 3, 4, 5].map((seat) => ({ seat, alive: true })),
    });
    await expect(manager.getGameView(roomId, grace.accountId))
      .rejects.toMatchObject({ code: 'not-member' });

    await manager.dispatch(roomId, host.accountId, { type: 'enterNight' }).completed;
    const day = await manager.dispatch(roomId, host.accountId, { type: 'enterDay' }).completed;
    expect(day).toMatchObject({ type: 'enterDay', ended: false });
    expect((await manager.getGameView(roomId, bob.accountId)).dayNumber).toBe(1);

    const ended = await manager.dispatch(roomId, host.accountId, {
      type: 'forceEnd', winner: 'good', reason: '测试终局',
    }).completed;
    expect('ended' in ended && ended.ended).toBe(true);
    expect((await manager.get(roomId, host.accountId)).status).toBe('finished');
    await expect(manager.dispatch(roomId, host.accountId, { type: 'enterDay' }).completed)
      .rejects.toMatchObject({ code: 'game-ended' });
    await expect(startTestGame(manager, roomId, host.accountId).completed)
      .rejects.toMatchObject({ code: 'game-ended' });
    expect(await manager.list(bob.accountId)).toEqual([]);
  });

  it('reports each seated account with its true role, alignment and result when the game ends', async () => {
    const finished: FinishedGame[] = [];
    const repository = createInMemoryRoomRepository();
    const { manager, roomId, started } = await startFiveSeatGame('dealt', {
      repository, onGameFinished: result => { finished.push(result); },
    });
    // Emulate a repository membership change after admission; the fixed seat remains in the result.
    const room = (await repository.find(roomId))!;
    expect(await repository.save({ ...room, members: room.members.filter(m => m.accountId !== frank.accountId), version: room.version + 1 }, room.version)).toBe(true);
    await manager.dispatch(roomId, host.accountId, {
      type: 'forceEnd', winner: 'good', reason: '测试终局',
    }).completed;

    expect(finished).toHaveLength(1);
    const { journal, ...reported } = finished[0]!;
    expect(reported).toEqual({
      gameId: started.gameId,
      revealed: true,
      winner: 'good',
      reason: '测试终局',
      endedAt: 1000,
      players: [
        { accountId: bob.accountId, seat: 1, displayName: '鲍勃', role: 'washerwoman', alignment: 'good', won: true, alive: true },
        { accountId: charlie.accountId, seat: 2, displayName: '查理', role: 'librarian', alignment: 'good', won: true, alive: true },
        { accountId: dave.accountId, seat: 3, displayName: '戴夫', role: 'investigator', alignment: 'good', won: true, alive: true },
        { accountId: eve.accountId, seat: 4, displayName: '伊芙', role: 'poisoner', alignment: 'evil', won: false, alive: true },
        { accountId: frank.accountId, seat: 5, displayName: '弗兰克', role: 'imp', alignment: 'evil', won: false, alive: true },
      ],
    });
    // 终局日志以 game.ended 封卷，宿主据此落库后可离线复盘。
    expect(journal.length).toBeGreaterThan(0);
    expect(journal.at(-1)?.event).toEqual({ type: 'game.ended', winner: 'good', reason: '测试终局' });
    expect(journal.every(entry => entry.seq > 0)).toBe(true);
  });

  it('keeps the room finished and does not retry when the completion callback rejects', async () => {
    const failure = new Error('stats store unavailable');
    const attempts: FinishedGame[] = [];
    const { manager, roomId } = await startFiveSeatGame('dealt', {
      onGameFinished: async result => {
        attempts.push(result);
        throw failure;
      },
    });

    await expect(manager.dispatch(roomId, host.accountId, {
      type: 'forceEnd', winner: 'good', reason: '测试终局',
    }).completed).rejects.toBe(failure);

    // 房间在回调之前以 CAS 提交为 finished；回调失败只把本次操作上报为失败，不回滚房间。
    expect((await manager.get(roomId, host.accountId)).status).toBe('finished');
    expect(attempts).toHaveLength(1);

    // 没有自动补写或对账入口：已结束房间拒绝后续命令，回调不会再次触发。
    await expect(manager.dispatch(roomId, host.accountId, { type: 'enterDay' }).completed)
      .rejects.toMatchObject({ code: 'game-ended' });
    expect(attempts).toHaveLength(1);
  });

  it('derives the engine actor from room authority instead of client input', async () => {
    const { manager, roomId } = await prepare({ presets: START_ROLES });
    await expect(manager.dispatch(roomId, host.accountId, { type: 'enterDay' }).completed)
      .rejects.toMatchObject({ code: 'game-not-started' });
    await startTestGame(manager, roomId, host.accountId).completed;
    await manager.dispatch(roomId, host.accountId, { type: 'enterNight' }).completed;

    await expect(manager.dispatch(roomId, bob.accountId, { type: 'enterDay' }).completed)
      .rejects.toMatchObject({ code: 'forbidden' });
    await expect(manager.dispatch(roomId, host.accountId, { type: 'nominate', nominee: 2 }).completed)
      .rejects.toMatchObject({ code: 'forbidden' });
    await expect(manager.dispatch(roomId, watcher.accountId, {
      type: 'publicClaim', claim: { type: 'statement', text: '大家好' },
    }).completed).rejects.toMatchObject({ code: 'forbidden' });
    await expect(manager.dispatch(roomId, host.accountId, {
      type: 'nonsense',
    } as unknown as RoomGameCommand).completed).rejects.toMatchObject({ code: 'invalid-game-command' });
    await expect(manager.dispatch(roomId, host.accountId, { type: 'storytellerKill', target: 2 }).completed)
      .resolves.toMatchObject({ ended: false });
  });

  it('routes pending decisions to the storyteller or the owning seat only', async () => {
    const gateway: DecisionGateway = createDecisionGateway();
    const { manager, roomId } = await startFiveSeatGame('dealt', { createGateway: () => gateway });

    const storytellerDecision = gateway.open({
      kind: 'storyteller',
      question: { prompt: '谁被毒了？' },
      parse: (answer: unknown) => String(answer),
    });
    storytellerDecision.catch(() => undefined);
    const playerDecision = gateway.open({
      kind: 'nightChoice',
      question: { prompt: '选择目标' },
      ownerSeat: 1,
      parse: (answer: unknown) => String(answer),
    });
    playerDecision.catch(() => undefined);

    expect(gateway.pending().map((decision) => decision.id)).toEqual(['dec1', 'dec2']);
    expect((await manager.pendingDecisions(roomId, host.accountId)).map((decision) => decision.id))
      .toEqual(['dec1', 'dec2']);
    expect((await manager.pendingDecisions(roomId, bob.accountId)).map((decision) => decision.id))
      .toEqual(['dec2']);
    expect(await manager.pendingDecisions(roomId, charlie.accountId)).toEqual([]);
    expect(await manager.pendingDecisions(roomId, watcher.accountId)).toEqual([]);

    await expect(manager.answerDecision(roomId, bob.accountId, 'dec1' as DecisionId, 'x'))
      .rejects.toMatchObject({ code: 'decision-not-owner' });
    await expect(manager.answerDecision(roomId, bob.accountId, 'dec9' as DecisionId, 'x'))
      .rejects.toMatchObject({ code: 'decision-not-found' });
    await expect(manager.answerDecision(roomId, watcher.accountId, 'dec2' as DecisionId, 'x'))
      .rejects.toMatchObject({ code: 'decision-not-owner' });

    await manager.answerDecision(roomId, host.accountId, 'dec1' as DecisionId, '爱丽丝');
    await expect(storytellerDecision).resolves.toBe('爱丽丝');

    await manager.abandonDecision(roomId, bob.accountId, 'dec2' as DecisionId);
    await expect(playerDecision).rejects.toThrow('abandoned');
    expect(gateway.pending()).toEqual([]);
  });

  it('rejects other write commands while a decision is pending', async () => {
    const gateway = createDecisionGateway();
    const { manager, roomId } = await startFiveSeatGame('night', { createGateway: () => gateway });

    const decision = gateway.open({
      kind: 'storyteller',
      question: { prompt: '选一个' },
      parse: (answer: unknown) => String(answer),
    });
    decision.catch(() => undefined);

    await expect(manager.dispatch(roomId, host.accountId, { type: 'enterDay' }).completed)
      .rejects.toMatchObject({ code: 'decision-pending' });
    await expect(manager.dispatch(roomId, bob.accountId, { type: 'nominate', nominee: 2 }).completed)
      .rejects.toMatchObject({ code: 'decision-pending' });

    await manager.answerDecision(roomId, host.accountId, 'dec1' as DecisionId, 'ok');
    await expect(decision).resolves.toBe('ok');
    await expect(manager.dispatch(roomId, host.accountId, { type: 'enterDay' }).completed)
      .resolves.toMatchObject({ type: 'enterDay', ended: false });
  });

  it('keeps the first night open to decision answers outside the command queue', async () => {
    const registry = createTestRegistry();
    let chosen = '';
    registry.register({
      id: 'imp',
      team: 'demon',
      firstNightOrder: 1,
      hooks: {
        onFirstNight: async (ctx) => {
          chosen = await ctx.storyteller.decide({
            type: 'freeform',
            prompt: '首夜杀谁？',
            schema: { parse: (value) => String(value) },
          });
        },
      },
    });
    const { manager, roomId } = await startFiveSeatGame('dealt', { registry });
    const firstNight = manager.dispatch(roomId, host.accountId, { type: 'enterNight' }).completed;
    const pending = await waitForPendingDecision(manager, roomId, host.accountId);
    expect(pending).toHaveLength(1);
    expect(pending[0]!.kind).toBe('storyteller');

    // 首夜挂起与对局中挂起同属“决策挂起”：其他写命令被拒绝，应答仍走旁路。
    await expect(manager.dispatch(roomId, host.accountId, { type: 'enterDay' }).completed)
      .rejects.toMatchObject({ code: 'decision-pending' });

    await manager.answerDecision(roomId, host.accountId, pending[0]!.id, '2');
    expect(await firstNight).toMatchObject({ type: 'enterNight', ended: false });
    expect((await manager.get(roomId, host.accountId)).status).toBe('playing');
    expect(chosen).toBe('2');
  });

  it('rolls the room back to the lobby when role setup fails', async () => {
    let fail = true;
    const registry = createTestRegistry();
    registry.register({
      id: 'imp',
      team: 'demon',
      hooks: {
        onSetup: async () => {
          if (fail) throw new Error('role setup exploded');
        },
      },
    });
    const { manager, roomId } = await prepare({ presets: START_ROLES, deps: { registry } });

    await expect(startTestGame(manager, roomId, host.accountId).completed).rejects.toThrow('role setup exploded');
    expect((await manager.get(roomId, host.accountId)).status).toBe('lobby');
    expect((await manager.getConfiguration(roomId, host.accountId)).rolePresets).toEqual(
      START_ROLES.map((role, index) => ({
        seat: index + 1,
        role,
        requirements: [],
      })),
    );
    await expect(manager.dispatch(roomId, host.accountId, { type: 'enterDay' }).completed)
      .rejects.toMatchObject({ code: 'game-not-started' });
    await expect(manager.getGameView(roomId, host.accountId))
      .rejects.toMatchObject({ code: 'game-not-started' });

    fail = false;
    const retried = await startTestGame(manager, roomId, host.accountId).completed;
    expect(retried.room.status).toBe('playing');
    expect(retried.gameId).toBe('game-2');
  });

  it.each([false, true])('keeps the dealt game in a failed session when its first night fails (cleanup throws: %s)', async cleanupThrows => {
    const registry = createTestRegistry();
    registry.register({
      id: 'imp', team: 'demon', firstNightOrder: 1,
      hooks: { onFirstNight: async () => { throw new Error('first night exploded'); } },
    });
    const source = createDecisionGateway();
    const gateway: DecisionGateway = {
      ...source,
      get closed() { return source.closed; },
      close() {
        const wasClosed = source.closed;
        source.close();
        if (cleanupThrows && !wasClosed) throw new Error('gateway cleanup failed');
      },
    };
    const { manager, roomId, started: dealt } = await startFiveSeatGame('dealt', { registry, createGateway: () => gateway });
    const ready = await manager.getGameSnapshot(roomId, bob.accountId);
    expect(ready).toMatchObject({
      gameId: dealt.gameId, lifecycle: 'ready', busy: false,
      view: { kind: 'player', self: { identity: { role: 'washerwoman', alignment: 'good' } } },
    });

    const firstNight = manager.dispatch(roomId, host.accountId, { type: 'enterNight' });
    await expect(firstNight.accepted).resolves.toMatchObject({ gameId: dealt.gameId });
    await expect(firstNight.completed).rejects.toThrow('first night exploded');
    expect((await manager.get(roomId, host.accountId)).status).toBe('playing');
    expect(await manager.getGameSnapshot(roomId, host.accountId)).toMatchObject({
      gameId: dealt.gameId, lifecycle: 'failed', busy: false, error: expect.any(String), decisions: [],
    });
    expect((await manager.getGameSnapshot(roomId, bob.accountId)).view).toEqual(ready.view);
    expect(gateway.closed).toBe(true);
    await expect(manager.dispatch(roomId, host.accountId, { type: 'enterNight' }).completed)
      .rejects.toMatchObject({ code: 'invalid-game' });
    await expect(startTestGame(manager, roomId, host.accountId).completed)
      .rejects.toMatchObject({ code: 'room-started' });
    expect((await manager.close(roomId, host.accountId)).status).toBe('closed');
  });

  it('lets the host reclaim a playing room whose session was discarded', async () => {
    const repository = createInMemoryRoomRepository();
    let savesUntilFailure = 0;
    const failing: RoomRepository = {
      insert: (room) => repository.insert(room),
      find: (id) => repository.find(id),
      list: () => repository.list(),
      delete: (id, expectedVersion) => repository.delete(id, expectedVersion),
      save: async (room, expectedVersion) => {
        if (savesUntilFailure > 0 && --savesUntilFailure === 0) throw new Error('rollback save failed');
        return repository.save(room, expectedVersion);
      },
    };
    const registry = createTestRegistry();
    registry.register({
      id: 'imp',
      team: 'demon',
      hooks: { onSetup: async () => { throw new Error('role setup exploded'); } },
    });
    const { manager, roomId } = await prepare({
      presets: START_ROLES,
      deps: { registry, repository: failing },
    });

    savesUntilFailure = 2; // 开局提交成功，初始化失败后的回滚提交失败
    await expect(startTestGame(manager, roomId, host.accountId).completed).rejects.toThrow('role setup exploded');

    expect((await manager.get(roomId, host.accountId)).status).toBe('playing');
    await expect(manager.dispatch(roomId, host.accountId, { type: 'enterDay' }).completed)
      .rejects.toMatchObject({ code: 'game-not-started' });

    await expect(manager.close(roomId, bob.accountId)).rejects.toMatchObject({ code: 'forbidden' });
    const closed = await manager.close(roomId, host.accountId);
    expect(closed).toMatchObject({ status: 'closed', members: [] });
    await expect(manager.get(roomId, host.accountId)).rejects.toMatchObject({ code: 'room-not-found' });
  });

  it('lets the host reclaim a playing room whose game ended but was never marked finished', async () => {
    const repository = createInMemoryRoomRepository();
    let savesUntilFailure = 0;
    const failing: RoomRepository = {
      insert: (room) => repository.insert(room),
      find: (id) => repository.find(id),
      list: () => repository.list(),
      delete: (id, expectedVersion) => repository.delete(id, expectedVersion),
      save: async (room, expectedVersion) => {
        if (savesUntilFailure > 0 && --savesUntilFailure === 0) throw new Error('finish save failed');
        return repository.save(room, expectedVersion);
      },
    };
    const { manager, roomId } = await startFiveSeatGame('dealt', { repository: failing });

    savesUntilFailure = 1; // 终局提交失败：引擎已结束，房间停在 playing，会话仍在进程内
    await expect(manager.dispatch(roomId, host.accountId, {
      type: 'forceEnd', winner: 'good', reason: '测试终局',
    }).completed).rejects.toThrow('finish save failed');
    expect((await manager.getGameSnapshot(roomId, host.accountId)).error).toEqual(expect.any(String));

    expect((await manager.get(roomId, host.accountId)).status).toBe('playing');
    // 关闭门禁先于权限检查：非房主得到 forbidden，而不是 room-started。
    await expect(manager.close(roomId, bob.accountId)).rejects.toMatchObject({ code: 'forbidden' });

    const closed = await manager.close(roomId, host.accountId);
    expect(closed).toMatchObject({ status: 'closed', members: [] });
    await expect(manager.getGameView(roomId, host.accountId)).rejects.toMatchObject({ code: 'room-not-found' });
  });

  it('maps core command failures onto protocol room codes', async () => {
    const { manager, roomId } = await startFiveSeatGame('night');

    await expect(manager.dispatch(roomId, host.accountId, { type: 'endDay' }).completed)
      .rejects.toMatchObject({ code: 'wrong-phase' });

    await manager.dispatch(roomId, host.accountId, { type: 'enterDay' }).completed;
    await expect(manager.dispatch(roomId, host.accountId, { type: 'enterDay' }).completed)
      .rejects.toMatchObject({ code: 'wrong-phase' });
    await expect(manager.dispatch(roomId, bob.accountId, { type: 'nominate', nominee: 99 }).completed)
      .rejects.toMatchObject({ code: 'invalid-nomination' });
    await expect(manager.dispatch(roomId, host.accountId, { type: 'storytellerKill', target: 99 }).completed)
      .rejects.toMatchObject({ code: 'invalid-game-command' });
    await expect(manager.dispatch(roomId, host.accountId, {
      type: 'forceEnd', winner: 'good', reason: ' ',
    }).completed).rejects.toMatchObject({ code: 'invalid-game-command' });
    expect((await manager.get(roomId, host.accountId)).status).toBe('playing');

    await manager.dispatch(roomId, host.accountId, { type: 'storytellerKill', target: 1 }).completed;
    await expect(manager.dispatch(roomId, bob.accountId, { type: 'nominate', nominee: 2 }).completed)
      .rejects.toMatchObject({ code: 'nominator-dead' });

    await manager.dispatch(roomId, host.accountId, { type: 'endDay' }).completed;
    await expect(manager.dispatch(roomId, bob.accountId, {
      type: 'publicClaim', claim: { type: 'statement', text: '我来晚了' },
    }).completed).rejects.toMatchObject({ code: 'day-ended' });
  });

  it('answers and abandons decisions by protocol code', async () => {
    const gateway = createDecisionGateway();
    const { manager, roomId } = await startFiveSeatGame('dealt', { createGateway: () => gateway });

    const storytellerDecision = gateway.open({
      kind: 'storyteller',
      question: { prompt: '选一个' },
      parse: (answer: unknown) => {
        if (answer !== 'ok') throw new Error('answer must be ok');
        return 'ok';
      },
    });
    storytellerDecision.catch(() => undefined);
    const playerDecision = gateway.open({
      kind: 'nightChoice',
      question: { prompt: '选择目标' },
      ownerSeat: 1,
      parse: (answer: unknown) => String(answer),
    });
    playerDecision.catch(() => undefined);

    await expect(manager.answerDecision(roomId, host.accountId, 'dec1' as DecisionId, 'bad'))
      .rejects.toMatchObject({ code: 'invalid-decision-answer' });
    expect(gateway.pending().map((decision) => decision.id)).toEqual(['dec1', 'dec2']);

    await manager.answerDecision(roomId, host.accountId, 'dec1' as DecisionId, 'ok');
    await expect(storytellerDecision).resolves.toBe('ok');

    await expect(manager.abandonDecision(roomId, charlie.accountId, 'dec2' as DecisionId))
      .rejects.toMatchObject({ code: 'decision-not-owner' });
    await manager.abandonDecision(roomId, bob.accountId, 'dec2' as DecisionId);
    await expect(playerDecision).rejects.toThrow('abandoned');
    await expect(manager.abandonDecision(roomId, bob.accountId, 'dec2' as DecisionId))
      .resolves.toBeUndefined();
    await expect(manager.abandonDecision(roomId, bob.accountId, 'dec9' as DecisionId))
      .resolves.toBeUndefined();
    expect(gateway.pending()).toEqual([]);

    await manager.dispatch(roomId, host.accountId, {
      type: 'forceEnd', winner: 'good', reason: '测试终局',
    }).completed;
    expect(gateway.closed).toBe(true);
    // 已接收的同一答案可重放，换答案或提交未完成的决策仍需拒绝。
    await expect(manager.answerDecision(roomId, host.accountId, 'dec1' as DecisionId, 'ok'))
      .resolves.toBeUndefined();
    await expect(manager.answerDecision(roomId, host.accountId, 'dec1' as DecisionId, 'changed'))
      .rejects.toMatchObject({ code: 'invalid-game' });
    await expect(manager.answerDecision(roomId, bob.accountId, 'dec2' as DecisionId, 'ok'))
      .rejects.toMatchObject({ code: 'decision-closed' });
  });

  it('keeps a player choice with its owner until a timeout is established', async () => {
    const gateway = createDecisionGateway();
    const { manager, roomId } = await startFiveSeatGame('dealt', { createGateway: () => gateway });

    const nightChoice = gateway.open({
      kind: 'choose',
      question: { prompt: '选择目标' },
      ownerSeat: 1,
      parse: (answer: unknown) => String(answer),
    });
    nightChoice.catch(() => undefined);
    await expect(manager.answerDecision(roomId, charlie.accountId, 'dec1' as DecisionId, 'x'))
      .rejects.toMatchObject({ code: 'decision-not-owner' });
    await expect(manager.abandonDecision(roomId, charlie.accountId, 'dec1' as DecisionId))
      .rejects.toMatchObject({ code: 'decision-not-owner' });
    await expect(manager.answerDecision(roomId, host.accountId, 'dec1' as DecisionId, '爱丽丝'))
      .rejects.toMatchObject({ code: 'forbidden' });
    await expect(manager.abandonDecision(roomId, host.accountId, 'dec1' as DecisionId))
      .rejects.toMatchObject({ code: 'forbidden' });
    expect((await manager.getGameSnapshot(roomId, host.accountId)).decisions[0]!.canAnswer).toBe(false);
    await manager.answerDecision(roomId, bob.accountId, 'dec1' as DecisionId, '爱丽丝');
    await expect(nightChoice).resolves.toBe('爱丽丝');
    expect(gateway.pending()).toEqual([]);
  });

  it('rejects game commands after the room is closed', async () => {
    const { manager, roomId } = await prepare({ presets: START_ROLES });
    await manager.close(roomId, host.accountId);
    await expect(manager.dispatch(roomId, host.accountId, { type: 'enterDay' }).completed)
      .rejects.toMatchObject({ code: 'room-not-found' });
  });

  it('lets the host abort a dealt AI game with a guest without awarding a result', async () => {
    const finished: FinishedGame[] = [];
    const { manager, roomId } = await prepare({
      players: [{ ...bob, guest: true }, ...FIVE.slice(1)],
      deps: {
        aiAvailable: async () => true,
        decideStoryteller: () => async () => { throw new Error('unexpected decision'); },
        onGameFinished: game => { finished.push(game); },
      },
    });
    await manager.chooseStoryteller(roomId, host.accountId, 'ai');
    const stale = createTestGameIds('previous')();
    await expect(manager.abort(roomId, host.accountId, stale)).rejects.toMatchObject({ code: 'game-not-started' });
    const { gameId } = await manager.startGame(roomId, host.accountId).completed;
    await expect(manager.abort(roomId, host.accountId, stale)).rejects.toMatchObject({ code: 'invalid-game' });
    await expect(manager.dispatch(roomId, host.accountId, {
      type: 'forceEnd', winner: 'good', reason: '房主不能指定赢家',
    }).completed).rejects.toMatchObject({ code: 'forbidden' });
    await expect(manager.abort(roomId, host.accountId, gameId)).resolves.toMatchObject({ status: 'closed', members: [] });
    expect(await manager.active(bob.accountId)).toBeNull();
    expect(finished).toEqual([]);
  });

  it('lets only the current host abort while another storyteller is waiting on a night decision', async () => {
    const registry = createTestRegistry();
    registry.register({ id: 'imp', team: 'demon', firstNightOrder: 1, hooks: {
      onFirstNight: async ctx => { await ctx.storyteller.decide({ type: 'chooseAlignment', prompt: '裁决阵营' }); },
    } });
    const finished: FinishedGame[] = [];
    const { manager, roomId } = await prepare({
      presets: START_ROLES, deps: { registry, onGameFinished: game => { finished.push(game); } },
    });
    await manager.transferHost(roomId, host.accountId, bob.accountId);
    const { gameId } = await startTestGame(manager, roomId, host.accountId).completed;
    const night = manager.dispatch(roomId, host.accountId, { type: 'enterNight' });
    await night.accepted;
    await waitForPendingDecision(manager, roomId, host.accountId);
    await expect(promptly(manager.abort(roomId, host.accountId, gameId))).rejects.toMatchObject({ code: 'forbidden' });
    await expect(promptly(manager.abort(roomId, bob.accountId, gameId))).resolves.toMatchObject({ status: 'closed', members: [] });
    await expect(night.completed).rejects.toThrow();
    await expect(manager.get(roomId, watcher.accountId)).rejects.toMatchObject({ code: 'room-not-found' });
    expect(finished).toEqual([]);
  });

  it('keeps the daytime session usable if abort loses the room version check', async () => {
    const repository = createInMemoryRoomRepository();
    const { manager, roomId, started } = await startFiveSeatGame('day', { repository });
    const remove = repository.delete;
    repository.delete = async () => false;
    await expect(manager.abort(roomId, host.accountId, started.gameId)).rejects.toMatchObject({ code: 'version-conflict' });
    repository.delete = remove;
    await manager.dispatch(roomId, host.accountId, { type: 'nominations' }).completed;
    await expect(manager.abort(roomId, host.accountId, started.gameId)).resolves.toMatchObject({ status: 'closed' });
  });

  it('closes a finished room and reclaims its in-process session', async () => {
    const { manager, roomId, started } = await startFiveSeatGame('dealt');

    await expect(manager.close(roomId, host.accountId))
      .rejects.toMatchObject({ code: 'room-started' });

    await manager.dispatch(roomId, host.accountId, {
      type: 'forceEnd', winner: 'good', reason: '测试终局',
    }).completed;
    expect((await manager.getGameView(roomId, host.accountId)).kind).toBe('storyteller');
    await expect(manager.abort(roomId, host.accountId, started.gameId))
      .rejects.toMatchObject({ code: 'game-ended' });
    await expect(manager.close(roomId, bob.accountId))
      .rejects.toMatchObject({ code: 'forbidden' });

    const closed = await manager.close(roomId, host.accountId);
    expect(closed).toMatchObject({ status: 'closed', members: [] });
    await expect(manager.getGameView(roomId, host.accountId))
      .rejects.toMatchObject({ code: 'room-not-found' });
    await expect(manager.pendingDecisions(roomId, host.accountId))
      .rejects.toMatchObject({ code: 'room-not-found' });
  });

  it('reclaims a finished room once its ttl elapses without any client leave', async () => {
    const { manager, roomId, clock, expiresAt } = await finishedRoomWithTtl();
    expect((await manager.get(roomId, host.accountId)).status).toBe('finished');

    clock.time = expiresAt - 1;
    await manager.reclaimFinishedRooms();
    expect((await manager.get(roomId, host.accountId)).status).toBe('finished');

    clock.time = expiresAt;
    await manager.reclaimFinishedRooms();
    await expect(manager.get(roomId, host.accountId)).rejects.toMatchObject({ code: 'room-not-found' });
    await expect(manager.getGameView(roomId, host.accountId)).rejects.toMatchObject({ code: 'room-not-found' });
    await expect(manager.pendingDecisions(roomId, host.accountId)).rejects.toMatchObject({ code: 'room-not-found' });
  });

  it('leaves lobby rooms untouched while reclaiming finished rooms', async () => {
    const { manager, roomId, clock, expiresAt } = await finishedRoomWithTtl();
    const lobby = await createHumanRoom(manager, secondHost, { title: '大厅', roomKey: KEY });

    clock.time = expiresAt;
    await manager.reclaimFinishedRooms();
    await expect(manager.get(roomId, host.accountId)).rejects.toMatchObject({ code: 'room-not-found' });
    expect((await manager.get(lobby.id, secondHost.accountId)).status).toBe('lobby');
  });

  it('rejects a non-positive finished room ttl at construction', () => {
    expect(() => kit({ finishedRoomTtlMs: 0 })).toThrow(/finished room ttl/);
  });

  it('skips a reclaim round instead of rejecting when the host clock is invalid', async () => {
    let time = 1000;
    const { manager } = kit({ now: () => time });
    time = -1;
    await expect(manager.reclaimFinishedRooms()).resolves.toBeUndefined();
  });

  it('aligns the next reclaim time with rooms persisted before this process started', async () => {
    const first = await finishedRoomWithTtl();
    first.manager.dispose();

    const { manager } = kit(first.deps);
    const { repository } = first.deps;
    first.clock.time = first.expiresAt - 1;
    await manager.reclaimFinishedRooms();
    expect((await repository.find(first.roomId))?.status).toBe('finished');

    first.clock.time = first.expiresAt;
    await manager.reclaimFinishedRooms();
    expect(await repository.find(first.roomId)).toBeUndefined();
  });
});
