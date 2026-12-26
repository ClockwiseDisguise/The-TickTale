import { describe, expect, it } from 'vitest';
import type { SnapshotDto } from '@ticktale/protocol';
import type { AccountId, RoomId } from '@ticktale/core';
import type { Application } from '@ticktale/communication';
import { createInMemoryJoinThrottle, createInMemoryRoomRepository, createRoomManager } from '@ticktale/room';
import { alsaahir } from '../../../../packages/characters/src/townsfolk/alsaahir.js';
import { reviewDeclarationInRoomForTest } from '../../../../packages/room/test/day-test-helpers.js';
import { createHumanRoom, createTestGameIds, createTestRandom, createTestRegistry, createTestRoomKeyHasher, setTestPreset, startTestGame } from '../../../../packages/room/test/test-kit.js';
import { createInitialPlayerState, parseTurnOutput, type PlayerContext } from '@ticktale/llm/player';
import { actionCommand, createSeatActionBindings, defaultAnswer, planPlayerActions } from '../../src/application/ai-player/runtime/room-ai-actions.js';
import { mapGameSnapshot } from '../../src/application/rooms/view-mapper.js';
import { createRoomAiPlayers, type RoomActionSeat } from '../../src/application/ai-player/runtime/room-ai-players.js';
import { createSeatTurns } from '../../src/application/ai-player/runtime/room-ai-turns.js';
import { createRoomAiBudget } from '../../src/application/ai-player/runtime/room-ai-budget.js';
import { declarationClock } from '../support/declaration-clock.js';

function snapshot(role: string | null = 'empath', alive = true): SnapshotDto {
  return { room: { status: 'playing', members: [] }, setup: { script: { roles: ['alsaahir', 'empath', 'baron', 'imp', 'harpy'] } }, roles: [],
    game: { id: 'aph-ai', lifecycle: 'running', busy: false, phase: 'day', dayNumber: 3, dayStage: 'chat', phaseDeadline: 30_000,
      self: { seat: 1, role, alignment: 'good', usedDeclarationsToday: [] },
      players: [{ seat: 1, alive }, { seat: 2, alive: true }, { seat: 3, alive: false }],
      journalHead: 0, journalEpoch: 'public', actions: [], decisions: [], voting: null, nominations: [],
      pendingExecution: null, executionResolved: false, verdict: null,
    } } as unknown as SnapshotDto;
}
const find = (current: SnapshotDto) => planPlayerActions(current, false, 1000).find(plan => plan.task.kind === 'teamGuess');

describe('Alsaahir AI 公开伪装入口', () => {
  it.each(['alsaahir', 'empath', 'baron', null])('%s 与其他所有存活玩家具有相同候选和每日可跳过入口', role => {
    const plan = find(snapshot(role));
    expect(plan?.task).toMatchObject({ kind: 'teamGuess', candidates: [1, 2, 3], allowSkip: true });
    expect(plan?.task).not.toHaveProperty('options');
    expect(plan?.deadlineAt).toBe(30_000);
    expect(defaultAnswer(plan!.task)).toBeUndefined();
  });

  it.each(['chat', 'nominations', 'debate'] as const)('%s 阶段允许存活玩家声明，包括非被提名者', stage => {
    const current = snapshot(); current.game!.dayStage = stage;
    if (stage === 'debate') current.game!.pendingNomination = { nominator: 2, nominee: 3 };
    expect(find(current)).toBeDefined();
  });

  it.each(['dead', 'used', 'night', 'busy', 'vote', 'accepting', 'execution', 'complete', 'ballot', 'declaration', 'review', 'ended', 'no-seat', 'no-script'] as const)(
    '%s 不提供猜测入口', blocked => {
      const current = snapshot(); const game = current.game!;
      if (blocked === 'dead') game.players[0]!.alive = false;
      else if (blocked === 'used') game.self!.usedDeclarationsToday = ['teamGuess'];
      else if (blocked === 'night') game.phase = 'night';
      else if (blocked === 'busy') game.busy = true;
      else if (blocked === 'ballot') game.voting = { id: 'v', nominator: 2, nominee: 1, order: [1, 2, 3], cursor: 0, deadline: 10_000, ballots: [] };
      else if (blocked === 'declaration') game.pendingDeclaration = { actor: 2, ability: 'slayer', target: 1, intentId: 'other' };
      else if (blocked === 'review') game.pendingDeclarationReview = { id: 'r', actor: 2, day: 3, claim: { type: 'teamGuess', guesses: [{ target: 1, team: 'demon' }] } };
      else if (blocked === 'ended') game.lifecycle = 'ended';
      else if (blocked === 'no-seat') game.players = game.players.slice(1);
      else if (blocked === 'no-script') current.setup.script!.roles = ['empath', 'baron', 'imp'];
      else game.dayStage = blocked;
      expect(find(current)).toBeUndefined();
    },
  );

  it('机会 key 只依赖当天和公开座位，认知换角与日志变化不能获得新机会', () => {
    const current = snapshot(); const original = find(current)!;
    current.game!.self!.role = 'imp'; current.game!.journalHead = 33;
    expect(find(current)?.key).toBe(original.key);
    current.game!.self!.seat = 2; expect(find(current)?.key).not.toBe(original.key);
    current.game!.self!.seat = 1; current.game!.dayNumber++;
    expect(find(current)?.key).not.toBe(original.key);
  });

  it('候选包含本人与死者，每种合法类型转换为带 operationId 的结构化公开声明', () => {
    const plan = find(snapshot())!;
    for (const target of [1, 2, 3]) for (const team of ['minion', 'demon'] as const) {
      expect(actionCommand(plan, { kind: 'teamGuess', guesses: [{ target, team }] }, 'aph-op')).toEqual({
        type: 'publicClaim', intentId: 'aph-op', claim: { type: 'teamGuess', guesses: [{ target, team }] },
      });
    }
    for (const guesses of [[], [{ target: 99, team: 'demon' }], [{ target: 2, team: 'minion' }, { target: 2, team: 'demon' }], [{ target: 2, team: 'evil' }]]) {
      expect(() => actionCommand(plan, { kind: 'teamGuess', guesses } as never, 'invalid')).toThrow();
    }
    expect(() => actionCommand(plan, { kind: 'skip' }, 'skip')).toThrow();
  });
});

it('Harpy 复用有序 choosePlayers，存活敌人优先的失败恢复不选已知队友或自己', () => {
  const state = createInitialPlayerState([2, 3, 4, 5], { cardId: 'pink-elf' });
  const context: PlayerContext = {
    ...state, day: 1, phase: 'night',
    self: { seat: 1, name: 'harpy', role: 'harpy', alignment: 'evil', alive: true, deadVoteAvailable: true },
    board: [1, 2, 3, 4, 5].map(seat => ({ seat, name: String(seat), ...(seat === 1 ? { isSelf: true as const } : {}), alive: true, deadVoteUsed: false, nominatedToday: false, wasNominatedToday: false })),
    publicLedger: { days: [] }, publicChat: [], privateChat: [],
    information: [{ id: 'recognition', day: 0, phase: 'night', text: '正式互认', recognition: { demon: 2, minions: [1, 3] } }], actions: [],
  };
  const task = { kind: 'choosePlayers', candidates: [1, 2, 3, 4, 5], min: 2, max: 2 } as const;
  expect(defaultAnswer(task, context, () => 0)).toEqual({ kind: 'choosePlayers', seats: [4, 5] });
  const h = snapshot('harpy'); h.game!.phase = 'night';
  h.game!.decisions = [{ kind: 'choose', id: 'harpy-order', type: 'choosePlayer', ownerSeat: 1, canAnswer: true, prompt: '按顺序选两人', candidates: [1, 2, 3], min: 2, max: 2, roles: [], pairs: [], allowNone: false }];
  const plan = planPlayerActions(h, false, 1000)[0]!;
  const parsed = parseTurnOutput({ update: {}, answer: { kind: 'choosePlayers', seats: [3, 1] } }, plan.task, state, { seats: [1, 2, 3], roleIds: ['harpy'] });
  expect(actionCommand(plan, parsed.answer as never, 'harpy-op')).toEqual({ type: 'decision.answer', decisionId: 'harpy-order', answer: [3, 1] });
});

it('必选目标同样约束 AI 的选择和失败恢复，保留合法的选择顺序', () => {
  const current = snapshot('alhadikhia');
  current.game!.phase = 'night';
  current.game!.decisions = [{ kind: 'choose', id: 'required', type: 'choosePlayer', ownerSeat: 1, canAnswer: true,
    prompt: '依次选择三名玩家。', candidates: [1, 2, 3, 4], requiredSeats: [4], min: 3, max: 3, roles: [], pairs: [], allowNone: false }];
  const plan = planPlayerActions(current, false, 1000)[0]!;
  const state = createInitialPlayerState([2, 3, 4], { cardId: 'pink-elf' });
  const parse = (seats: number[]) => parseTurnOutput({ update: {}, answer: { kind: 'choosePlayers', seats } },
    plan.task, state, { seats: [1, 2, 3, 4], roleIds: ['alhadikhia'] }).answer;
  expect(() => parse([1, 2, 3])).toThrow(/4号/);
  expect(parse([2, 4, 1])).toEqual({ kind: 'choosePlayers', seats: [2, 4, 1] });
  expect(defaultAnswer(plan.task, undefined, () => 0)).toEqual({ kind: 'choosePlayers', seats: [4, 1, 2] });
});

it('类型猜测是可被辩护发言打断的可选动作', async () => {
  const current = snapshot('alsaahir');
  const turns = createSeatTurns({ gameId: 'aph-ai', playerId: 'p1', scope: { seats: [1, 2, 3], roleIds: ['empath', 'alsaahir', 'imp'] },
    initialState: createInitialPlayerState([2, 3], { cardId: 'pink-elf' }), now: () => 1000 });
  let modelSignal: { readonly aborted: boolean } | undefined;
  let asked = false;
  const seat: RoomActionSeat = { seat: 1, actor: { id: 'p1', displayName: 'P1' }, turns,
    snapshot: () => current, poll: async () => {}, refresh: async () => {}, revision: () => '0', publicCursor: () => undefined, diedToday: () => false,
    facts: () => ({ revision: '0', day: 3, phase: 'day',
      self: { seat: 1, name: 'P1', role: 'alsaahir', alignment: 'good', alive: true, deadVoteAvailable: true },
      board: current.game!.players.map(player => ({ seat: player.seat, name: String(player.seat), ...(player.seat === 1 ? { isSelf: true as const } : {}), alive: player.alive, deadVoteUsed: false, nominatedToday: false, wasNominatedToday: false })),
      publicLedger: { days: [] }, publicChat: [], privateChat: [], information: [], actions: [] }),
    decide: async (_context, task, call) => { expect(task.kind).toBe('teamGuess'); asked = true; modelSignal = call.signal; return new Promise(() => {}); },
    speak: async (_context, _task, call) => ({ ...call, update: {}, answer: { silent: true } }),
  };
  const application: Pick<Application, 'bindSeatActions' | 'bindSeatChat' | 'subscribeChatEvents'> = {
    bindSeatActions: () => ({ execute: () => { throw Error('unexpected room command'); }, lookup: async () => 'unknown' }),
    bindSeatChat: () => { throw Error('unexpected chat binding'); }, subscribeChatEvents: () => () => {},
  };
  const controller = createRoomAiPlayers({ seats: new Map([['p1', seat]]), application, gameId: 'aph-ai', roomId: 'r', now: () => 1000, budget: createRoomAiBudget(), random: () => 0 });
  try {
    await controller.tick(); await expect.poll(() => asked).toBe(true);
    const defense = turns.run({ requestId: 'defense', requestTask: 'public-chat', priority: 'defense',
      task: { kind: 'speech', channel: 'public', trigger: 'defense' }, refresh: async () => {}, valid: () => true,
      generate: async () => ({ gameId: 'aph-ai', playerId: 'p1', requestId: 'defense', update: {}, answer: { silent: true } }),
      write: async () => { throw Error('silent turn must not write'); }, lookup: async () => 'unknown',
    });
    await expect.poll(() => modelSignal?.aborted).toBe(true);
    expect(await defense).toBe('accepted');
  } finally { await controller.dispose(); turns.dispose(); }
});

it('真实房间中假猜经过审核、只执行一次，并用公开可见状态拒绝已失效的旧计划', async () => {
  const clock = declarationClock();
  const registry = createTestRegistry(); registry.register(alsaahir);
  const rid = '123456' as RoomId, host = 'host' as AccountId, actor = 'p1' as AccountId;
  const manager = createRoomManager({ registry, repository: createInMemoryRoomRepository(), joinThrottle: createInMemoryJoinThrottle(),
    random: createTestRandom(), keys: createTestRoomKeyHasher(), manualProgression: true, roomId: () => rid,
    gameId: createTestGameIds(), now: clock.now });
  try {
    await createHumanRoom(manager, { accountId: host, displayName: host }, { title: 'APH AI', roomKey: 'Night-26', seatCount: 5 });
    const seats = ['washerwoman', 'librarian', 'investigator', 'poisoner', 'imp'];
    const roles = [...seats, 'alsaahir'];
    for (const [index, role] of seats.entries()) {
      const accountId = `p${index + 1}` as AccountId;
      await manager.join(rid, { accountId, displayName: accountId }, 'Night-26');
      await manager.sit(rid, accountId, index + 1); setTestPreset(manager, rid, index + 1, role);
    }
    await manager.setScript(rid, host, { id: 'custom', name: 'APH', roles, minPlayers: 5, maxPlayers: 5 });
    const { gameId } = await startTestGame(manager, rid, host).completed;
    await manager.dispatch(rid, host, { type: 'enterNight' }).completed;
    await manager.dispatch(rid, host, { type: 'enterDay' }).completed;
    await manager.dispatch(rid, host, { type: 'storytellerKill', target: 3 }).completed;
    const read = async (viewer = actor) => ({ ...snapshot('washerwoman'), setup: { script: { roles } }, game: mapGameSnapshot(await manager.getGameSnapshot(rid, viewer)) }) as SnapshotDto;
    const plan = find(await read())!;
    expect(plan.task).toMatchObject({ candidates: [1, 2, 3, 4, 5] });
    expect(find(await read('p3' as AccountId))).toBeUndefined();
    const command = actionCommand(plan, { kind: 'teamGuess', guesses: [{ target: 3, team: 'minion' }, { target: 4, team: 'demon' }] }, 'aph-once');
    const bound = createSeatActionBindings(manager).bind(actor, rid, gameId, 1);
    const visiblePlanExists = (game: NonNullable<SnapshotDto['game']>) => planPlayerActions({ ...snapshot(), game }, false, 1000).some(next => next.key === plan.key);
    const operation = bound.execute('aph-once', command, visiblePlanExists);
    await operation.accepted;
    await expect.poll(async () => (await manager.getGameSnapshot(rid, actor)).pendingDeclarationReview).toBeDefined();
    expect(find(await read())).toBeUndefined();
    expect((await reviewDeclarationInRoomForTest(manager, rid, host)).claim).toEqual({ type: 'teamGuess', guesses: [
      { target: { seat: 3, alive: false }, team: 'minion' }, { target: { seat: 4, alive: true }, team: 'demon' },
    ] });
    await clock.publish(manager,rid,host); await operation.completed;
    expect(bound.execute('aph-once', command, () => false)).toBe(operation);
    expect(await bound.lookup('aph-once')).toMatchObject({ operationId: 'aph-once', accepted: true });
    expect(find(await read())).toBeUndefined();
    expect((await read()).game!.self!.role).toBe('washerwoman');
    const stale = bound.execute('aph-stale', command, visiblePlanExists);
    await expect(stale.accepted).rejects.toThrow();
    const history = await manager.getSeatHistory(rid, actor, gameId, 1);
    expect(history.events.filter(event => event.kind === 'journal' && event.entry.event.type === 'public.claim' && event.entry.event.claim.type === 'teamGuess')).toHaveLength(1);
  } finally { manager.dispose(); }
});
