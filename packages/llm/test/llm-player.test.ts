import { afterEach, describe, expect, it, vi } from 'vitest';
import { createLlmPlayer, type ChatFetch, type PlayerContext } from '../src/index.js';
import { completion, context, credentials, model } from './player-fixtures.js';

afterEach(() => vi.useRealTimers());
const opportunity = { id: 's', kind: 'public', reason: '白天开场' } as const;

describe('LLM player provider', () => {
  it('falls back after one failed repair and reports sanitized counters', async () => {
    const fake = model({ kind: 'public', body: '错误\n格式' }, { kind: 'nominate', targetSeat: 3 }, { kind: 'silent' });
    const metrics: unknown[] = [];
    const player = createLlmPlayer({ loadCredentials: async () => [...await credentials(), { ... (await credentials())[0]!, model: 'backup' }],
      fetch: fake.fetch, onCall: metric => { metrics.push(metric); throw new Error('observer failure'); } });
    expect((await player.speak(context(), opportunity)).intent).toEqual({ kind: 'silent' });
    expect(fake.calls.map(call => call.model)).toEqual(['test-model', 'test-model', 'backup']);
    expect(metrics).toEqual([expect.objectContaining({ callType: 'speak', outcome: 'success', attempts: 2, requests: 3 })]);
    expect(JSON.stringify(metrics)).not.toMatch(/secret-key|错误|玩家/);
  });

  it.each([
    [async () => [], 'no-credentials'],
    [async () => { throw new Error('credential secret'); }, 'unavailable'],
  ] as const)('identifies credential failures without echoing secrets %#', async (loadCredentials, reason) => {
    await expect(createLlmPlayer({ loadCredentials }).speak(context(), opportunity)).rejects.toMatchObject({ reason, requests: 0 });
    try { await createLlmPlayer({ loadCredentials }).speak(context(), opportunity); }
    catch (error) { expect(String(error)).not.toContain('credential secret'); }
  });

  it('counts a network failure as one request before using the next credential', async () => {
    const fake = model(new Error('network'), { kind: 'silent' });
    const player = createLlmPlayer({ loadCredentials: async () => [...await credentials(), ...(await credentials())], fetch: fake.fetch });
    expect((await player.speak(context(), opportunity)).intent.kind).toBe('silent');
    expect(fake.calls).toHaveLength(2);
  });

  it('rejects expired calls before credentials and also applies cancellation to fixed answers', async () => {
    const player = createLlmPlayer({ loadCredentials: async () => { throw new Error('must not load'); }, now: () => 100 });
    await expect(player.speak(context(), opportunity, { deadlineAt: 100 })).rejects.toMatchObject({ reason: 'timeout', requests: 0 });
    await expect(player.decide(context(), { id: 'c', kind: 'confirm', prompt: '已读' }, { signal: { aborted: true } }))
      .rejects.toMatchObject({ reason: 'cancelled', requests: 0 });
  });

  it('limits credential loading by the total call budget', async () => {
    vi.useFakeTimers();
    const player = createLlmPlayer({ loadCredentials: () => new Promise(() => {}), totalBudgetMs: 50 });
    const result = expect(player.speak(context(), opportunity)).rejects.toMatchObject({ reason: 'timeout', requests: 0 });
    await vi.advanceTimersByTimeAsync(50);
    await result;
  });

  it('cancels an in-flight call and rejects a provider that returns after the deadline', async () => {
    const listeners = new Set<() => void>();
    const signal = { aborted: false, addEventListener: (_type: 'abort', listener: () => void) => { listeners.add(listener); },
      removeEventListener: (_type: 'abort', listener: () => void) => { listeners.delete(listener); } };
    let release!: () => void;
    const fetch: ChatFetch = async () => { await new Promise<void>(resolve => { release = resolve; }); return completion({ kind: 'silent' }); };
    const pending = createLlmPlayer({ loadCredentials: credentials, fetch }).speak(context(), opportunity, { signal });
    const assertion = expect(pending).rejects.toMatchObject({ reason: 'cancelled' });
    await vi.waitFor(() => expect(release).toBeTypeOf('function'));
    signal.aborted = true;
    [...listeners].forEach(listener => listener());
    await assertion;
    release();
    let clock = 0;
    const late = createLlmPlayer({ loadCredentials: credentials, now: () => clock, fetch: async () => {
      clock = 51; return completion({ kind: 'silent' });
    } });
    await expect(late.speak(context(), opportunity, { deadlineAt: 50 })).rejects.toMatchObject({ reason: 'timeout', requests: 1 });
  });

  it('snapshots input before credentials resolve and isolates concurrent seats', async () => {
    let release!: () => void;
    const waiting = new Promise<void>(resolve => { release = resolve; });
    const fake = model({ kind: 'silent' });
    const player = createLlmPlayer({ loadCredentials: async () => { await waiting; return credentials(); }, fetch: fake.fetch });
    const input = { ...context(), information: [{ id: 'secret', playerId: 'p2', day: 1, phase: 'night' as const, text: '独有线索' }] };
    const first = player.speak(input, opportunity);
    input.information[0]!.text = '调用后被修改的线索';
    const second = player.speak(context('p3'), opportunity);
    release();
    await Promise.all([first, second]);
    const prompts = fake.calls.map(call => call.messages[1]!.content);
    expect(prompts[0]).toContain('独有线索');
    expect(prompts[0]).not.toContain('调用后被修改的线索');
    expect(prompts[1]).not.toContain('独有线索');
  });

  it('carries only committed private knowledge from night to chat, nomination and voting', async () => {
    const fake = model({ kind: 'choosePlayers', seats: [3, 4] }, { kind: 'public', body: '我有一条线索。' },
      { kind: 'direct', peerId: 'p1', body: '你前夜查的是谁？' }, { kind: 'nominate', targetSeat: 4 },
      { kind: 'vote', raised: true, useDeadVote: false }, { kind: 'silent' });
    const player = createLlmPlayer({ loadCredentials: credentials, fetch: fake.fetch });
    const night = await player.decide({ ...context(), phase: 'night' }, {
      id: 'night', kind: 'choosePlayers', prompt: '查两人', candidates: [1, 3, 4], min: 2, max: 2,
    });
    expect(night.intent).toEqual({ kind: 'choosePlayers', seats: [3, 4] });
    await player.speak(context(), opportunity);
    const known: PlayerContext = { ...context(), chat: [
      { gameId: 'game-one', seq: 1, day: 1, phase: 'day', senderId: 'p2', body: '我有一条线索。' },
      { gameId: 'game-one', seq: 1, day: 1, phase: 'day', senderId: 'p1', recipientId: 'p2', body: '私聊说三四有恶魔' },
    ] };
    expect((await player.speak(known, { id: 'reply', kind: 'reply', peerId: 'p1', reason: '回复' })).intent.kind).toBe('direct');
    expect((await player.decide(known, { id: 'nom', kind: 'nominate', prompt: '提名', candidates: [3, 4] })).intent)
      .toEqual({ kind: 'nominate', targetSeat: 4 });
    await player.decide(known, { id: 'vote', kind: 'vote', prompt: '投票', nominator: 2, nominee: 4,
      canRaise: true, isDead: false, deadVoteAvailable: false });
    // Even if the caller passes a mixed chat batch, p3 must never observe that private message.
    await player.speak({ ...context('p3'), chat: known.chat }, opportunity);
    expect(fake.calls[3]!.messages[1]!.content).toContain('私聊说三四有恶魔');
    expect(fake.calls[4]!.messages[1]!.content).toContain('私聊说三四有恶魔');
    expect(fake.calls[5]!.messages[1]!.content).not.toContain('私聊说三四有恶魔');
  });
});

it('observes initial, repair and fallback physical requests with independent receipts', async () => {
  const events: unknown[] = [];
  let count = 0;
  const player = createLlmPlayer({ loadCredentials: async () => [...await credentials(), { ...(await credentials())[0]!, model: 'backup' }],
    onRequest: info => { events.push(info); return receipt => { events.push(receipt); }; },
    fetch: async () => {
      count++;
      if (count === 3) throw new Error('network');
      return { ok: true, status: 200, json: async () => ({ usage: { prompt_tokens: count === 1 ? 120 : 150,
        completion_tokens: count === 1 ? 8 : 10 }, choices: [{ message: { content: 'invalid json' } }] }) };
    } });
  await expect(player.speak(context(), opportunity)).rejects.toMatchObject({ reason: 'failed' });
  expect(events).toEqual([
    { model: 'test-model', task: 'public-chat', attempt: 'initial' }, { usage: { inputTokens: 120, outputTokens: 8 }, durationMs: expect.any(Number) },
    { model: 'test-model', task: 'public-chat', attempt: 'repair' }, { usage: { inputTokens: 150, outputTokens: 10 }, durationMs: expect.any(Number) },
    { model: 'backup', task: 'public-chat', attempt: 'fallback' }, { usage: null, durationMs: expect.any(Number) },
  ]);
});

it('classifies private replies, direct opportunities and decisions while fixed answers make no requests', async () => {
  const tasks: string[] = [];
  const fake = model({ kind: 'silent' }, { kind: 'silent' }, { kind: 'skip' },
    { kind: 'vote', raised: false, useDeadVote: false }, { kind: 'chooseAlignment', alignment: 'good' });
  const player = createLlmPlayer({ loadCredentials: credentials, fetch: fake.fetch,
    onRequest: info => { tasks.push(info.task); return () => {}; } });
  await player.speak(context(), { id: 'reply', kind: 'reply', peerId: 'p1', reason: 'reply' });
  await player.speak(context(), { id: 'direct', kind: 'direct', peerIds: ['p3'], reason: 'direct' });
  await player.decide(context(), { id: 'n', kind: 'nominate', prompt: 'nominate', candidates: [3] });
  await player.decide(context(), { id: 'v', kind: 'vote', prompt: 'vote', nominator: 1, nominee: 3,
    canRaise: true, isDead: false, deadVoteAvailable: false });
  await player.decide(context(), { id: 'a', kind: 'chooseAlignment', prompt: 'choose', candidates: ['good', 'evil'] });
  await player.decide(context(), { id: 'fixed', kind: 'confirm', prompt: 'confirm' });
  expect(tasks).toEqual(['human-private-chat', 'ai-private-chat', 'nomination', 'vote', 'ability']);
});
