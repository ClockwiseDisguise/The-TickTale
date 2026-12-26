import { expect, it, vi } from 'vitest';
import { createInitialPlayerState, type PlayerCallOptions } from '@ticktale/llm/player';
import { createSeatTurns, type SeatTurn, type TurnReceipt } from '../../src/application/ai-player/runtime/room-ai-turns.js';

function defer<T>() {
  let resolve!: (value: T) => void;
  const promise = new Promise<T>(done => { resolve = done; });
  return { promise, resolve };
}
const scope = { seats: [1, 2], roleIds: ['imp'] };
const initialState = createInitialPlayerState([2], { cardId: 'pink-elf' });
const seat = (playerId = 'me') => createSeatTurns({ gameId: 'g', playerId, scope, initialState });
const receipt = (id: string): TurnReceipt => ({ gameId: 'g', playerId: 'me', operationId: id, accepted: true,
  channel: 'public', entryId: 'message', seq: 1 });
const draft = (call: PlayerCallOptions) => ({ gameId: call.gameId, playerId: call.playerId, requestId: call.requestId,
  update: { strategy: { note: call.requestId } }, answer: { silent: true as const } });
function speech(id: string): SeatTurn {
  return { requestId: id, requestTask: 'public-chat', priority: 'optional', task: { kind: 'speech', trigger: 'opening', channel: 'public' },
    chat: { channel: 'public' }, refresh: async () => {}, valid: () => true, generate: async (_, call) => draft(call),
    write: async () => receipt(id), lookup: async () => 'unknown' };
}
function vote(id: string): SeatTurn {
  return { ...speech(id), chat: undefined, priority: 'mandatory', requestTask: 'vote',
    task: { kind: 'vote', nominator: 1, nominee: 2, isDead: false, canRaise: true, deadVoteAvailable: true },
    generate: async (_, call) => ({ ...draft(call), answer: { kind: 'vote', raised: false, useDeadVote: false } }),
    write: async () => ({ gameId: 'g', playerId: 'me', operationId: id, accepted: true }) };
}
it('binds strategy intentions to the originating day even when the model omits or invents one', async () => {
  let day = 2;
  const turns = createSeatTurns({ gameId: 'g', playerId: 'me', scope, initialState, day: () => day });
  expect(await turns.run({ ...speech('intent'), generate: async (_, call) => {
    day++;
    return { ...draft(call), update: { strategy: {
      push: { target: 2 }, whisperIntent: { target: 2, day: 100, topic: '核实信息' },
    } } };
  } })).toBe('accepted');
  expect(turns.read().state.strategy).toMatchObject({ push: { day: 2 }, whisperIntent: { day: 2 } });
  await turns.run(speech('followup'));
  expect(turns.read().state.strategy.push?.day).toBe(2);
});
it('preempts uncooperative generation and serializes vote then whisper', async () => {
  const turns = seat(), started = defer<void>(), late = defer<void>();
  const old = turns.run({ ...speech('old'), generate: async (_, call) => { started.resolve(); await late.promise; return draft(call); } });
  await started.promise;
  const whisper = turns.run({ ...speech('whisper'), task: { kind: 'speech', channel: 'direct', to: 2, trigger: 'reply' },
    requestTask: 'ai-private-chat', chat: { channel: 'direct', peerAccountId: 'other' },
    generate: async (state, call) => { expect(state.state.strategy.note).toBe('ballot'); expect(call.requestTask).toBe('ai-private-chat'); return draft(call); } });
  expect(await turns.run(vote('ballot'))).toBe('accepted');
  expect(await old).toBe('discarded');
  late.resolve();
  expect(await whisper).toBe('accepted');
  expect(turns.read().revision).toBe(2);
});
it('keeps committing ownership and accepts a matching callback once', async () => {
  const turns = seat(), entered = defer<void>(), write = defer<TurnReceipt>();
  const update = { strategy: { note: 'original' } };
  const first = turns.run({ ...speech('line'), generate: async (_, call) => ({ ...draft(call), update, answer: { say: ['hello'] } }),
    write: async () => { entered.resolve(); return write.promise; } });
  await entered.promise;
  update.strategy.note = 'mutated';
  const second = turns.run(vote('ballot'));
  expect(await seat('another').run(speech('parallel'))).toBe('accepted');
  expect(turns.read().revision).toBe(0);
  expect(turns.observe({ ...receipt('line'), channel: 'direct', peerAccountId: 'other' })).toBe(false);
  expect(turns.observe(receipt('line'))).toBe(true);
  expect(await first).toBe('accepted');
  expect(turns.read().state.strategy.note).toBe('original');
  write.resolve(receipt('line'));
  expect(await second).toBe('accepted');
  expect(turns.read().revision).toBe(2);
});
it('reconciles unknown outcomes before advancing the queue', async () => {
  const turns = seat();
  const lookup = vi.fn<SeatTurn['lookup']>().mockResolvedValueOnce('unknown').mockResolvedValue(receipt('say'));
  const job = { ...speech('say'), generate: async (_: unknown, call: PlayerCallOptions) => ({ ...draft(call), answer: { say: ['x'] } }),
    write: vi.fn(async () => { throw Error('unknown delivery'); }), lookup };
  expect(await turns.run(job)).toBe('unknown');
  const next = turns.run(vote('vote'));
  expect(turns.read().revision).toBe(0);
  expect(await turns.reconcile('say')).toBe('accepted');
  expect(await next).toBe('accepted');
  expect(job.write).toHaveBeenCalledTimes(1);
});
it.each(['accepted', 'rejected', 'unknown'] as const)('reconciles %s evidence while the write is pending', async evidence => {
  const turns = seat(), started = defer<void>(), ack = defer<TurnReceipt>();
  const lookup = vi.fn<SeatTurn['lookup']>().mockResolvedValue(evidence === 'accepted' ? receipt('line') : evidence);
  const write = vi.fn(async () => { started.resolve(); return ack.promise; });
  const first = turns.run({ ...speech('line'), generate: async (_, call) => ({ ...draft(call), answer: { say: ['line'] } }), write, lookup });
  await started.promise;
  const next = turns.run(vote('vote'));
  const recovered = turns.reconcile('line');
  expect(lookup).toHaveBeenCalledTimes(1);
  const outcome = evidence === 'rejected' ? 'discarded' : evidence;
  expect(await recovered).toBe(outcome);
  expect(await first).toBe(outcome);
  if (evidence === 'unknown') {
    expect(turns.read().revision).toBe(0);
    ack.resolve(receipt('line'));
  }
  expect(await next).toBe('accepted');
  ack.resolve(receipt('line'));
  await new Promise<void>(resolve => setImmediate(resolve));
  expect(turns.read().revision).toBe(evidence === 'rejected' ? 1 : 2);
  expect(turns.read().state.strategy.note).toBe('vote');
  expect(write).toHaveBeenCalledTimes(1);
});

it('allows fresh evidence to supersede a pending reconciliation lookup', async () => {
  const turns = seat(), started = defer<void>(), originalLookup = defer<'unknown'>();
  const lookup = vi.fn<SeatTurn['lookup']>()
    .mockImplementationOnce(() => { started.resolve(); return originalLookup.promise; })
    .mockResolvedValueOnce(receipt('line'));
  const first = turns.run({ ...speech('line'), generate: async (_, call) => ({ ...draft(call), answer: { say: ['line'] } }),
    write: async () => 'unknown', lookup });
  await started.promise;
  const recovered = turns.reconcile('line');
  expect(lookup).toHaveBeenCalledTimes(2);
  expect(await recovered).toBe('accepted');
  expect(await first).toBe('accepted');
  originalLookup.resolve('unknown');
  expect(await turns.reconcile('line')).toBe('accepted');
  expect(turns.read().revision).toBe(1);
});

it('adopts silent and skip locally, discards illegal, expired, unbound and canceled drafts', async () => {
  const turns = seat();
  const write = vi.fn<SeatTurn['write']>();
  expect(await turns.run({ ...speech('silent'), write })).toBe('accepted');
  expect(await turns.run({ ...speech('silent'), write })).toBe('accepted');
  expect(await turns.run({ ...speech('skip'), task: { kind: 'nominate', candidates: [1] }, requestTask: 'nomination',
    write, generate: async (_, call) => ({ ...draft(call), answer: { kind: 'skip' } }) })).toBe('accepted');
  for (const job of [
    { ...vote('invalid'), generate: async (_: unknown, call: PlayerCallOptions) => draft(call) },
    { ...speech('stale'), generate: async (_: unknown, call: PlayerCallOptions) => ({ ...draft(call), gameId: 'old' }) },
    { ...speech('expired'), deadlineAt: 1 }, { ...speech('canceled'), signal: AbortSignal.abort() },
    { ...vote('denied'), write: async () => 'rejected' as const },
  ]) expect(await turns.run(job)).toBe('discarded');
  expect(write).not.toHaveBeenCalled();
  expect(turns.read().revision).toBe(2);
});
it('disposes outstanding requests and isolates replacement seats', async () => {
  const turns = seat(), entered = defer<void>(), late = defer<void>();
  const old = turns.run({ ...speech('old'), generate: async (_, call) => { entered.resolve(); await late.promise; return draft(call); } });
  await entered.promise;
  turns.dispose();
  expect(await old).toBe('discarded');
  late.resolve();
  expect(seat().read().revision).toBe(0);
});

it('preempts a prepared optional message before write, including a delay ignoring abort', async () => {
  const turns = seat(), prepared = defer<void>(), later = defer<void>();
  const write = vi.fn<SeatTurn['write']>();
  const first = turns.run({ ...speech('line'), write,
    generate: async (_, call) => ({ ...draft(call), answer: { say: ['line'] } }),
    prepare: async () => { prepared.resolve(); await later.promise; } });
  await prepared.promise;
  expect(await turns.run(vote('urgent'))).toBe('accepted');
  later.resolve();
  expect(await first).toBe('discarded');
  expect(write).not.toHaveBeenCalled();
});

it('rechecks refreshed eligibility before publication and trusts accepted publication afterward', async () => {
  const turns = seat(), write = vi.fn<SeatTurn['write']>();
  let valid = true;
  const refresh = vi.fn(async () => {}).mockResolvedValueOnce(undefined).mockImplementationOnce(async () => { valid = false; });
  expect(await turns.run({ ...vote('stale'), valid: () => valid, refresh, write })).toBe('discarded');
  expect(write).not.toHaveBeenCalled();
  valid = true;
  expect(await turns.run({ ...vote('accepted'), valid: () => valid, write: async (_, canPublish) => {
    expect(canPublish()).toBe(true);
    valid = false;
    return { gameId: 'g', playerId: 'me', operationId: 'accepted', accepted: true };
  } })).toBe('accepted');
  expect(turns.read().revision).toBe(1);
});

it('expires active requests without waiting for an uncooperative generator', async () => {
  vi.useFakeTimers();
  try {
    const turns = seat(), entered = defer<void>(), later = defer<void>();
    const first = turns.run({ ...speech('expires'), deadlineAt: Date.now() + 100, generate: async (_, call) => {
      entered.resolve(); await later.promise; return draft(call);
    } });
    await entered.promise;
    await vi.advanceTimersByTimeAsync(100);
    expect(await first).toBe('discarded');
    expect(await turns.run(speech('next'))).toBe('accepted');
    later.resolve();
    expect(turns.read().revision).toBe(1);
  } finally { vi.useRealTimers(); }
});

it('ignores reentrant old-game receipts emitted while disposing a committing job', async () => {
  const turns = seat(), entered = defer<void>(), later = defer<TurnReceipt>();
  let observed: boolean | undefined;
  const job = turns.run({ ...speech('old'), generate: async (_, call) => {
    call.signal?.addEventListener?.('abort', () => { observed = turns.observe(receipt('old')); });
    return { ...draft(call), answer: { say: ['old'] } };
  }, write: async () => { entered.resolve(); return later.promise; } });
  await entered.promise;
  turns.dispose();
  expect(await job).toBe('discarded');
  expect(observed).toBe(false);
  later.resolve(receipt('old'));
  expect(turns.observe(receipt('old'))).toBe(false);
});

it('serializes a host effect without a model update', async () => {
  const turns = seat();
  const write = vi.fn(async () => ({ accepted: true as const, operationId: 'default', gameId: 'g', playerId: 'me' }));
  const effect = { requestId: 'default', priority: 'mandatory' as const, refresh: async () => {}, valid: () => true,
    write, lookup: async () => 'unknown' as const };
  expect(await turns.runEffect(effect)).toBe('accepted');
  expect(await turns.runEffect(effect)).toBe('accepted');
  expect(write).toHaveBeenCalledTimes(1);
  expect(turns.read().revision).toBe(0);
});

it('preempts optional generation for a forced effect and reconciles its late receipt before another model turn', async () => {
  const turns = seat(), generating = defer<void>(), stopped = defer<void>();
  const optional = turns.run({ ...speech('opening'), generate: async (_, call) => {
    generating.resolve(); await stopped.promise; return draft(call);
  } });
  await generating.promise;
  let known = false;
  const receipt = { accepted: true as const, operationId: 'effect', gameId: 'g', playerId: 'me' };
  const write = vi.fn(async () => 'unknown' as const);
  const effect = turns.runEffect({ requestId: 'effect', priority: 'mandatory', refresh: async () => {},
    valid: () => true, write, lookup: async () => known ? receipt : 'unknown' });
  expect(await optional).toBe('discarded');
  expect(await turns.settlement('opening')).toBe('cancelled');
  expect(await effect).toBe('unknown');
  const final = turns.settlement('effect');
  let completed = false;
  void final.then(() => { completed = true; });
  await Promise.resolve();
  expect(completed).toBe(false);
  const next = turns.run(vote('vote'));
  expect(turns.observe({ ...receipt, gameId: 'previous' })).toBe(false);
  expect(turns.read().revision).toBe(0);
  known = true;
  expect(await turns.reconcile('effect')).toBe('accepted');
  expect(await final).toBe('accepted');
  expect(await turns.settlement('effect')).toBe('accepted');
  expect(await next).toBe('accepted');
  expect(turns.read().revision).toBe(1);
  expect(write).toHaveBeenCalledTimes(1);
  stopped.resolve();
});

it('reports only confirmed execution evidence and distinguishes silent, rejection and expiry', async () => {
  let clock = 100;
  const onSettlement = vi.fn();
  const turns = createSeatTurns({ gameId: 'g', playerId: 'me', scope, initialState, now: () => clock, onSettlement });
  await turns.run(speech('silent'));
  await turns.run({ ...vote('rejected'), write: async () => 'rejected' });
  await turns.run({ ...vote('expired'), deadlineAt: 105, generate: async (state, call) => {
    clock = 106;
    return vote('expired').generate(state, call);
  } });
  await turns.run({ ...vote('uncertain'), write: async () => 'unknown' });
  expect(onSettlement.mock.calls).toEqual([['silent', 'silent', { kind: 'silent' }],
    ['rejected', 'rejected', undefined], ['expired', 'expired', undefined]]);
  turns.observe({ gameId: 'g', playerId: 'me', operationId: 'uncertain', accepted: true });
  expect(onSettlement).toHaveBeenLastCalledWith('uncertain', 'accepted', {
    gameId: 'g', playerId: 'me', operationId: 'uncertain', accepted: true });
  turns.dispose();
});

it('reports expiry when generation throws after the host deadline before the host timer runs', async () => {
  let clock = 100;
  const onSettlement = vi.fn(), write = vi.fn();
  const turns = createSeatTurns({ gameId: 'g', playerId: 'me', scope, initialState, now: () => clock, onSettlement });
  const result = await turns.run({ ...vote('delayed'), deadlineAt: 105, write, generate: async () => {
    clock = 106;
    throw Error('generation deadline');
  } });
  expect(result).toBe('discarded');
  expect(write).not.toHaveBeenCalled();
  expect(onSettlement.mock.calls).toEqual([['delayed', 'expired', undefined]]);
  turns.dispose();
});
