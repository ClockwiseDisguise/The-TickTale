import { expect, it, vi } from 'vitest';
import { createOfficialRegistry } from '@ticktale/characters';
import { LlmPlayerCapacityError, type ChatFetch } from '@ticktale/llm';
import type { Application, BoundSeatActions, ChatEvent, SeatActionCommand, SeatChatReceipt } from '@ticktale/communication';
import { createInitialPlayerState, type LlmPlayer } from '@ticktale/llm/player';
import type { GameDto, SnapshotDto } from '@ticktale/protocol';
import { createRoomAiPlayers, type RoomActionSeat } from '../../src/application/ai-player/runtime/room-ai-players.js';
import type { AiTurnAuditEvent } from '../../src/application/ai-player/runtime/turn-audit.js';
import { createRoomAiBudget } from '../../src/application/ai-player/runtime/room-ai-budget.js';
import { createSeatTurns } from '../../src/application/ai-player/runtime/room-ai-turns.js';
import { playerTiming } from '../../src/application/ai-player/runtime/player-timing.js';
import { loadRoomPlayerContent, playerPublicRoleCards } from '../../src/application/ai-player/runtime/player-content.js';
import { createRoomPlayerModel } from '../../src/application/ai-player/runtime/room-player-model.js';
import { createOwnerAiCredentials } from '../../src/application/ai-player/runtime/owner-ai-credentials.js';
import type { AccountServices } from '../../src/application/accounts/services.js';
import type { AccountId } from '@ticktale/core';

const flush = () => new Promise<void>(resolve => setImmediate(resolve));
function fixture(decide: LlmPlayer['decide'], speech?: { bindSeatChat: Application['bindSeatChat']; speak: LlmPlayer['speak'] }, actionDeadlineMs?: number) {
  let clock = 0;
  const game = { id: 'g', lifecycle: 'running', dayNumber: 1, phase: 'day', dayStage: 'vote', self: { seat: 1, role: 'butler' },
    players: [{ seat: 1, alive: false, deadVoteAvailable: true }, { seat: 2, alive: true }, { seat: 3, alive: false }], decisions: [], nominations: [], journalHead: 0,
    voting: { id: 'v', order: [2, 1, 3], cursor: 0, deadline: 1000, ballots: [], nominator: 2, nominee: 3 } } as unknown as GameDto;
  const members = [{ ai: false, seat: 2, accountId: 'b' }, { ai: false, seat: 3, accountId: 'c' }];
  if (speech) members.push({ ai: true, seat: 1, accountId: 'a' });
  const snapshot = () => ({ game, setup: { times: { vote: 5 } }, room: { status: 'playing', members, storyteller: { kind: 'ai' } } }) as unknown as SnapshotDto;
  const turns = createSeatTurns({ gameId: 'g', playerId: 'a', now: () => clock, scope: { seats: [1, 2], roleIds: ['butler'] },
    initialState: createInitialPlayerState([2], { cardId: 'pink-elf' }) });
  const publicChat: { id: string; day: number; phase: 'day'; from: number; text: string }[] = [];
  const commands: SeatActionCommand[] = [];
  const bound: BoundSeatActions = { execute(operationId, command, valid) {
    expect(valid(game)).toBe(true);
    commands.push(command);
    return { accepted: Promise.resolve({ gameId: 'g', playerId: 'a', operationId, accepted: true }), completed: Promise.resolve() };
  }, lookup: async () => 'unknown' };
  const seat: RoomActionSeat = { seat: 1, actor: { id: 'a', displayName: 'A' }, decide, turns, snapshot,
    poll: async () => {}, refresh: async () => {}, revision: () => String(publicChat.length),
    publicCursor: () => publicChat.at(-1)?.id, diedToday: () => false, speak: speech?.speak ?? (async (_, __, call) => ({ ...call, update: {}, answer: { silent: true } })),
    facts: () => ({ revision: String(publicChat.length), day: 1, phase: 'day',
      self: { seat: 1, name: 'A', role: 'butler', alignment: 'good', alive: false, deadVoteAvailable: false },
      board: [1, 2, 3].map(s => ({ seat: s, name: String(s), ...(s === 1 ? { isSelf: true as const } : {}), alive: s !== 1, deadVoteUsed: false, nominatedToday: false, wasNominatedToday: false })),
      publicLedger: { days: [] }, publicChat, privateChat: [], information: [], actions: [] }) };
  const listeners = new Set<(event: ChatEvent) => void>();
  const application: Pick<Application, 'bindSeatActions' | 'bindSeatChat' | 'subscribeChatEvents'> = {
    bindSeatActions: () => bound, bindSeatChat: speech?.bindSeatChat ?? (() => { throw Error('unexpected speech'); }),
    subscribeChatEvents(listener) { listeners.add(listener); return () => { listeners.delete(listener); }; } };
  const audit: AiTurnAuditEvent[] = [];
  const controller = createRoomAiPlayers({ onDecisionTrace: event => audit.push(event), seats: new Map([['a', seat]]), application, gameId: 'g', roomId: 'r', now: () => clock, random: () => 0, budget: createRoomAiBudget(),
    ...(actionDeadlineMs === undefined ? {} : { timing: { ...playerTiming, actionTurnDeadlineMs: actionDeadlineMs } }) });
  return { controller, game, seat, commands, audit, log: publicChat, bound, chat(event: ChatEvent) { for (const listener of listeners) listener(event); },
    at: (n: number) => { clock = n; }, async tick() { await controller.tick(); await flush(); } };
}

it.each([
  { effort: true, timeout: undefined, explicit: undefined, hard: undefined, expected: 65_000 },
  { effort: true, timeout: 75_000, explicit: undefined, hard: undefined, expected: 80_000 },
  { effort: true, timeout: undefined, explicit: undefined, hard: 45_000, expected: 45_000 },
  { effort: true, timeout: undefined, explicit: 22_000, hard: undefined, expected: 22_000 },
  { effort: false, timeout: undefined, explicit: undefined, hard: undefined, expected: 30_000 },
])('aligns room choice expiry with the effective credential and hard limits ($expected)', async ({ effort, timeout, explicit, hard, expected }) => {
  const content = await loadRoomPlayerContent(createOfficialRegistry().all().map(role => role.id));
  const fetch = vi.fn<ChatFetch>(() => new Promise(() => {}));
  let clock = 0;
  const provider = createRoomPlayerModel({ now: () => clock, fetch, thinkingTimeoutMs: timeout,
    scriptRoleIds: ['butler'], scriptRoles: playerPublicRoleCards(['butler']),
    loadCredentials: async () => [{ baseUrl: 'https://model.invalid/chat', model: 'fixture', apiKey: 'test',
      reasoningEffort: effort ? 'low' : undefined, capabilities: { thinking: false, reasoningEfforts: ['low'] } }],
  }, content);
  const decide = vi.fn(provider.decide);
  const f = fixture(decide, undefined, explicit);
  Object.assign(f.game, { voting: null, phase: 'night', dayStage: undefined, decisions: [{ kind: 'choose', id: 'night',
    ownerSeat: 1, canAnswer: true, type: 'choosePlayer', prompt: '选人', candidates: [1, 2], min: 1, max: 1, deadline: hard }] });
  const facts = f.seat.facts();
  f.seat.facts = () => ({ ...facts, self: { ...facts.self, table: [1, 2].map(seat => ({ seat, alive: true, name: String(seat) })) } });
  try {
    await f.tick();
    expect(fetch).toHaveBeenCalledOnce();
    expect(decide.mock.calls[0]![2].deadlineAt).toBe(expected);
    clock = expected - 1; f.at(clock); await f.tick();
    expect(f.commands).toEqual([]);
    clock++; f.at(clock); await f.tick();
    expect(decide.mock.calls[0]![2].signal?.aborted).toBe(true);
  } finally { await f.controller.dispose(); }
});

it('keeps the first thinking action deadline across optional context refreshes', async () => {
  const deadlines: (number | undefined)[] = [];
  const f = optionalSeat(async (_, __, call) => {
    call.requestThinkingWindow?.(65_000);
    deadlines.push(call.deadlineAt);
    return new Promise(() => {});
  });
  f.game.phaseDeadline = 200_000;
  try {
    await f.tick();
    f.at(40_000); event(f); await f.tick(); await f.tick();
    expect(deadlines).toEqual([65_000, 65_000]);
    f.at(65_000); await f.tick();
    expect(f.seat.turns.canStartOptional()).toBe(true);
  } finally { await f.controller.dispose(); }
});

it('真实 AI 玩家在首次和格式修复时分别通过试用预占和派发', async () => {
  const content = await loadRoomPlayerContent(createOfficialRegistry().all().map(role => role.id));
  const ownerId = 'owner' as AccountId;
  const dispatch = vi.fn(async (_id: string) => true);
  const settle = vi.fn(async (_id: string) => {});
  const services = {
    aiSettings: { credentials: async () => [] },
    aiTrial: {
      resolveTrialCredentialForAccount: async () => ({
        source: 'trial', credentials: [{ baseUrl: 'https://fixture.invalid', apiKey: 'test', model: 'fixture' }],
        reservation: { accountId: ownerId, periodKey: '2026-12-26', configVersion: 1,
          presetId: 'p', presetRevision: 1, aiSeatCount: 1, hasPersonalCredentials: false },
      }),
      reserve: async () => true, dispatch, settle,
    },
  } as unknown as AccountServices;
  let sends = 0;
  const owner = createOwnerAiCredentials({ services, ownerId, fetch: async () => {
    expect(dispatch).toHaveBeenCalledTimes(++sends);
    const content = sends === 1 ? 'bad' : JSON.stringify({ update: {}, answer: { kind: 'choosePlayers', seats: [1] } });
    return Response.json({ choices: [{ message: { content } }] });
  } });
  const player = createRoomPlayerModel({
    now: () => 0, scriptRoleIds: ['butler'], scriptRoles: playerPublicRoleCards(['butler']),
    loadCredentials: owner.loadCredentials, fetch: owner.fetch, onRequest: owner.wrapOnRequest(),
    reserveAttempt: owner.wrapReserveAttempt(() => () => {}),
  }, content);
  const f = fixture((...args) => owner.run(() => player.decide(...args)));
  Object.assign(f.game, { voting: null, phase: 'night', decisions: [{ kind: 'choose', id: 'night', ownerSeat: 1,
    canAnswer: true, type: 'choosePlayer', prompt: '选人', candidates: [1, 2], min: 1, max: 1 }] });
  const facts = f.seat.facts();
  f.seat.facts = () => ({ ...facts, self: { ...facts.self, table: [1, 2].map(seat => ({ seat, alive: true, name: String(seat) })) } });
  try {
    await f.tick();
    expect(sends).toBe(2);
    expect(new Set(dispatch.mock.calls.map(([id]) => id)).size).toBe(2);
    expect(settle.mock.calls.map(([id]) => id)).toEqual(dispatch.mock.calls.map(([id]) => id));
    expect(f.commands).toEqual([{ type: 'decision.answer', decisionId: 'night', answer: [1] }]);
  } finally { await f.controller.dispose(); }
});

it('accepts a real room model choice arriving after the original 30-second timer', async () => {
  const content = await loadRoomPlayerContent(createOfficialRegistry().all().map(role => role.id));
  vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout', 'Date'] });
  vi.setSystemTime(0);
  const provider = createRoomPlayerModel({ scriptRoleIds: ['butler'], scriptRoles: playerPublicRoleCards(['butler']),
    loadCredentials: async () => [{ baseUrl: 'https://fixture.invalid', apiKey: 'test', model: 'fixture', thinking: 'enabled',
      capabilities: { thinking: true, reasoningEfforts: [] } }],
    fetch: async () => {
      await new Promise(resolve => setTimeout(resolve, 50_000));
      return Response.json({ choices: [{ message: { content: JSON.stringify({ update: { strategy: { note: '已考虑' } },
        answer: { kind: 'choosePlayers', seats: [1] } }) } }] });
    } }, content);
  const f = fixture(provider.decide);
  Object.assign(f.game, { voting: null, phase: 'night', decisions: [{ kind: 'choose', id: 'night', ownerSeat: 1,
    canAnswer: true, type: 'choosePlayer', prompt: '选人', candidates: [1, 2], min: 1, max: 1 }] });
  const facts = f.seat.facts();
  f.seat.facts = () => ({ ...facts, self: { ...facts.self, table: [1, 2].map(seat => ({ seat, alive: true, name: String(seat) })) } });
  try {
    await f.tick();
    f.at(50_000); await vi.advanceTimersByTimeAsync(50_000); await f.tick();
    expect(f.commands).toEqual([{ type: 'decision.answer', decisionId: 'night', answer: [1] }]);
    expect(f.seat.turns.read().state.strategy.note).toBe('已考虑');
  } finally { await f.controller.dispose(); vi.useRealTimers(); }
});

it('uses delivered teammate hints when a failed mandatory Imp choice falls back', async () => {
  const f = fixture(async () => { throw Error('offline'); });
  Object.assign(f.game, { phase: 'night', voting: null, dayStage: undefined, decisions: [{ kind: 'choose', id: 'imp-choice',
    ownerSeat: 1, canAnswer: true, type: 'choosePlayer', prompt: '选择', candidates: [1, 2, 3], min: 1, max: 1 }] });
  const read = f.seat.facts();
  f.seat.facts = () => ({ ...read, phase: 'night',
    self: { ...read.self, role: 'imp', alignment: 'evil', alive: true },
    board: [1, 2, 3].map(seat => ({ seat, name: String(seat), ...(seat === 1 ? { isSelf: true as const } : {}), alive: true, deadVoteUsed: false, nominatedToday: false, wasNominatedToday: false })),
    information: [{ id: 'recognition', day: 0, phase: 'night', text: '正式认识', recognition: { demon: 1, minions: [2] } }] });
  await f.tick();
  expect(f.commands).toEqual([{ type: 'decision.answer', decisionId: 'imp-choice', answer: [3] }]);
  expect(f.seat.turns.read().revision).toBe(0);
  await f.controller.dispose();
});

it.each(['我退水', '普通消息'])('preserves an accepted dead vote without a public event review (%s)', async body => {
  const decide = vi.fn<LlmPlayer['decide']>().mockImplementationOnce(async (_, __, call) => ({ ...call,
    update: { strategy: { note: 'voted' } }, answer: { kind: 'vote', raised: true, useDeadVote: true } })).mockRejectedValue(Error('failed'));
  const f = fixture(decide);
  await f.tick();
  for (let i = 0; i < 3; i++) {
    f.log.push({ id: String(i), from: 2, text: body, day: 1, phase: 'day' });
    await f.tick();
  }
  expect(decide).toHaveBeenCalledTimes(1);
  expect(f.commands).toEqual([{ type: 'vote.set', voteId: 'v', raised: true, useDeadVote: true }]);
  expect(f.seat.turns.read().revision).toBe(1);
  await f.controller.dispose();
});

it('polls on idle ticks without reading full facts to revisit an unchanged ballot', async () => {
  const f = fixture(async (_, __, call) => ({ ...call, update: {}, answer: { kind: 'vote', raised: false, useDeadVote: false } }));
  const reads = vi.spyOn(f.seat, 'facts');
  const forced = vi.spyOn(f.seat, 'refresh');
  await f.tick();
  reads.mockClear();
  forced.mockClear();
  for (let i = 0; i < 4; i++) await f.tick();
  expect(reads).not.toHaveBeenCalled();
  expect(forced).not.toHaveBeenCalled();
  await f.controller.dispose();
});

it('holds a paused ballot and defaults a failed initial vote without a state patch', async () => {
  const f = fixture(async () => { throw Error('failed'); });
  f.game.voting!.writePaused = true;
  await f.tick();
  expect(f.commands).toEqual([]);
  delete f.game.voting!.writePaused;
  await f.tick();
  expect(f.commands).toEqual([{ type: 'vote.set', voteId: 'v', raised: false, useDeadVote: false }]);
  expect(f.seat.turns.read().revision).toBe(0);
  await f.controller.dispose();
});

it.each([false, true])('refreshes the Moonchild death window after provider failure (closed=%s)', async closed => {
  const decide = vi.fn<LlmPlayer['decide']>();
  const f = fixture(decide);
  Object.assign(f.game, { dayStage: 'chat', voting: null, dawn: { day: 1, deaths: [1] } });
  Object.assign(f.game.self!, { role: 'moonchild' });
  decide.mockImplementation(async () => {
    f.game.players[1]!.alive = false;
    f.game.players[2]!.alive = true;
    if (closed) f.game.phase = 'night';
    throw Error('offline');
  });
  await f.tick();
  expect(decide).toHaveBeenCalledOnce();
  expect(f.commands).toEqual(closed ? [] : [{ type: 'publicClaim', claim: { type: 'moonchild', target: 3, intentId: expect.any(String) } }]);
  expect(f.seat.turns.read().revision).toBe(0);
  await f.controller.dispose();
});

it.each(['open', 'phaseChanged', 'deadlinePassed'])('checks the current Moonchild window at model expiry (%s)', async status => {
  const f = fixture(() => new Promise(() => {}));
  Object.assign(f.game, { dayStage: 'chat', voting: null, phaseDeadline: status === 'deadlinePassed' ? 1000 : 60_000, dawn: { day: 1, deaths: [1] } });
  Object.assign(f.game.self!, { role: 'moonchild' });
  await f.tick();
  if (status === 'phaseChanged') f.game.phase = 'night';
  f.at(30_001);
  await f.tick();
  expect(f.commands).toEqual(status === 'open' ? [{ type: 'publicClaim', claim: { type: 'moonchild', target: 2, intentId: expect.any(String) } }] : []);
  await f.controller.dispose();
});

it('distinguishes a local ballot from a model vote and emits no transport measurements for shortcuts', async () => {
  const decide = vi.fn<LlmPlayer['decide']>();
  const f = fixture(decide);
  f.game.voting!.nominee = 1;
  await f.tick();
  expect(f.audit).toMatchObject([{ route: 'shortcut', taskKind: 'vote', seat: 1, orderIndex: 1, raised: false,
    modelOutcome: 'skip', acceptedOutcome: 'accepted', publishedOutcome: 'published', inputChars: 0, attempts: 0 }]);
  expect(decide).not.toHaveBeenCalled();
  await f.controller.dispose();
});

it('separates model timeout from the accepted fallback and does not expose private model text', async () => {
  const f = fixture(async (_, __, call) => {
    call.onPrompt?.({ inputChars: 2000, fastPath: false });
    call.onPrompt?.({ inputChars: 2450, fastPath: true });
    throw Object.assign(Error('私密原文'), { reason: 'timeout' });
  });
  Object.assign(f.game, { dayStage: 'chat', voting: null });
  Object.assign(f.game.self!, { role: 'klutz', dayAbilities: [{ role: 'klutz', epoch: 'announced-death', remaining: 1, publiclyDead: true }] });
  await f.tick();
  expect(f.audit).toMatchObject([
    { route: 'model', inputChars: 2450, attempts: 2, fastPath: true, modelOutcome: 'timeout', acceptedOutcome: 'rejected',
      publishedOutcome: 'dropped', cancelReason: 'deadline_exceeded' },
    { route: 'fallback', inputChars: 0, attempts: 0, modelOutcome: 'skip', acceptedOutcome: 'accepted', publishedOutcome: 'published' },
  ]);
  expect(JSON.stringify(f.audit)).not.toContain('私密原文');
  await f.controller.dispose();
});

it('records a pre-dispatch capacity rejection separately from actual network input and fallback', async () => {
  const f = fixture(async () => { throw new LlmPlayerCapacityError(7006, 7000, 0, 0); });
  try {
    Object.assign(f.game, { dayStage: 'chat', voting: null });
    Object.assign(f.game.self!, { role: 'klutz', dayAbilities: [{ role: 'klutz', epoch: 'announced-death', remaining: 1, publiclyDead: true }] });
    await f.tick();
    expect(f.audit).toMatchObject([
      { route: 'model', attempts: 0, inputChars: 0, modelOutcome: 'error', modelFailure: 'capacity',
        capacityRejection: { inputChars: 7006, capacityChars: 7000 }, publishedOutcome: 'dropped' },
      { route: 'fallback', publishedOutcome: 'published' },
    ]);
  } finally { await f.controller.dispose(); }
});

it('completes a mandatory Klutz choice with a listed living target when generation fails', async () => {
  const f = fixture(async () => { throw Error('offline'); });
  Object.assign(f.game, { dayStage: 'chat', voting: null });
  Object.assign(f.game.self!, { role: 'klutz', dayAbilities: [{ role: 'klutz', epoch: 'announced-death', remaining: 1, publiclyDead: true }] });
  await f.tick();
  expect(f.commands).toEqual([{ type: 'publicClaim', intentId: expect.any(String), claim: { type: 'custom', tag: 'klutz', text: '2' } }]);
  expect(f.seat.turns.read().revision).toBe(0);
  await f.controller.dispose();
});


it('expires an unresponsive forced choice on the host clock and prefers a non-self legal candidate', async () => {
  const f = fixture(() => new Promise(() => {}));
  Object.assign(f.game, { voting: null, phase: 'night', dayStage: undefined, decisions: [{ kind: 'choose', id: 'night',
    ownerSeat: 1, canAnswer: true, type: 'choosePlayer', prompt: '原文', candidates: [1, 2], min: 1, max: 1 }] });
  await f.tick(); f.at(30_001); await f.tick();
  expect(f.commands).toEqual([{ type: 'decision.answer', decisionId: 'night', answer: [2] }]);
  expect(f.seat.turns.read().revision).toBe(0);
  await f.controller.dispose();
});

it('recovers a live speech receipt before the next same-seat mandatory choice', async () => {
  let receipt: SeatChatReceipt | undefined, visible = false, writes = 0;
  const lookup = vi.fn(async () => visible ? receipt : undefined);
  const decide = vi.fn<LlmPlayer['decide']>().mockImplementation(async (_, __, call) => ({
    ...call, update: {}, answer: { kind: 'choosePlayers', seats: [2] },
  }));
  const f = fixture(decide, {
    speak: async (_, __, call) => ({ ...call, update: { strategy: { note: '发言已提交' } }, answer: { say: ['原文'] } }),
    bindSeatChat: (actor, _, operation) => ({
      async send(_, guard) {
        expect(guard(f.game)).toBe(true);
        writes++;
        receipt = { accepted: true, gameId: operation.gameId, playerId: actor.id, operationId: operation.operationId,
          channel: 'public', entryId: 'entry', seq: 1 };
        throw Error('lost acknowledgement');
      },
      lookup,
    }),
  });
  Object.assign(f.game, { dayStage: 'chat', voting: null });
  await f.tick(); f.at(8000); await f.tick();
  expect(writes).toBe(1);
  expect(lookup).toHaveBeenCalled();
  expect(f.seat.turns.read().revision).toBe(0);
  Object.assign(f.game, { phase: 'night', dayStage: undefined, decisions: [{ kind: 'choose', id: 'next-night',
    ownerSeat: 1, canAnswer: true, type: 'choosePlayer', prompt: '正式选择', candidates: [2], min: 1, max: 1 }] });
  const reads = lookup.mock.calls.length;
  let finishRead!: (value: undefined) => void;
  lookup.mockImplementationOnce(() => new Promise(resolve => { finishRead = resolve; }));
  await f.tick();
  await f.tick();
  expect(lookup).toHaveBeenCalledTimes(reads + 1);
  expect(decide).not.toHaveBeenCalled();
  finishRead(undefined);
  await flush();
  visible = true;
  await f.tick();
  expect(decide).toHaveBeenCalledTimes(1);
  expect(decide.mock.calls[0]![0].strategy.note).toBe('发言已提交');
  expect(f.commands).toEqual([{ type: 'decision.answer', decisionId: 'next-night', answer: [2] }]);
  expect(f.seat.turns.read().revision).toBe(2);
  expect(writes).toBe(1);
  await f.controller.dispose();
});

it('never defaults or releases ownership while action acceptance is unknown, including shutdown', async () => {
  const f = fixture(async (_, __, call) => ({ ...call, update: { strategy: { note: 'accepted' } }, answer: { kind: 'vote', raised: true, useDeadVote: true } }));
  let id = '', known = false;
  f.bound.execute = (operationId, command) => {
    id = operationId;
    f.commands.push(command);
    return { accepted: Promise.reject(Error('reply lost')), completed: Promise.resolve() };
  };
  f.bound.lookup = async () => known ? { operationId: id, gameId: 'g', playerId: 'a', accepted: true } : 'unknown';
  await f.tick();
  let drained = false;
  const drain = f.controller.dispose().then(() => { drained = true; });
  await flush();
  expect(drained).toBe(false);
  expect(f.seat.turns.read().revision).toBe(0);
  known = true;
  await vi.waitFor(() => expect(drained).toBe(true), { timeout: 1000 });
  await drain;
  expect(f.seat.turns.read().revision).toBe(1);
  expect(f.commands).toHaveLength(1);
});

it('resumes an interrupted initial vote with a fresh deadline and checks Butler eligibility', async () => {
  const decide = vi.fn<LlmPlayer['decide']>().mockImplementationOnce(() => new Promise(() => {}))
    .mockImplementation(async (_, task, call) => {
      expect(task).toMatchObject({ kind: 'vote', canRaise: false });
      return { ...call, update: {}, answer: { kind: 'vote', raised: false, useDeadVote: false } };
    });
  const f = fixture(decide);
  await f.tick();
  f.game.voting!.writePaused = true; f.at(7000); await f.tick();
  expect(f.commands).toEqual([]);
  delete f.game.voting!.writePaused; f.game.voting!.deadline = 9000;
  f.game.butlerVote = { master: 2, unlocked: false };
  await f.tick();
  expect(f.commands).toEqual([{ type: 'vote.set', voteId: 'v', raised: false, useDeadVote: false }]);
  expect(decide).toHaveBeenCalledTimes(1);
  expect(f.seat.turns.read().revision).toBe(0);
  await f.controller.dispose();
});

it('uses a resumed ballot clock within the original model window', async () => {
  const decide = vi.fn<LlmPlayer['decide']>().mockImplementationOnce(() => new Promise(() => {})).mockImplementation(raised);
  const f = fixture(decide);
  try {
    await f.tick();
    f.game.voting!.writePaused = true; f.at(5_000); await f.tick();
    delete f.game.voting!.writePaused; f.game.voting!.deadline = 45_000;
    f.at(10_000); await f.tick();
    expect(decide.mock.calls.map(([, , call]) => call.deadlineAt)).toEqual([6_000, 30_000]);
    expect(f.commands).toEqual([{ type: 'vote.set', voteId: 'v', raised: true, useDeadVote: true }]);
  } finally { await f.controller.dispose(); }
});

it('drives only a granted open and viewing finish with no model update', async () => {
  const decide = vi.fn<LlmPlayer['decide']>();
  const f = fixture(decide);
  Object.assign(f.game, { voting: null, phase: 'night', dayStage: undefined, grimoire: { actorSeat: 2, id: 'grant', state: 'ready' } });
  await f.tick();
  expect(f.commands).toEqual([]);
  f.game.grimoire!.actorSeat = 1;
  await f.tick();
  f.game.grimoire!.state = 'viewing'; f.game.grimoire!.players = [];
  await f.tick(); await f.tick();
  expect(f.commands).toEqual([{ type: 'grimoire.open', grantId: 'grant' }, { type: 'grimoire.finish', grantId: 'grant' }]);
  expect(decide).not.toHaveBeenCalled();
  expect(f.seat.turns.read().revision).toBe(0);
  await f.controller.dispose();
});

it('recovers a forced default after a transient seat refresh failure without another model call', async () => {
  const decide = vi.fn<LlmPlayer['decide']>().mockRejectedValue(Error('offline'));
  const f = fixture(decide);
  let reads = 0;
  f.seat.refresh = async () => { if (++reads === 3) throw Error('transient'); };
  await f.tick();
  await f.tick();
  expect(f.commands).toEqual([{ type: 'vote.set', voteId: 'v', raised: false, useDeadVote: false }]);
  expect(decide).toHaveBeenCalledTimes(1);
  expect(f.seat.turns.read().revision).toBe(0);
  await f.controller.dispose();
});

const raised: LlmPlayer['decide'] = async (_, __, call) => ({ ...call, update: {},
  answer: { kind: 'vote', raised: true, useDeadVote: true } });
const pendingModel: LlmPlayer['decide'] = () => new Promise(() => {});
const skip: LlmPlayer['decide'] = async (_, __, call) => ({ ...call, update: {}, answer: { kind: 'skip' } });

it('commits an unqualified ballot locally, then asks once when the Butler unlocks', async () => {
  const decide = vi.fn(raised);
  const f = fixture(decide);
  f.game.butlerVote = { master: 2, unlocked: false };
  await f.tick();
  expect(decide).not.toHaveBeenCalled();
  expect(f.commands).toEqual([{ type: 'vote.set', voteId: 'v', raised: false, useDeadVote: false }]);
  expect(f.seat.turns.read().revision).toBe(0);
  f.chat(voteChat('c', 1)); await f.tick();
  expect(f.commands).toHaveLength(1);
  f.game.butlerVote.unlocked = true;
  await f.tick();
  f.game.butlerVote.unlocked = false;
  await f.tick();
  expect(decide).toHaveBeenCalledTimes(1);
  expect(f.commands).toHaveLength(2);
  expect(f.commands[1]).toEqual({ type: 'vote.set', voteId: 'v', raised: true, useDeadVote: true });
  await f.controller.dispose();
});

function voteChat(sender: string, seq: number): ChatEvent {
  return { roomId: 'r', gameId: 'g', channel: 'public', recipients: ['a'], position: { day: 1, phase: 'day', publicJournalHead: 0 },
    entry: { sender: { accountId: sender, displayName: sender }, body: '发言', seq } as ChatEvent['entry'] };
}

it.each([[29_000, 59_000], [34_000, 64_000], [40_000, 65_000]])(
  'opens one fresh review window for a defaulted ballot after a defense at %i', async (at, expectedDeadline) => {
    const decide = vi.fn<LlmPlayer['decide']>().mockRejectedValueOnce(Error('offline')).mockImplementation(raised);
    const f = fixture(decide);
    f.game.voting!.deadline = 60_000;
    try {
      await f.tick();
      f.at(at); f.chat(voteChat('c', 1)); await f.tick();
      f.chat(voteChat('c', 2)); await f.tick();
      expect(f.commands).toEqual([
        { type: 'vote.set', voteId: 'v', raised: false, useDeadVote: false },
        { type: 'vote.set', voteId: 'v', raised: true, useDeadVote: true },
      ]);
      expect(decide.mock.calls.map(([, , call]) => call.deadlineAt)).toEqual([30_000, expectedDeadline]);
    } finally { await f.controller.dispose(); }
  });

it('reviews an accepted ballot once after a new public defense from its nominee', async () => {
  const decide = vi.fn<LlmPlayer['decide']>().mockImplementationOnce(raised).mockRejectedValue(Error('failed review'));
  const f = fixture(decide);
  f.chat(voteChat('c', 1)); await f.tick();
  f.chat(voteChat('b', 2));
  f.chat({ ...voteChat('c', 3), channel: 'direct' });
  f.chat({ ...voteChat('c', 4), recipients: [] });
  f.chat({ ...voteChat('c', 5), position: { phase: 'day', day: 0, publicJournalHead: 0 } });
  await f.tick();
  expect(decide).toHaveBeenCalledTimes(1);
  f.chat(voteChat('c', 6)); await f.tick();
  expect(decide).toHaveBeenCalledTimes(2);
  f.game.butlerVote = { master: 2, unlocked: false };
  f.chat(voteChat('c', 7)); await f.tick();
  expect(decide).toHaveBeenCalledTimes(2);
  expect(f.commands).toEqual([{ type: 'vote.set', voteId: 'v', raised: true, useDeadVote: true }]);
  await f.controller.dispose();
});

it('includes a defense already delivered to seat facts before initial generation', async () => {
  let release!: () => void;
  const f = fixture(vi.fn(raised));
  const decide = vi.mocked(f.seat.decide);
  f.seat.refresh = () => new Promise<void>(resolve => {
    release = resolve;
    f.seat.refresh = async () => {};
  });
  await f.tick();
  expect(decide).not.toHaveBeenCalled();
  // Production delivers authorized history to each seat before the room chat notification.
  f.log.push({ id: 'defense', from: 3, day: 1, phase: 'day', text: '辩护' });
  f.chat(voteChat('c', 1));
  release(); await flush(); await f.tick();
  expect(decide.mock.calls[0]![0].publicChat).toEqual(f.log);
  expect(decide).toHaveBeenCalledTimes(1);
  await f.controller.dispose();
});

it('reviews a public defense delivered during a voting pause only after voting resumes', async () => {
  const decide = vi.fn(raised);
  const f = fixture(decide);
  await f.tick();
  f.game.voting!.writePaused = true;
  f.chat(voteChat('c', 1));
  await f.tick();
  expect(decide).toHaveBeenCalledTimes(1);
  expect(f.commands).toHaveLength(1);
  delete f.game.voting!.writePaused;
  await f.tick(); await f.tick();
  expect(decide).toHaveBeenCalledTimes(2);
  expect(f.commands).toHaveLength(2);
  await f.controller.dispose();
});

it.each(['defense', 'qualification'] as const)('does not start a %s review at the voter’s own cursor', async change => {
  const decide = vi.fn(raised);
  const f = fixture(decide);
  await f.tick();
  f.game.voting!.cursor = 1;
  if (change === 'defense') f.chat(voteChat('c', 1));
  else f.game.butlerVote = { master: 2, unlocked: false };
  await f.tick();
  expect(decide).toHaveBeenCalledTimes(1);
  expect(f.commands).toHaveLength(1);
  await f.controller.dispose();
});

it('permits the first model decision as the Butler unlocks at its own cursor', async () => {
  const decide = vi.fn(raised);
  const f = fixture(decide);
  f.game.butlerVote = { master: 2, unlocked: false };
  await f.tick();
  f.game.voting!.cursor = 1;
  f.game.butlerVote.unlocked = true;
  await f.tick();
  expect(decide).toHaveBeenCalledTimes(1);
  expect(f.commands.map(command => command.type === 'vote.set' && command.raised)).toEqual([false, true]);
  await f.controller.dispose();
});

it('checks the cursor again before dispatching a review delayed by a refresh', async () => {
  const decide = vi.fn(raised);
  const f = fixture(decide);
  await f.tick();
  let release!: () => void;
  f.seat.refresh = () => new Promise<void>(resolve => { release = resolve; f.seat.refresh = async () => {}; });
  f.chat(voteChat('c', 1)); await f.tick();
  expect(decide).toHaveBeenCalledTimes(1);
  f.game.voting!.cursor = 1;
  release(); await flush();
  expect(decide).toHaveBeenCalledTimes(1);
  expect(f.commands).toHaveLength(1);
  await f.controller.dispose();
});

it('allows a review already generating before the cursor arrives to publish on its turn', async () => {
  let release!: () => void;
  const hold = new Promise<void>(resolve => { release = resolve; });
  const decide = vi.fn<LlmPlayer['decide']>().mockImplementationOnce(raised).mockImplementationOnce(async (...args) => {
    await hold;
    return raised(...args);
  });
  const f = fixture(decide);
  await f.tick();
  f.chat(voteChat('c', 1)); await f.tick();
  expect(decide).toHaveBeenCalledTimes(2);
  f.game.voting!.cursor = 1;
  await f.tick();
  release(); await flush();
  expect(f.commands).toHaveLength(2);
  await f.controller.dispose();
});

it('keeps the review spent when live authorization pauses a local review before the cached snapshot changes', async () => {
  const decide = vi.fn(raised);
  const f = fixture(decide);
  await f.tick();
  const execute = f.bound.execute;
  f.bound.execute = (_, __, guard) => {
    expect(guard({ ...f.game, voting: { ...f.game.voting!, writePaused: true } })).toBe(false);
    f.bound.execute = execute;
    return { accepted: Promise.reject(Error('paused')), completed: Promise.resolve() };
  };
  f.bound.lookup = async () => 'rejected';
  f.game.butlerVote = { master: 2, unlocked: false };
  await f.tick(); await f.tick();
  expect(decide).toHaveBeenCalledTimes(1);
  expect(f.commands).toEqual([{ type: 'vote.set', voteId: 'v', raised: true, useDeadVote: true }]);
  await f.controller.dispose();
});

it('asks for a newly qualified vote when the forced fallback refresh changes eligibility', async () => {
  const decide = vi.fn<LlmPlayer['decide']>().mockRejectedValueOnce(Error('offline')).mockImplementation(raised);
  const f = fixture(decide);
  f.game.players[0]!.alive = true;
  let refreshes = 0;
  f.seat.refresh = async () => { if (++refreshes === 2) f.game.players[0]!.alive = false; };
  await f.tick(); await f.tick();
  expect(decide).toHaveBeenCalledTimes(2);
  expect(f.commands).toEqual([{ type: 'vote.set', voteId: 'v', raised: true, useDeadVote: true }]);
  await f.controller.dispose();
});

it.each(['cursor', 'eligibility', 'identity', 'stage', 'deadline'] as const)('rejects an in-flight model ballot after its %s changes', async change => {
  let release!: () => void;
  const hold = new Promise<void>(resolve => { release = resolve; });
  const decide = vi.fn<LlmPlayer['decide']>(async (...args) => { await hold; return raised(...args); });
  const f = fixture(decide);
  await f.tick();
  if (change === 'cursor') f.game.voting!.cursor = 2;
  if (change === 'eligibility') f.game.butlerVote = { master: 2, unlocked: false };
  if (change === 'identity') f.game.self!.seat = 2;
  if (change === 'stage') f.game.dayStage = 'nominations';
  if (change === 'deadline') f.at(6000);
  await f.tick();
  expect(decide.mock.calls[0]![2].signal!.aborted).toBe(true);
  release(); await flush();
  expect(f.commands).toEqual([]);
  await f.controller.dispose();
});

it('reconciles an unknown local nominator vote without resending or asking the model', async () => {
  const decide = vi.fn(raised);
  const f = fixture(decide);
  f.game.voting!.nominator = 1;
  let known = false, id = '';
  f.bound.execute = (operationId, command) => {
    id = operationId;
    f.commands.push(command);
    return { completed: Promise.resolve(), accepted: Promise.reject(Error('reply lost')) };
  };
  f.bound.lookup = async () => known ? { operationId: id, gameId: 'g', playerId: 'a', accepted: true } : 'unknown';
  await f.tick(); await f.tick();
  known = true;
  await f.tick(); await f.tick();
  expect(f.commands).toEqual([{ type: 'vote.set', voteId: 'v', raised: true, useDeadVote: true }]);
  expect(decide).not.toHaveBeenCalled();
  expect(f.seat.turns.read().revision).toBe(0);
  await f.controller.dispose();
});

it.each(['nominate', 'vote'] as const)('publishes a still-legal %s after public chat and a newer authoritative journal', async kind => {
  let release!: () => void;
  const blocked = new Promise<void>(resolve => { release = resolve; });
  const decide = vi.fn<LlmPlayer['decide']>(async (ctx, task, call) => {
    await blocked;
    return kind === 'vote' ? raised(ctx, task, call) : { ...call, update: {}, answer: { kind: 'nominate', targetSeat: 2 } };
  });
  const f = fixture(decide);
  if (kind === 'nominate') {
    Object.assign(f.game, { dayStage: 'nominations', voting: null, phaseDeadline: 60000 });
    f.game.players[0]!.alive = true;
  }
  f.bound.execute = (operationId, command, valid) => {
    if (!valid({ ...f.game, journalHead: f.game.journalHead + 1 })) {
      return { completed: Promise.resolve(), accepted: Promise.reject(Error('guard rejected')) };
    }
    f.commands.push(command);
    return { completed: Promise.resolve(), accepted: Promise.resolve({ gameId: 'g', playerId: 'a', operationId, accepted: true }) };
  };
  f.bound.lookup = async () => 'rejected';
  await f.tick();
  event(f); await f.tick();
  expect(decide.mock.calls[0]![2].signal!.aborted).toBe(false);
  release(); await flush();
  expect(f.commands).toEqual([kind === 'vote'
    ? { type: 'vote.set', voteId: 'v', raised: true, useDeadVote: true } : { type: 'nominate', nominee: 2 }]);
  await f.controller.dispose();
});

function nominationTable(decide: LlmPlayer['decide'], options: { maxAsks?: number; nominationSeconds?: number; pushes?: (number | null)[]; random?: () => number;
  speech?: LlmPlayer['speak']; onComplete?: (kind: string) => void; actionDeadlineMs?: number } = {}) {
  const { maxAsks = 3, pushes = [], random = () => 0 } = options;
  let clock = 0;
  const numbers = [1, 2, 3, 4, 5];
  const members = options.speech ? [{ ai: true, accountId: '1', displayName: '1', seat: 1 }] : [];
  const game = { id: 'g', lifecycle: 'running', dayNumber: 1, phase: 'day', dayStage: 'nominations', phaseDeadline: 90000,
    players: numbers.map(seat => ({ seat, alive: true })), decisions: [], nominations: [], journalHead: 0 } as unknown as GameDto;
  const roles = new Map([[3, 'undertaker']]);
  const seats = new Map<string, RoomActionSeat>();
  for (const n of numbers) {
    const actor = { id: String(n), displayName: String(n) };
    const state = createInitialPlayerState(numbers.filter(i => i !== n), { cardId: 'pink-elf' });
    const target = pushes[n - 1];
    const turns = createSeatTurns({ gameId: 'g', playerId: actor.id, now: () => clock, day: () => game.dayNumber, scope: { seats: numbers, roleIds: [] },
      initialState: { ...state, strategy: { ...state.strategy, push: target ? { target, day: 1 } : null } } });
    seats.set(actor.id, { actor, seat: n, turns, decide, speak: options.speech ?? (async (_, __, call) => ({ ...call, update: {}, answer: { silent: true } })),
      snapshot: () => ({ game: { ...game, self: { seat: n, role: roles.get(n) ?? 'chef' } },
        setup: { times: { nomination: options.nominationSeconds }, script: { roles: ['vortox'] } },
        room: { status: 'playing', members, storyteller: { kind: 'ai' } } }) as unknown as SnapshotDto,
      poll: async () => {}, refresh: async () => {}, revision: () => '0', publicCursor: () => undefined, diedToday: () => false,
      facts: () => ({ revision: '0', day: game.dayNumber, phase: 'day',
        dayCourt: { day: game.dayNumber, stage: 'nominations', voteThreshold: 3, aliveCount: 5,
          onBlock: null, highestVotesToBeat: null, votesNeededToLead: 3, executedToday: null, rounds: [] },
        self: { seat: n, name: actor.id, role: roles.get(n) ?? 'chef', alignment: 'good', alive: true, deadVoteAvailable: true },
        board: [], publicLedger: { days: [] }, publicChat: [], privateChat: [], information: [], actions: [] }) });
  }
  const controller = createRoomAiPlayers({ gameId: 'g', roomId: 'r', seats, budget: createRoomAiBudget(), now: () => clock,
    random, onComplete: event => options.onComplete?.(event.kind), timing: { ...playerTiming, nominationMaxAsksPerRound: maxAsks,
      actionTurnDeadlineMs: options.actionDeadlineMs ?? playerTiming.actionTurnDeadlineMs }, application: {
      bindSeatActions: () => ({ execute() { throw Error('unexpected action'); }, lookup: async () => 'rejected' }),
      subscribeChatEvents: () => () => {}, bindSeatChat: (actor, _, operation) => ({
        send: async () => ({ gameId: 'g', playerId: actor.id, operationId: operation.operationId, accepted: true, channel: 'public', entryId: 'speech', seq: 1 }),
        lookup: async () => undefined,
      }) } });
  return { game, seats, controller, at: (value: number) => { clock = value; }, async tick() { await controller.tick(); await flush(); } };
}

it.each([[0, false], [14_000, true]] as const)('separates the Vortox warning from the fallback reserve at %i ms', async (at, warn) => {
  const decide = vi.fn(skip);
  const f = nominationTable(decide, { nominationSeconds: 20 });
  try {
    f.game.phaseDeadline = 20_000;
    f.at(at);
    await f.tick();
    const task = decide.mock.calls[0]![1];
    expect(task).toMatchObject({ kind: 'nominate', nominationFallback: true });
    expect(task.kind === 'nominate' && !!task.riskAlerts?.some(text => text.includes('涡流'))).toBe(warn);
  } finally { await f.controller.dispose(); }
});

it('prioritizes legal push, perceived undertaker and random ties, with an additional cold-room ask only once', async () => {
  const decide = vi.fn(skip);
  const f = nominationTable(decide, { pushes: [null, 4], random: () => 0.999 });
  for (let i = 0; i < 7; i++) await f.tick();
  const asked = () => decide.mock.calls.map(([ctx]) => ctx.self.seat);
  expect(asked()).toEqual([2, 3, 5]);
  f.at(64999); await f.tick();
  expect(asked()).toHaveLength(3);
  f.at(65000);
  for (let i = 0; i < 4; i++) await f.tick();
  expect(asked()).toHaveLength(4);
  expect(decide.mock.calls.at(-1)![1]).toMatchObject({ kind: 'nominate', nominationFallback: true });
  await f.controller.dispose();
});

it('rotates immediately after an 18s first nomination timeout and only spends quota on answers', async () => {
  const decide = vi.fn<LlmPlayer['decide']>().mockImplementationOnce(() => new Promise(() => {})).mockImplementation(skip);
  const f = nominationTable(decide, { maxAsks: 1, actionDeadlineMs: 18_000 });
  try {
    await f.tick();
    f.at(18_000); await f.tick();
    expect(decide.mock.calls[0]![2].signal?.aborted).toBe(true);
    expect(decide.mock.calls.map(([ctx]) => ctx.self.seat)).toEqual([3, 1]);
    f.at(64_999); await f.tick();
    expect(decide).toHaveBeenCalledTimes(2);
    f.at(65_000); await f.tick(); await f.tick();
    expect(decide.mock.calls.map(([ctx]) => ctx.self.seat)).toEqual([3, 1, 2]);
    expect(decide.mock.calls.at(-1)![1]).toMatchObject({ nominationFallback: true });
  } finally { await f.controller.dispose(); }
});

it('reserves time for two successful answers inside an empty day’s fallback window', async () => {
  const decide = vi.fn<LlmPlayer['decide']>().mockRejectedValueOnce(Error('offline')).mockImplementation(skip);
  const f = nominationTable(decide, { maxAsks: 1 });
  try {
    f.at(65_000);
    await f.tick(); await f.tick(); await f.tick();
    expect(decide.mock.calls.map(([ctx]) => ctx.self.seat)).toEqual([3, 1, 2]);
    expect(decide.mock.calls[0]![2].deadlineAt).toBe(77_500);
    expect(decide.mock.calls[2]![2].deadlineAt).toBe(90_000);
  } finally { await f.controller.dispose(); }
});

it('does not revisit a Phase B skip for a failed ballot, but reopens when the block changes', async () => {
  const decide = vi.fn(skip);
  const f = nominationTable(decide);
  try {
    f.game.pendingExecution = 2;
    f.game.nominations.push({ nominator: 4, nominee: 2, votes: 3, result: 'passed' });
    for (let i = 0; i < 4; i++) await f.tick();
    expect(decide.mock.calls.map(([ctx]) => ctx.self.seat)).toEqual([2]);
    f.game.nominations.push({ nominator: 1, nominee: 5, votes: 1, result: 'rejected' });
    await f.tick();
    expect(decide).toHaveBeenCalledOnce();
    f.game.pendingExecution = 3;
    f.game.nominations.push({ nominator: 5, nominee: 3, votes: 4, result: 'passed' });
    await f.tick(); await f.tick();
    expect(decide.mock.calls.map(([ctx]) => ctx.self.seat)).toEqual([2, 3]);
  } finally { await f.controller.dispose(); }
});

it('carries accepted skips across nomination rounds and reopens only on a changed legal push', async () => {
  const decide = vi.fn(skip);
  const f = nominationTable(decide, { pushes: [null, 4] });
  await f.tick(); await f.tick(); await f.tick();
  expect(decide.mock.calls.map(([ctx]) => ctx.self.seat)).toEqual([2, 3, 1]);
  f.game.nominations.push({ nominator: 4, nominee: 5, votes: 1, result: 'rejected' });
  await f.tick(); await f.tick();
  expect(decide.mock.calls.map(([ctx]) => ctx.self.seat)).toEqual([2, 3, 1, 5]);
  const turns = f.seats.get('2')!.turns;
  const setPush = (target: number) => turns.run({ requestId: 'chat-' + target, requestTask: 'public-chat', priority: 'optional',
    task: { kind: 'speech', channel: 'public', trigger: 'proactive' }, refresh: async () => {}, valid: () => true,
    generate: async (_, call) => ({ ...call, update: { strategy: { push: { target } } }, answer: { silent: true } }),
    write: async () => 'rejected', lookup: async () => 'unknown' });
  await setPush(5); await f.tick();
  expect(decide).toHaveBeenCalledTimes(4);
  await setPush(1); await f.tick(); await f.tick();
  expect(decide.mock.calls.map(([ctx]) => ctx.self.seat)).toEqual([2, 3, 1, 5, 2]);
  await f.controller.dispose();
});

it.each([
  { name: 'a structured public mention', mention: true, tomorrow: false, expected: 5 },
  { name: 'ordinary public text', mention: false, tomorrow: false, expected: 3 },
  { name: 'a prior day mention', mention: true, tomorrow: true, expected: 3 },
])('prioritizes today’s accepted structured mentions with $name', async ({ mention, tomorrow, expected }) => {
  const decide = vi.fn(skip);
  const completed = vi.fn();
  const f = nominationTable(decide, { random: () => 0.999, onComplete: completed,
    speech: async (_, __, call) => ({ ...call, update: {}, answer: { say: ['请5号解释你的投票'], ...(mention && { mentions: [5] }) } }) });
  f.game.dayStage = 'chat';
  await f.tick(); f.at(8000); await f.tick();
  expect(completed).toHaveBeenCalledWith('speech-ready');
  f.game.dayStage = 'nominations';
  if (tomorrow) f.game.dayNumber++;
  await f.tick();
  expect(decide.mock.calls.map(([ctx]) => ctx.self.seat)).toEqual([expected]);
  await f.controller.dispose();
});

it('holds the physical nomination slot until a cancelled provider call actually settles', async () => {
  let release!: () => void;
  const hold = new Promise<void>(resolve => { release = resolve; });
  const decide = vi.fn<LlmPlayer['decide']>().mockImplementationOnce(async (...args) => { await hold; return skip(...args); }).mockImplementation(skip);
  const f = nominationTable(decide);
  await f.tick();
  expect(decide).toHaveBeenCalledTimes(1);
  f.game.pendingNomination = { nominator: 4, nominee: 5 } as GameDto['pendingNomination'];
  await f.tick();
  expect(decide.mock.calls[0]![2].signal!.aborted).toBe(true);
  f.game.pendingNomination = undefined;
  f.game.nominations.push({ nominator: 4, nominee: 5, votes: 0, result: 'rejected' });
  f.at(45_000);
  await f.tick(); await f.tick();
  expect(decide).toHaveBeenCalledTimes(1);
  release(); await flush(); await f.tick();
  expect(decide).toHaveBeenCalledTimes(2);
  await f.controller.dispose();
});

it('keeps nominating with idle seats while a higher-priority seat owns an unknown receipt', async () => {
  const decide = vi.fn(skip);
  const f = nominationTable(decide, { pushes: [null, 4] });
  const busy = f.seats.get('2')!.turns;
  let known = false;
  const receipt = { gameId: 'g', playerId: '2', operationId: 'older', accepted: true } as const;
  const observed = await busy.runEffect({ requestId: 'older', priority: 'mandatory', refresh: async () => {}, valid: () => true,
    write: async () => 'unknown', lookup: async () => known ? receipt : 'unknown' });
  expect(observed).toBe('unknown');
  await f.tick(); await f.tick();
  expect(decide.mock.calls.map(([ctx]) => ctx.self.seat)).toEqual([3, 1]);
  known = true;
  await busy.reconcile('older');
  await f.tick();
  expect(decide.mock.calls.map(([ctx]) => ctx.self.seat)).toEqual([3, 1, 2]);
  await f.controller.dispose();
});

it.each(['ordinary', 'fallback'] as const)('keeps an unasked %s nomination available after a transient dispatch refresh failure', async kind => {
  const decide = vi.fn(skip);
  const f = nominationTable(decide, { maxAsks: 1 });
  const seat = f.seats.get('3')!;
  if (kind === 'fallback') {
    await f.tick();
    expect(decide).toHaveBeenCalledTimes(1);
    f.at(65000);
  }
  seat.refresh = async () => { seat.refresh = async () => {}; throw Error('temporary'); };
  // Only the undertaker has a legal offer, including a second offer from its earlier skip.
  f.game.players.forEach(player => { player.alive = player.seat === 3; });
  const before = decide.mock.calls.length;
  await f.tick();
  expect(decide).toHaveBeenCalledTimes(before);
  await f.tick();
  expect(decide).toHaveBeenCalledTimes(before + 1);
  await f.tick();
  expect(decide).toHaveBeenCalledTimes(before + 1);
  await f.controller.dispose();
});

function optionalSeat(decide: LlmPlayer['decide']) {
  const f = fixture(decide);
  Object.assign(f.game, { dayStage: 'chat', voting: null, phaseDeadline: 1000, nominations: [{ nominator: 1, nominee: 2 }] });
  Object.assign(f.game.self!, { role: 'slayer', remaining: 1 });
  f.game.players[0]!.alive = true;
  return f;
}
function event(f: ReturnType<typeof fixture>) {
  f.log.push({ id: String(f.log.length), from: 2, text: '消息', phase: 'day', day: 1 });
}

it.each(['accepted', 'rejected'] as const)('finishes retirement on late %s admission without a reconciliation caller', async outcome => {
  const f = fixture(raised);
  let finish!: () => void, rejected = false;
  f.bound.execute = (operationId, command) => {
    f.commands.push(command);
    return { completed: Promise.resolve(), accepted: new Promise((resolve, reject) => {
      finish = () => {
        if (outcome === 'accepted') resolve({ gameId: 'g', operationId, playerId: 'a', accepted: true });
        else { rejected = true; reject(Error('rejected')); }
      };
    }) };
  };
  f.bound.lookup = async () => rejected ? 'rejected' : 'unknown';
  await f.tick(); await f.tick();
  let drained = false;
  const drain = f.controller.dispose().then(() => { drained = true; });
  await flush(); expect(drained).toBe(false);
  finish();
  await flush(); expect(drained).toBe(true);
  await drain;
  expect(f.seat.turns.read().revision).toBe(outcome === 'accepted' ? 1 : 0);
  expect(f.commands).toHaveLength(1);
});

it('keeps the spent review after the vote pauses during its generation', async () => {
  const decide = vi.fn(pendingModel);
  const f = fixture(decide);
  f.game.butlerVote = { master: 2, unlocked: false };
  await f.tick();
  f.game.butlerVote.unlocked = true; await f.tick();
  f.game.voting!.writePaused = true; await f.tick();
  delete f.game.voting!.writePaused; event(f); await f.tick();
  expect(decide).toHaveBeenCalledTimes(1);
  expect(f.commands).toEqual([{ type: 'vote.set', voteId: 'v', raised: false, useDeadVote: false }]);
  await f.controller.dispose();
});

it('resumes the original vote when async authorization sees a pause before the next tick', async () => {
  const decide = vi.fn(raised);
  const f = fixture(decide);
  const normal = f.bound.execute;
  f.bound.execute = (_id, _command, valid) => {
    f.game.voting!.writePaused = true;
    expect(valid(f.game)).toBe(false);
    f.bound.execute = normal;
    return { accepted: Promise.reject(Error('closed')), completed: Promise.resolve() };
  };
  f.bound.lookup = async () => 'rejected';
  await f.tick();
  delete f.game.voting!.writePaused; f.game.voting!.deadline = 2000;
  await f.tick();
  expect(decide).toHaveBeenCalledTimes(2);
  expect(f.commands).toEqual([{ type: 'vote.set', voteId: 'v', raised: true, useDeadVote: true }]);
  await f.controller.dispose();
});

it.each(['facts', 'phase'] as const)('regenerates a cancelled optional draft once on changed %s', async change => {
  const decide = vi.fn(pendingModel);
  const f = optionalSeat(decide);
  await f.tick();
  if (change === 'phase') {
    await f.seat.turns.runEffect({ priority: 'mandatory', requestId: 'preempt', refresh: async () => {}, valid: () => true,
      write: async () => ({ gameId: 'g', playerId: 'a', operationId: 'preempt', accepted: true }), lookup: async () => 'unknown' });
    await f.tick();
    expect(decide).toHaveBeenCalledTimes(1);
    f.game.dayStage = 'nominations';
  } else event(f);
  f.game.phaseDeadline = 5000;
  await f.tick(); await f.tick();
  expect(decide).toHaveBeenCalledTimes(2);
  const calls = decide.mock.calls.map(([, , call]) => call);
  expect(calls[1]!.requestId).not.toBe(calls[0]!.requestId);
  expect(calls.map(call => call.deadlineAt)).toEqual([1000, 1000]);
  event(f); await f.tick(); await f.tick(); event(f); await f.tick();
  expect(decide).toHaveBeenCalledTimes(2);
  expect(f.commands).toEqual([]);
  await f.controller.dispose();
});

it.each(['skip', 'failure', 'contract', 'expired'] as const)('keeps an optional opportunity terminal after %s', async kind => {
  const decide = vi.fn<LlmPlayer['decide']>(kind === 'expired' ? pendingModel : kind === 'skip' ? skip :
    kind === 'failure' ? async () => { throw Error('failed'); } : raised);
  const f = optionalSeat(decide);
  await f.tick();
  if (kind === 'expired') f.at(1001);
  f.game.phaseDeadline = 8000; event(f); f.game.dayStage = 'nominations';
  await f.tick(); await f.tick();
  expect(decide).toHaveBeenCalledTimes(1);
  expect(f.commands).toEqual([]);
  await f.controller.dispose();
});
