import { describe, expect, it, vi } from 'vitest';
import { createLlmPlayer, type PlayerResult, type PlayerSpeechIntent, type PlayerSpeechOpportunity,
  type PlayerSpeechTiming, type LlmPlayer } from '@ticktale/llm';
import { createRoomSpeechQueue } from '../../src/application/ai-player/runtime/room-ai-speech-queue.js';
import { context, credentials, model } from '../../../../packages/llm/test/player-fixtures.js';

function fixture(timing: PlayerSpeechTiming = {}, random: () => number = () => 0) {
  let clock = 0;
  const states = new Map(['p2', 'p3', 'p4'].map(id => [id, { revision: '1', context: context(id) }]));
  const calls: { playerId: string; opportunity: PlayerSpeechOpportunity; deadlineAt?: number; aborted(): boolean;
    resolve(intent: PlayerSpeechIntent): void; reject(error: unknown): void }[] = [];
  const failures: unknown[] = [];
  const discarded: number[] = [];
  const speak: LlmPlayer['speak'] = (input, opportunity, options) => new Promise((resolve, reject) => {
    calls.push({ playerId: input.playerId, opportunity, deadlineAt: options?.deadlineAt, aborted: () => options?.signal?.aborted ?? false,
      resolve: intent => resolve({ gameId: input.gameId, playerId: input.playerId, requestId: opportunity.id, intent }), reject });
  });
  const scheduler = createRoomSpeechQueue({ gameId: 'game-one', player: { speak }, getState: id => states.get(id),
    now: () => clock, random, timing, onFailure: failure => failures.push(failure), onDiscard: () => discarded.push(clock) });
  const schedule = (playerId = 'p2', id = 'opening', trigger: 'opening' | 'proactive' | 'mentioned' | 'reply' | 'defense' = 'opening',
    opportunity: PlayerSpeechOpportunity = { id, kind: 'public', reason: '分享线索' }, expiresAt = 60_000) =>
    scheduler.schedule({ playerId, opportunity, trigger, expiresAt });
  return { scheduler, schedule, calls, states, failures, discarded, setTime: (now: number) => { clock = now; } };
}

async function settle() { await Promise.resolve(); await Promise.resolve(); }
const publicIntent = { kind: 'public', body: '我昨晚得知一条线索。' } as const;

describe('player speech scheduling', () => {
  it('generates early and releases an opening only after its configured random delay', async () => {
    const f = fixture({ delaysMs: { opening: [3000, 8000] } }, () => 0.5);
    const id = f.schedule();
    expect(f.scheduler.tick()).toEqual([]);
    expect(f.calls).toHaveLength(1);
    f.calls[0]!.resolve(publicIntent);
    await settle();
    f.setTime(5499);
    expect(f.scheduler.tick()).toEqual([]);
    f.setTime(5500);
    expect(f.scheduler.tick()).toEqual([{ id, trigger: 'opening', revision: '1',
      result: { gameId: 'game-one', playerId: 'p2', requestId: 'opening', intent: publicIntent } }]);
    expect(f.scheduler.tick()).toEqual([]);
  });

  it('does not add another delay when the model finishes after the scheduled time', async () => {
    const f = fixture();
    f.schedule(); f.scheduler.tick();
    f.setTime(9000);
    expect(f.scheduler.tick()).toEqual([]);
    f.calls[0]!.resolve(publicIntent); await settle();
    expect(f.scheduler.tick()).toHaveLength(1);
  });

  it('enforces public spacing and same-player cooldown across separate opportunities', async () => {
    const f = fixture({ delaysMs: { opening: [0, 0] }, publicGapMs: [2000, 2000], publicCooldownMs: [10000, 10000] });
    f.schedule('p2', 'first'); f.schedule('p3', 'other'); f.scheduler.tick();
    f.calls.forEach(call => call.resolve(publicIntent)); await settle();
    expect(f.scheduler.tick().map(item => item.result.playerId)).toEqual(['p2']);
    f.schedule('p2', 'second'); f.scheduler.tick(); f.calls[2]!.resolve(publicIntent); await settle();
    f.setTime(1999); expect(f.scheduler.tick()).toEqual([]);
    f.setTime(2000); expect(f.scheduler.tick().map(item => item.result.playerId)).toEqual(['p3']);
    f.setTime(9999); expect(f.scheduler.tick()).toEqual([]);
    f.setTime(10000); expect(f.scheduler.tick().map(item => item.result.playerId)).toEqual(['p2']);
  });

  it('prioritizes defense and mentions over proactive public speech', async () => {
    const f = fixture({ delaysMs: { proactive: [0, 0], mentioned: [0, 0], defense: [0, 0] } });
    f.schedule('p2', 'p', 'proactive'); f.schedule('p3', 'm', 'mentioned'); f.schedule('p4', 'd', 'defense');
    f.scheduler.tick(); f.calls.forEach(call => call.resolve(publicIntent)); await settle();
    expect(f.scheduler.tick().map(item => item.trigger)).toEqual(['defense']);
  });

  it('debounces human public input and regenerates an in-flight reply using the latest revision', async () => {
    const f = fixture({ delaysMs: { mentioned: [0, 0] }, humanPauseMs: 2000 });
    f.schedule('p2', 'mention', 'mentioned'); f.scheduler.tick();
    f.setTime(100); f.scheduler.noteHumanMessage({ senderId: 'p1' });
    expect(f.calls[0]!.aborted()).toBe(true);
    expect(f.discarded).toEqual([100]);
    f.states.set('p2', { ...f.states.get('p2')!, revision: '2' });
    f.setTime(1000); f.scheduler.noteHumanMessage({ senderId: 'p1' });
    f.calls[0]!.resolve(publicIntent); await settle();
    f.setTime(2999); expect(f.scheduler.tick()).toEqual([]); expect(f.calls).toHaveLength(1);
    f.setTime(3000); f.scheduler.tick(); expect(f.calls).toHaveLength(2);
    f.calls[1]!.resolve(publicIntent); await settle();
    expect(f.scheduler.tick()[0]!.revision).toBe('2');
  });

  it('regenerates a ready draft when visible context changes', async () => {
    const f = fixture({ delaysMs: { opening: [0, 0] } });
    f.schedule(); f.scheduler.tick(); f.calls[0]!.resolve(publicIntent); await settle();
    f.states.set('p2', { ...f.states.get('p2')!, revision: 'new' });
    expect(f.scheduler.tick()).toEqual([]);
    f.calls[1]!.resolve({ kind: 'public', body: '结合新线索，我改变了判断。' }); await settle();
    expect(f.scheduler.tick()[0]!.result.intent).toEqual({ kind: 'public', body: '结合新线索，我改变了判断。' });
  });

  it('keeps private conversation timing separate from public chat and other private pairs', async () => {
    const f = fixture({ delaysMs: { reply: [0, 0], opening: [0, 0] }, directCooldownMs: [5000, 5000] });
    f.schedule('p2', 'private', 'reply', { id: 'private', kind: 'reply', peerId: 'p1', reason: '回复' });
    f.schedule('p3', 'other', 'reply', { id: 'other', kind: 'reply', peerId: 'p1', reason: '回复' });
    f.schedule('p4', 'public');
    f.scheduler.noteHumanMessage({ senderId: 'p1', recipientId: 'p2' });
    f.scheduler.tick();
    expect(f.calls.map(call => call.playerId).sort()).toEqual(['p3', 'p4']);
    for (const call of f.calls) call.resolve(call.playerId === 'p3' ? { kind: 'direct', peerId: 'p1', body: '收到。' } : publicIntent);
    await settle(); expect(f.scheduler.tick()).toHaveLength(2);
    f.setTime(2000); f.scheduler.tick();
    f.calls[2]!.resolve({ kind: 'direct', peerId: 'p1', body: '我有线索。' }); await settle();
    expect(f.scheduler.tick()).toHaveLength(1);
    f.schedule('p2', 'again', 'reply', { id: 'again', kind: 'reply', peerId: 'p1', reason: '追问' });
    f.scheduler.tick(); f.calls[3]!.resolve({ kind: 'direct', peerId: 'p1', body: '再补充一句。' }); await settle();
    f.setTime(6999); expect(f.scheduler.tick()).toEqual([]);
    f.setTime(7000); expect(f.scheduler.tick()).toHaveLength(1);
  });

  it.each(['phase', 'stage', 'day', 'missing'] as const)('cancels a stale %s opportunity and ignores its late result', async change => {
    const f = fixture(); f.schedule(); f.scheduler.tick();
    const current = f.states.get('p2')!;
    if (change === 'missing') f.states.delete('p2');
    else f.states.set('p2', { ...current, context: { ...current.context,
      ...(change === 'phase' ? { phase: 'night' } : change === 'stage' ? { stage: 'vote' } : { day: 2 }) } });
    expect(f.scheduler.tick()).toEqual([]); expect(f.calls[0]!.aborted()).toBe(true);
    f.calls[0]!.resolve(publicIntent); await settle(); f.setTime(10000);
    expect(f.scheduler.tick()).toEqual([]); expect(f.calls).toHaveLength(1);
  });

  it('expires even a slow model and gives it the scheduling deadline', async () => {
    const f = fixture(); f.schedule('p2', 'short', 'opening', undefined, 4000); f.scheduler.tick();
    expect(f.calls[0]!.deadlineAt).toBe(4000);
    f.setTime(4000); expect(f.scheduler.tick()).toEqual([]); expect(f.calls[0]!.aborted()).toBe(true);
    f.calls[0]!.resolve(publicIntent); await settle(); expect(f.scheduler.tick()).toEqual([]);
  });

  it('reconsiders a silent result when new information arrives before its release check', async () => {
    const f = fixture({ delaysMs: { opening: [0, 0] } }); f.schedule(); f.scheduler.tick();
    f.calls[0]!.resolve({ kind: 'silent' }); await settle();
    f.states.set('p2', { ...f.states.get('p2')!, revision: 'new-clue' });
    f.scheduler.tick(); expect(f.calls).toHaveLength(2);
    f.calls[1]!.resolve(publicIntent); await settle();
    expect(f.scheduler.tick()[0]!.revision).toBe('new-clue');
  });

  it('supports custom trigger priority and samples the upper bound of a delay', async () => {
    const f = fixture({ delaysMs: { opening: [10, 20], defense: [10, 20] }, priority: { opening: 0, defense: 1 } }, () => 1 - Number.EPSILON);
    f.schedule('p2', 'open'); f.schedule('p3', 'defense', 'defense'); f.scheduler.tick();
    f.calls.forEach(call => call.resolve(publicIntent)); await settle();
    f.setTime(19); expect(f.scheduler.tick()).toEqual([]);
    f.setTime(20); expect(f.scheduler.tick()[0]!.result.playerId).toBe('p2');
    f.setTime(4019); expect(f.scheduler.tick()).toEqual([]);
    f.setTime(4020); expect(f.scheduler.tick()[0]!.result.playerId).toBe('p3');
  });

  it('allows public human conversation to continue without postponing an unrelated private reply', async () => {
    const f = fixture({ delaysMs: { reply: [0, 0] } });
    f.schedule('p2', 'reply', 'reply', { id: 'reply', kind: 'reply', peerId: 'p1', reason: '私聊' });
    f.scheduler.noteHumanMessage({ senderId: 'p4' }); f.scheduler.tick();
    f.calls[0]!.resolve({ kind: 'direct', peerId: 'p1', body: '我想向你核对线索。' }); await settle();
    expect(f.scheduler.tick()).toHaveLength(1);
  });

  it('rejects wrong-channel speech even from an injected player implementation', async () => {
    const f = fixture({ delaysMs: { reply: [0, 0] } });
    f.schedule('p2', 'reply', 'reply', { id: 'reply', kind: 'reply', peerId: 'p1', reason: '私聊' }); f.scheduler.tick();
    f.calls[0]!.resolve(publicIntent); await settle();
    expect(f.scheduler.tick()).toEqual([]);
    expect(f.failures).toEqual([{ id: expect.any(String), playerId: 'p2', reason: 'invalid-result' }]);
  });

  it('deduplicates an event, supersedes an older pending public opportunity, and supports explicit cancellation', async () => {
    const f = fixture(); const first = f.schedule(); f.scheduler.tick();
    expect(f.schedule()).toBe(first); expect(f.calls).toHaveLength(1);
    const second = f.schedule('p2', 'new'); expect(f.calls[0]!.aborted()).toBe(true);
    expect(f.scheduler.cancel(first)).toBe(false); expect(f.scheduler.cancel(second)).toBe(true);
    expect(f.scheduler.tick()).toEqual([]);
  });

  it('replaces a proactive private draft when a newer reply targets the same peer', async () => {
    const f = fixture({ delaysMs: { proactive: [0, 0], reply: [0, 0] } });
    f.schedule('p2', 'proactive', 'proactive', { id: 'proactive', kind: 'direct', peerIds: ['p1'], reason: '主动询问' });
    f.scheduler.tick();
    f.schedule('p2', 'reply', 'reply', { id: 'reply', kind: 'reply', peerId: 'p1', reason: '回复新消息' });
    expect(f.calls[0]!.aborted()).toBe(true);
    f.scheduler.tick();
    f.calls[0]!.resolve({ kind: 'direct', peerId: 'p1', body: '旧草稿' });
    f.calls[1]!.resolve({ kind: 'direct', peerId: 'p1', body: '新的回复' }); await settle();
    const ready = f.scheduler.tick();
    expect(ready).toHaveLength(1); expect(ready[0]!.result.requestId).toBe('reply');
  });

  it('does not start generation if state lookup consumed the remaining deadline', () => {
    let clock = 0, reads = 0, calls = 0;
    const scheduler = createRoomSpeechQueue({ gameId: 'game-one', now: () => clock,
      getState: () => { if (++reads > 1) clock = 100; return { revision: '1', context: context() }; },
      player: { speak: async () => { calls++; throw new Error('must not start'); } } });
    scheduler.schedule({ playerId: 'p2', opportunity: { id: 's', kind: 'public', reason: '回复' }, trigger: 'opening', expiresAt: 10 });
    expect(scheduler.tick()).toEqual([]); expect(calls).toBe(0);
  });

  it('drops a ready reply when its state lookup crosses the deadline', async () => {
    let clock = 0, reads = 0;
    const scheduler = createRoomSpeechQueue({ gameId: 'game-one', now: () => clock,
      getState: () => { if (++reads === 3) clock = 1001; return { revision: '1', context: context() }; },
      timing: { delaysMs: { opening: [0, 0] } },
      player: { speak: async (input, opportunity) => ({ gameId: input.gameId, playerId: input.playerId, requestId: opportunity.id, intent: publicIntent }) } });
    scheduler.schedule({ playerId: 'p2', opportunity: { id: 's', kind: 'public', reason: '回复' }, trigger: 'opening', expiresAt: 1000 });
    scheduler.tick(); await settle(); clock = 999;
    expect(scheduler.tick()).toEqual([]);
  });

  it('drives the actual LLM player provider while retaining its private-channel contract', async () => {
    let clock = 0;
    const fake = model({ kind: 'direct', peerId: 'p1', body: '请再说说你的线索。' });
    const player = createLlmPlayer({ loadCredentials: credentials, fetch: fake.fetch, now: () => clock });
    const scheduler = createRoomSpeechQueue({ gameId: 'game-one', player, now: () => clock,
      getState: () => ({ revision: '1', context: context() }), timing: { delaysMs: { reply: [100, 100] } } });
    scheduler.schedule({ playerId: 'p2', opportunity: { id: 'reply', kind: 'reply', peerId: 'p1', reason: '回复收到的私聊' }, trigger: 'reply', expiresAt: 5000 });
    expect(scheduler.tick()).toEqual([]);
    clock = 100;
    await vi.waitFor(() => {
      expect(scheduler.tick()).toEqual([{ id: 'speech-1', trigger: 'reply', revision: '1', result: {
        gameId: 'game-one', playerId: 'p2', requestId: 'reply', intent: { kind: 'direct', peerId: 'p1', body: '请再说说你的线索。' },
      } }]);
    });
    expect(fake.calls).toHaveLength(1);
    scheduler.dispose();
  });

  it('silence consumes no cooldown and failures are reported without blocking later opportunities', async () => {
    const f = fixture({ delaysMs: { opening: [0, 0] } });
    f.schedule(); f.scheduler.tick(); f.calls[0]!.resolve({ kind: 'silent' }); await settle();
    expect(f.scheduler.tick()).toEqual([]);
    f.schedule('p2', 'failed'); f.scheduler.tick(); f.calls[1]!.reject(new Error('secret provider detail')); await settle();
    expect(f.failures).toEqual([{ id: expect.any(String), playerId: 'p2', reason: 'model-failed' }]);
    f.schedule('p2', 'third'); f.scheduler.tick(); f.calls[2]!.resolve(publicIntent); await settle();
    expect(f.scheduler.tick()).toHaveLength(1);
  });

  it('disposes every pending generation and never emits late replies', async () => {
    const f = fixture(); f.schedule(); f.scheduler.tick(); f.scheduler.dispose();
    expect(f.calls[0]!.aborted()).toBe(true); f.calls[0]!.resolve(publicIntent); await settle();
    f.setTime(10000); expect(f.scheduler.tick()).toEqual([]);
    expect(() => f.schedule('p2', 'after')).toThrow();
  });

  it.each([
    { publicGapMs: [-1, 2] }, { publicCooldownMs: [20, 10] }, { humanPauseMs: NaN }, { directCooldownMs: [1.5, 3] },
  ] as const)('rejects invalid timing %j', timing => {
    expect(() => fixture(timing)).toThrow(RangeError);
  });

  it('rejects mismatched provider identities instead of emitting their message', async () => {
    const wrong: PlayerResult<PlayerSpeechIntent> = { gameId: 'another-game', playerId: 'p2', requestId: 's', intent: publicIntent };
    const failures: unknown[] = [];
    const scheduler = createRoomSpeechQueue({ gameId: 'game-one', player: { speak: async () => wrong },
      getState: () => ({ revision: '1', context: context() }), now: () => 0,
      timing: { delaysMs: { opening: [0, 0] } }, onFailure: event => failures.push(event) });
    scheduler.schedule({ playerId: 'p2', opportunity: { id: 's', kind: 'public', reason: '开场' }, trigger: 'opening', expiresAt: 1000 });
    scheduler.tick(); await settle(); expect(scheduler.tick()).toEqual([]);
    expect(failures).toEqual([{ id: expect.any(String), playerId: 'p2', reason: 'invalid-result' }]);
  });
});
it('holds ordinary drafts for typing without resetting, while defense proceeds', async () => {
  const f = fixture({ delaysMs: { opening: [0, 0], defense: [0, 0] }, publicGapMs: [0, 0] });
  f.schedule(); f.scheduler.tick(); f.calls[0]!.resolve(publicIntent); await settle();
  f.scheduler.noteHumanTyping();
  f.schedule('p3', 'defense', 'defense'); f.scheduler.tick();
  expect(f.calls.map(call => call.playerId)).toEqual(['p2', 'p3']);
  f.calls[1]!.resolve(publicIntent); await settle();
  expect(f.scheduler.tick().map(row => row.result.playerId)).toEqual(['p3']);
  f.setTime(4999); expect(f.scheduler.tick()).toEqual([]);
  f.setTime(5000); expect(f.scheduler.tick().map(row => row.result.playerId)).toEqual(['p2']);
  expect(f.calls).toHaveLength(2); expect(f.discarded).toEqual([]);
});
