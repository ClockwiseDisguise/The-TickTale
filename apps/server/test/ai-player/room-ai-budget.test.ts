import { expect, it, vi } from 'vitest';
import { createOfficialRegistry } from '@ticktale/characters';
import { createLlmPlayer } from '@ticktale/llm';
import { createInitialPlayerState, type PlayerContext } from '@ticktale/llm/player';
import { loadRoomPlayerContent, playerPublicRoleCards } from '../../src/application/ai-player/runtime/player-content.js';
import { playerTiming, resolveRoomPlayerTiming } from '../../src/application/ai-player/runtime/player-timing.js';
import { createRoomAiBudget } from '../../src/application/ai-player/runtime/room-ai-budget.js';

const flush = () => new Promise<void>(resolve => setImmediate(resolve));
const weight = { estimatedInputTokens: 10, maxOutputTokens: 100 };

it.each([
  ['optional', { maxConcurrentRequests: 4, optionalConcurrentRequests: 2 }, 'public-chat'],
  ['global', { maxConcurrentRequests: 2, optionalConcurrentRequests: 2 }, 'ability'],
] as const)('reserves the last usable public slot when %s concurrency is limiting', (_, limits, task) => {
  const budget = createRoomAiBudget({ ...playerTiming, ...limits });
  expect(budget.openWhisper(1, 'a', 'b', 'first')).toBe(true);
  const busy = budget.reserve('c', 1, task, 'busy', weight);
  expect(busy).toBeTypeOf('function');
  expect(budget.reserve('a', 1, 'ai-private-chat', 'first', weight)).toBe(false);
  expect(budget.canAdmitWhisper()).toBe(false);
  expect(budget.statistics().aiWhisperAttempts).toBe(0);

  if (busy) busy();
  expect(budget.canAdmitWhisper()).toBe(true);
  expect(budget.reserve('a', 1, 'ai-private-chat', 'first', weight)).toBeTypeOf('function');
  expect(budget.reserve('c', 1, 'public-chat', 'public', weight)).toBeTypeOf('function');
});

it('limits in-flight whispers across retries and releases used or unused reservations exactly once', () => {
  const budget = createRoomAiBudget({ ...playerTiming, optionalConcurrentRequests: 4, directConversationsPerDay: 2 });
  expect(budget.openWhisper(1, 'a', 'b', 'first')).toBe(true);
  expect(budget.openWhisper(1, 'c', 'd', 'second')).toBe(true);
  const first = budget.reserve('a', 1, 'ai-private-chat', 'first', weight);
  expect(first).toBeTypeOf('function');
  expect(budget.reserve('c', 1, 'ai-private-chat', 'second', weight)).toBe(false);
  expect(budget.canAdmitWhisper()).toBe(false);

  if (first) first('unused');
  expect(budget.statistics().aiWhisperAttempts).toBe(0);
  expect(budget.canAdmitWhisper()).toBe(true);
  const retry = budget.reserve('a', 1, 'ai-private-chat', 'first', weight);
  expect(retry).toBeTypeOf('function');
  if (first) first('unused');
  expect(budget.reserve('c', 1, 'ai-private-chat', 'second', weight)).toBe(false);

  if (retry) retry();
  expect(budget.statistics().aiWhisperAttempts).toBe(1);
  expect(budget.reserve('c', 1, 'ai-private-chat', 'second', weight)).toBeTypeOf('function');
});

it('admits whispers above one in-flight request when the configured cap and public capacity permit it', () => {
  const budget = createRoomAiBudget({ ...playerTiming, optionalConcurrentRequests: 4,
    directConversationsPerDay: 3, directMaxConcurrent: 2 });
  expect(budget.openWhisper(1, 'a', 'b', 'first')).toBe(true);
  expect(budget.openWhisper(1, 'c', 'd', 'second')).toBe(true);
  expect(budget.openWhisper(1, 'e', 'f', 'third')).toBe(true);
  expect(budget.reserve('a', 1, 'ai-private-chat', 'first', weight)).toBeTypeOf('function');
  expect(budget.reserve('c', 1, 'ai-private-chat', 'second', weight)).toBeTypeOf('function');
  expect(budget.reserve('e', 1, 'ai-private-chat', 'third', weight)).toBe(false);
});

it('allows a single optional slot to serve whispers only when capacity is free and no public request is in flight', () => {
  const budget = createRoomAiBudget({ ...playerTiming, maxConcurrentRequests: 2, optionalConcurrentRequests: 1 });
  expect(budget.openWhisper(1, 'a', 'b', 'first')).toBe(true);
  budget.registerRequiredPublic('c', 1, 'opening');
  const opening = budget.reserve('c', 1, 'public-chat', 'opening', weight);
  expect(opening).toBeTypeOf('function');
  expect(budget.availableOptionalSlots()).toBe(1);
  expect(budget.reserve('a', 1, 'ai-private-chat', 'first', weight)).toBe(false);

  if (opening) opening();
  const firstBusy = budget.reserve('c', 1, 'ability', 'ability', weight);
  const secondBusy = budget.reserve('d', 1, 'vote', 'vote', weight);
  expect(budget.canAdmitWhisper()).toBe(false);
  if (secondBusy) secondBusy();
  expect(budget.canAdmitWhisper()).toBe(true);
  expect(budget.reserve('a', 1, 'ai-private-chat', 'first', weight)).toBeTypeOf('function');
  if (firstBusy) firstBusy();
});

it('retains capacity for human private chat with AI whispers disabled', () => {
  const budget = createRoomAiBudget({ ...playerTiming, directMaxConcurrent: 0, optionalConcurrentRequests: 2 });
  expect(budget.openWhisper(1, 'a', 'b', 'first')).toBe(true);
  expect(budget.reserve('a', 1, 'ai-private-chat', 'first', weight)).toBe(false);
  expect(budget.reserve('a', 1, 'human-private-chat', 'human', weight)).toBeTypeOf('function');
});

it('charges human invitations as optional but leaves unsolicited human replies available', () => {
  const budget = createRoomAiBudget({ ...playerTiming, optionalRequestsPerDay: 0 });
  expect(budget.openWhisper(1, 'a', 'human', 'invite')).toBe(true);
  expect(budget.reserve('a', 1, 'human-private-chat', 'invite', weight)).toBe(false);
  expect(budget.reserve('a', 1, 'human-private-chat', 'answer', weight)).toBeTypeOf('function');
});

it('admits only registered huddle speakers without consuming direct slots', () => {
  const budget = createRoomAiBudget({ ...playerTiming, directConversationsPerDay: 0 });
  expect(budget.registerHuddle(1, 'a', 'plan')).toBe(true);
  expect(budget.reserve('b', 1, 'ai-private-chat', 'plan', weight)).toBe(false);
  expect(budget.reserve('a', 1, 'ai-private-chat', 'plan', weight)).toBeTypeOf('function');
  expect(budget.registerHuddle(1, 'b', 'ack')).toBe(true);
  expect(budget.reserve('b', 1, 'ai-private-chat', 'ack', weight)).toBeTypeOf('function');
  expect(budget.registerHuddle(1, 'c', 'again')).toBe(false);
  expect(budget.statistics().aiWhisperAttempts).toBe(0);
});

it('allows distinct pairs but only an opener and reply per conversation under the default room budget', () => {
  const budget = createRoomAiBudget(resolveRoomPlayerTiming(playerTiming, undefined, 10));
  expect(budget.openWhisper(1, 'a', 'b', 'first')).toBe(true);
  expect(budget.openWhisper(1, 'b', 'a', 'repeat')).toBe(false);
  expect(budget.openWhisper(1, 'c', 'd', 'other')).toBe(true);
  const opener = budget.reserve('a', 1, 'ai-private-chat', 'first', weight);
  expect(opener).toBeTypeOf('function');
  if (opener) opener();
  expect(budget.replyWhisper(1, 'b', 'a', 'reply')).toBe(true);
  const reply = budget.reserve('b', 1, 'ai-private-chat', 'reply', weight);
  expect(reply).toBeTypeOf('function');
  if (reply) reply();
  expect(budget.reserve('b', 1, 'ai-private-chat', 'reply', weight)).toBe(false);
  expect(budget.statistics().aiWhisperAttempts).toBe(2);
  expect(budget.openWhisper(2, 'a', 'b', 'next-day')).toBe(true);
});

it('refunds an unsent whisper reservation, keeping the next dispatched request charged', async () => {
  const budget = createRoomAiBudget({ ...playerTiming, directRequestsPerConversation: 1, optionalRequestsPerDay: 1 });
  budget.openWhisper(1, 'a', 'b', 'first');
  const content = await loadRoomPlayerContent(createOfficialRegistry().all().map(role => role.id));
  const ctx: PlayerContext = {
    day: 1, phase: 'day',
    self: { seat: 1, name: '甲', role: 'chef', alignment: 'good', alive: true, deadVoteAvailable: true },
    board: [1, 2].map(seat => ({ seat, name: String(seat), ...(seat === 1 ? { isSelf: true as const } : {}), alive: true, deadVoteUsed: false, nominatedToday: false, wasNominatedToday: false })),
    publicLedger: { days: [] }, publicChat: [], privateChat: [], information: [], actions: [],
    ...createInitialPlayerState([2], { cardId: 'pink-elf' }),
  };
  let clock = 0;
  const fetch = vi.fn(async () => Response.json({ choices: [{ message: { content: JSON.stringify({ update: {}, answer: { silent: true } }) } }] }));
  const player = createLlmPlayer({ content, now: () => clock, fetch, scriptRoleIds: ['chef'], scriptRoles: playerPublicRoleCards(['chef']),
    loadCredentials: async () => [{ model: 'fixture', baseUrl: 'https://fixture.invalid/chat', apiKey: 'test' }],
    reserveAttempt: async (task, id, weight, signal) => {
      const reservation = await budget.admit('a', 1, task, id, weight, signal);
      clock = 2_000;
      return reservation;
    } });
  const whisper = (deadlineAt: number) => player.speak(ctx, { kind: 'speech', channel: 'direct', to: 2, trigger: 'proactive' },
    { gameId: 'g', playerId: 'a', requestId: 'first', requestTask: 'ai-private-chat', deadlineAt });
  await expect(whisper(5_000)).rejects.toMatchObject({ reason: 'timeout', requests: 0 });
  expect(budget.statistics()).toMatchObject({ admitted: 0, estimatedInputTokens: 0, maxOutputTokens: 0, aiWhisperAttempts: 0 });
  await expect(whisper(10_000)).resolves.toMatchObject({ answer: { silent: true } });
  await expect(whisper(10_000)).rejects.toMatchObject({ reason: 'budget', requests: 0 });
  expect(fetch).toHaveBeenCalledOnce();
  expect(budget.statistics()).toMatchObject({ admitted: 1, denied: 1, aiWhisperAttempts: 1 });
});

it('queues nomination reservations until physical release and admits other eligible mandatory waiters in order', async () => {
  const budget = createRoomAiBudget({ ...playerTiming, maxConcurrentRequests: 2 });
  const live = new AbortController(), obsolete = new AbortController();
  const first = budget.reserve('a', 1, 'nomination', 'first', weight);
  const busy = budget.reserve('b', 1, 'ability', 'busy', weight);
  expect(first && busy).toBeTypeOf('function');
  const second = budget.admit('c', 1, 'nomination', 'second', weight, live.signal);
  const cancelled = budget.admit('d', 1, 'nomination', 'cancelled', weight, obsolete.signal);
  const nextVote = vi.fn(), laterVote = vi.fn();
  void Promise.resolve(budget.admit('e', 1, 'vote', 'vote', weight, live.signal)).then(nextVote);
  void Promise.resolve(budget.admit('f', 1, 'vote', 'later', weight, live.signal)).then(laterVote);
  obsolete.abort();
  expect(await cancelled).toBe(false);
  if (busy) busy();
  await flush();
  expect(nextVote).toHaveBeenCalledOnce();
  expect(laterVote).not.toHaveBeenCalled();
  expect(budget.statistics()).toMatchObject({ admitted: 3, queuedRequired: 4, cancelledWaiting: 1, denied: 0 });
  nextVote.mock.calls[0]![0]();
  await flush();
  expect(laterVote).toHaveBeenCalledOnce();
  if (first) first();
  expect(await second).toBeTypeOf('function');
});

it('retains the nomination reservation across an aborted createLlmPlayer call until its HTTP body settles', async () => {
  const budget = createRoomAiBudget();
  const content = await loadRoomPlayerContent(createOfficialRegistry().all().map(role => role.id));
  const seats = [1, 2, 3];
  const ctx: PlayerContext = {
    day: 1, phase: 'day',
    self: { seat: 1, name: '甲', role: 'chef', alignment: 'good', alive: true, deadVoteAvailable: true },
    board: seats.map(seat => ({ seat, name: String(seat), ...(seat === 1 ? { isSelf: true as const } : {}), alive: true, deadVoteUsed: false, nominatedToday: false, wasNominatedToday: false })),
    publicLedger: { days: [] }, publicChat: [], privateChat: [], information: [], actions: [],
    ...createInitialPlayerState([2, 3], { cardId: 'pink-elf' }),
  };
  let releaseBody!: () => void;
  const body = new Promise<void>(resolve => { releaseBody = resolve; });
  const payload = { choices: [{ message: { content: JSON.stringify({ update: {}, answer: { kind: 'skip' } }) } }] };
  const fetch = vi.fn(async () => ({ ok: true, status: 200, json: async () => payload }))
    .mockResolvedValueOnce({ ok: true, status: 200, json: async () => { await body; return payload; } });
  const player = createLlmPlayer({ content, scriptRoleIds: ['chef'], scriptRoles: playerPublicRoleCards(['chef']), fetch,
    loadCredentials: async () => [{ model: 'test-model', baseUrl: 'https://provider.test/chat/completions', apiKey: 'fixture' }],
    reserveAttempt: (task, id, estimate, signal) => budget.admit('seat', 1, task, id, estimate, signal) });
  const call = (requestId: string, signal: AbortSignal) => player.decide(ctx, { kind: 'nominate', candidates: [2, 3] },
    { gameId: 'game', playerId: 'seat', requestId, requestTask: 'nomination', signal });
  const obsolete = new AbortController(), live = new AbortController();
  const first = call('first', obsolete.signal);
  await flush();
  expect(fetch).toHaveBeenCalledOnce();
  obsolete.abort();
  await expect(first).rejects.toThrow();
  const second = call('second', live.signal);
  try {
    await flush();
    expect(fetch).toHaveBeenCalledOnce();
    expect(budget.statistics()).toMatchObject({ admitted: 1, queuedRequired: 1, denied: 0 });
  } finally {
    releaseBody();
    await second;
  }
  expect(fetch).toHaveBeenCalledTimes(2);
});
