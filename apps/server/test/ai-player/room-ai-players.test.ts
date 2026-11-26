import { expect, it, vi } from 'vitest';
import type { Application, BoundSeatActions, SeatActionCommand, SeatChatReceipt } from '@ticktale/communication';
import { createInitialPlayerState, type LlmPlayer, type PlayerLogEntry } from '@ticktale/llm/player';
import type { GameDto, SnapshotDto } from '@ticktale/protocol';
import { createRoomAiPlayers, type RoomActionSeat } from '../../src/application/ai-player/runtime/room-ai-players.js';
import { createRoomAiBudget } from '../../src/application/ai-player/runtime/room-ai-budget.js';
import { createSeatTurns } from '../../src/application/ai-player/runtime/room-ai-turns.js';

const flush = () => new Promise<void>(resolve => setImmediate(resolve));
function fixture(decide: LlmPlayer['decide'], speech?: { bindSeatChat: Application['bindSeatChat']; speak: LlmPlayer['speak'] }) {
  let clock = 0;
  const game = { id: 'g', lifecycle: 'running', dayNumber: 1, phase: 'day', dayStage: 'vote', self: { seat: 1, role: 'butler' },
    players: [{ seat: 1, alive: false, deadVoteAvailable: true }, { seat: 2, alive: true }], decisions: [], nominations: [], journalHead: 0,
    voting: { id: 'v', order: [2, 1], cursor: 0, deadline: 1000, ballots: [], nominator: 2, nominee: 1 } } as unknown as GameDto;
  const snapshot = () => ({ game, setup: { times: { vote: 5 } }, room: { status: 'playing', members: speech ? [{ ai: true, seat: 1, accountId: 'a' }] : [], storyteller: { kind: 'ai' } } }) as unknown as SnapshotDto;
  const turns = createSeatTurns({ gameId: 'g', playerId: 'a', now: () => clock, scope: { seats: [1, 2], roleIds: ['butler'] },
    initialState: createInitialPlayerState([2], { cardId: 'pink-elf' }) });
  const log: PlayerLogEntry[] = [];
  const commands: SeatActionCommand[] = [];
  const bound: BoundSeatActions = { execute(operationId, command, valid) {
    expect(valid(game)).toBe(true);
    commands.push(command);
    return { accepted: Promise.resolve({ gameId: 'g', playerId: 'a', operationId, accepted: true }), completed: Promise.resolve() };
  }, lookup: async () => 'unknown' };
  const seat: RoomActionSeat = { seat: 1, actor: { id: 'a', displayName: 'A' }, decide, turns, snapshot,
    poll: async () => {}, refresh: async () => {}, revision: () => String(log.length),
    publicCursor: () => log.findLast(row => row.kind !== 'chat' || row.to === undefined)?.id, diedToday: () => false, speak: speech?.speak ?? (async (_, __, call) => ({ ...call, update: {}, answer: { silent: true } })),
    facts: () => ({ revision: String(log.length), self: { seat: 1, name: 'A', role: 'butler', alignment: 'good', alive: false, day: 1, phase: 'day', table: [] },
      information: [], actions: [], log }) };
  const application: Pick<Application, 'bindSeatActions' | 'bindSeatChat' | 'subscribeChatEvents'> = {
    bindSeatActions: () => bound, bindSeatChat: speech?.bindSeatChat ?? (() => { throw Error('unexpected speech'); }), subscribeChatEvents: () => () => {} };
  const controller = createRoomAiPlayers({ seats: new Map([['a', seat]]), application, gameId: 'g', roomId: 'r', now: () => clock, budget: createRoomAiBudget() });
  return { controller, game, seat, commands, log, bound, at: (n: number) => { clock = n; }, async tick() { await controller.tick(); await flush(); } };
}

it.each(['我退水', '普通消息'])('preserves an accepted dead vote after one public event review fails (%s)', async body => {
  const decide = vi.fn<LlmPlayer['decide']>().mockImplementationOnce(async (_, __, call) => ({ ...call,
    update: { strategy: { note: 'voted' } }, answer: { kind: 'vote', raised: true, useDeadVote: true } })).mockRejectedValue(Error('failed'));
  const f = fixture(decide);
  await f.tick();
  for (let i = 0; i < 3; i++) {
    f.log.push({ id: String(i), kind: 'chat', from: 2, text: body, day: 1, phase: 'day' });
    await f.tick();
  }
  expect(decide).toHaveBeenCalledTimes(2);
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

it('completes a mandatory Klutz choice with a listed living target when generation fails', async () => {
  const f = fixture(async () => { throw Error('offline'); });
  Object.assign(f.game, { dayStage: 'chat', voting: null });
  Object.assign(f.game.self!, { role: 'klutz', dayAbilities: [{ role: 'klutz', epoch: 'announced-death', remaining: 1, publiclyDead: true }] });
  await f.tick();
  expect(f.commands).toEqual([{ type: 'publicClaim', intentId: expect.any(String), claim: { type: 'custom', tag: 'klutz', text: '2' } }]);
  expect(f.seat.turns.read().revision).toBe(0);
  await f.controller.dispose();
});


it('expires an unresponsive forced choice on the host clock and uses current formal candidate order', async () => {
  const f = fixture(() => new Promise(() => {}));
  Object.assign(f.game, { voting: null, phase: 'night', dayStage: undefined, decisions: [{ kind: 'choose', id: 'night',
    ownerSeat: 1, canAnswer: true, type: 'choosePlayer', prompt: '原文', candidates: [1, 2], min: 1, max: 1 }] });
  await f.tick(); f.at(30_001); await f.tick();
  expect(f.commands).toEqual([{ type: 'decision.answer', decisionId: 'night', answer: [1] }]);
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
  expect(f.seat.turns.read().revision).toBe(1);
  await f.controller.dispose();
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
function optionalSeat(decide: LlmPlayer['decide']) {
  const f = fixture(decide);
  Object.assign(f.game, { dayStage: 'chat', voting: null, phaseDeadline: 1000, nominations: [{ nominator: 1, nominee: 2 }] });
  Object.assign(f.game.self!, { role: 'slayer', remaining: 1 });
  f.game.players[0]!.alive = true;
  return f;
}
function event(f: ReturnType<typeof fixture>) {
  f.log.push({ kind: 'chat', id: String(f.log.length), from: 2, text: '消息', phase: 'day', day: 1 });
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
  const decide = vi.fn<LlmPlayer['decide']>().mockImplementationOnce(raised).mockImplementation(pendingModel);
  const f = fixture(decide);
  await f.tick(); event(f); await f.tick();
  f.game.voting!.writePaused = true; await f.tick();
  delete f.game.voting!.writePaused; event(f); await f.tick();
  expect(decide).toHaveBeenCalledTimes(2);
  expect(f.commands).toEqual([{ type: 'vote.set', voteId: 'v', raised: true, useDeadVote: true }]);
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
