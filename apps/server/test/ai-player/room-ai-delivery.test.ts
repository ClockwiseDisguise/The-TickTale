import { expect, it, vi } from 'vitest';
import type { Application, ChatEvent, SeatChatReceipt } from '@ticktale/communication';
import { requestChatCompletion, type ChatFetch } from '@ticktale/llm';
import { createInitialPlayerState, type LlmPlayer, type PlayerSelf } from '@ticktale/llm/player';
import type { GameDto, SnapshotDto } from '@ticktale/protocol';
import { playerTiming } from '../../src/application/ai-player/runtime/player-timing.js';
import { createRoomAiBudget } from '../../src/application/ai-player/runtime/room-ai-budget.js';
import { createRoomAiDelivery, type RoomSpeechSeat } from '../../src/application/ai-player/runtime/room-ai-delivery.js';
import { createSeatTurns } from '../../src/application/ai-player/runtime/room-ai-turns.js';
import type { SpeechCompletion, SpeechScheduled } from '../../src/application/ai-player/runtime/speech-types.js';

const flush = () => new Promise<void>(resolve => setImmediate(resolve));
const member = (accountId: string, seat: number | null, ai?: true) => ({ accountId, displayName: accountId, seat, joinedAt: 0, ...(ai ? { ai } : {}) });
const members = [member('human', 1), member('a', 2, true), member('b', 3, true), member('story', null), member('guest', null)];
type WindowFlags = Partial<Pick<GameDto, 'busy' | 'pendingDeclaration' | 'pendingDeclarationReview'>>;
function fixture(stage = 'chat', budget = createRoomAiBudget({ ...playerTiming, directConversationsPerDay: 0 })) {
  let clock = 0, day = 1, seq = 1, nomination: { nominator: number; nominee: number } | undefined;
  let windowFlags: WindowFlags = {}, appendFlags: WindowFlags = {};
  let beforeAppend = async (): Promise<void> => {};
  let afterAppend = async (row: ChatEvent): Promise<void> => { emit(row); };
  let checkingGuard = false, guardError = false;
  const sends: { body: string; receipt: SeatChatReceipt }[] = [];
  const scheduled: SpeechScheduled[] = [];
  const completed: SpeechCompletion[] = [];
  const spoke = vi.fn<LlmPlayer['speak']>(async (_, __, call) => ({ ...call, answer: { say: '我退水，还是刚才那句话。' }, update: { strategy: { note: '更新' } } }));
  let emit: (row: ChatEvent) => void = () => {};
  const seats = new Map<string, RoomSpeechSeat>();
  const event = (body: string, sender = 'human', recipient?: string, index = 7): ChatEvent => ({
    roomId: 'room', gameId: 'g', channel: recipient ? 'direct' : 'public',
    recipients: recipient ? [sender, recipient] : members.map(row => row.accountId),
    position: { day, phase: 'day', publicJournalHead: 0 },
    entry: { seq: index, at: clock, sender: { accountId: sender, displayName: sender },
      ...(recipient ? { recipient: { accountId: recipient, displayName: recipient } } : {}), body },
  });
  const application: Pick<Application, 'bindSeatChat' | 'subscribeChatEvents'> = {
    subscribeChatEvents(listener) { emit = listener; return () => { emit = () => {}; }; },
    bindSeatChat(actor, _roomId, operation, route) {
      let receipt: SeatChatReceipt | undefined;
      const peer = route.channel === 'direct' ? route.peerAccountId : undefined;
      return {
        async send(body, guard) {
          await beforeAppend();
          checkingGuard = true;
          try {
            if (!guard({ ...seats.get(actor.id)!.snapshot()!.game!, ...appendFlags })) throw Error('cannot send');
          } finally { checkingGuard = false; }
          receipt = { gameId: operation.gameId, playerId: actor.id, operationId: operation.operationId, accepted: true,
            ...route, entryId: String(seq), seq: seq++ };
          sends.push({ body, receipt });
          await afterAppend({ ...event(body, actor.id, peer, receipt.seq), receipt });
          return receipt;
        },
        lookup: async () => receipt,
      };
    },
  };
  for (const row of members.filter(row => row.ai)) {
    const seat = row.seat!;
    const snapshot = () => ({ room: { status: 'playing', members, storyteller: { kind: 'human', accountId: 'story' } },
      setup: { times: { vote: 5 } }, game: { id: 'g', lifecycle: 'running', dayNumber: day, phase: 'day', dayStage: stage, self: { seat },
        journalHead: 0, phaseDeadline: 800_000, pendingNomination: nomination, ...windowFlags } }) as unknown as SnapshotDto;
    const self: PlayerSelf = { seat, name: row.displayName, role: null, alignment: null, alive: true, day: 1, phase: 'day',
      table: members.flatMap(entry => entry.seat === null ? [] : [{ seat: entry.seat, name: entry.displayName, alive: true }]) };
    seats.set(row.accountId, { actor: { id: row.accountId, displayName: row.displayName }, snapshot,
      revision: () => {
        if (checkingGuard && guardError) throw Error('seat facts unavailable during append');
        return 'facts';
      },
      facts: () => ({ revision: 'facts', self, information: [], actions: [], log: [] }),
      refresh: async () => {}, speak: spoke,
      turns: createSeatTurns({ gameId: 'g', playerId: row.accountId, scope: { seats: [1, 2, 3], roleIds: ['imp'] },
        now: () => clock, initialState: createInitialPlayerState([1, seat === 2 ? 3 : 2], { habit: 'h', example: 'e' }) }) });
  }
  const delivery = createRoomAiDelivery({ application, roomId: 'room', gameId: 'g', seats, budget,
    now: () => clock, random: () => 0, onSchedule: item => scheduled.push(item), onComplete: item => completed.push(item) });
  const at = async (time: number) => { clock = time; delivery.tick(); await flush(); };
  return { delivery, emit: (row: ChatEvent) => emit(row), event, at, sends, scheduled, completed, spoke, seats,
    setNomination: (nominee: number) => { nomination = { nominator: 1, nominee }; },
    setWindowFlags: (flags: WindowFlags) => { windowFlags = flags; },
    setAppendFlags: (flags: WindowFlags) => { appendFlags = flags; },
    setBeforeAppend: (hook: typeof beforeAppend) => { beforeAppend = hook; },
    setAfterAppend: (hook: typeof afterAppend) => { afterAppend = hook; },
    failGuard: () => { guardError = true; },
    nextDay: () => { day++; },
  };
}

async function scheduleTrace(body: string) {
  const f = fixture();
  f.emit(f.event(body));
  await f.at(0);
  const trace = f.scheduled.map(({ seat, task, deadlineAt }) => [seat, task.trigger, deadlineAt]);
  expect(f.spoke).not.toHaveBeenCalled();
  f.delivery.dispose();
  return trace;
}

it.each(['你好。', '3号你是不是恶魔？', '我退水，我刚才说错了。'])('uses identical schedule metadata for %s', async body => {
  expect(await scheduleTrace(body)).toEqual([[2, 'proactive', 20_000]]);
  expect(await scheduleTrace(body)).toEqual(await scheduleTrace('普通消息。'));
});

it('rotates public events and sends repeated or contradictory text exactly once per accepted turn', async () => {
  const f = fixture('nominations');
  const lines = ['我是恶魔。', '我是恶魔。', '我退水，我不是恶魔。'];
  for (const say of lines) {
    f.spoke.mockImplementationOnce(async (_, __, call) => ({ ...call, answer: { say }, update: { strategy: { note: '更新' } } }));
  }
  f.emit(f.event('3号是恶魔？', 'human', undefined, 7));
  await f.at(0); await f.at(2000); await f.at(3000);
  f.emit(f.event('3号不是恶魔？', 'human', undefined, 8));
  await f.at(3000); await f.at(5000); await f.at(6000);
  f.emit(f.event('好。', 'human', undefined, 9));
  await f.at(6000); await f.at(8000); await f.at(13_000);
  expect(f.scheduled.map(row => row.seat)).toEqual([2, 3, 2]);
  expect(f.sends.map(({ body }) => body)).toEqual(lines);
  expect(f.completed.map(row => row.kind)).toEqual(['speech-ready', 'speech-ready', 'speech-ready']);
  expect([...f.seats.values()].map(seat => seat.turns.read().revision)).toEqual([2, 1]);
  f.delivery.dispose();
});

it('uses structured nomination for defense with no message', async () => {
  const f = fixture('debate');
  f.setNomination(3);
  await f.at(0); await f.at(2000);
  expect(f.scheduled.map(({ seat, task }) => [seat, task.trigger])).toEqual([[3, 'defense']]);
  expect(f.sends).toHaveLength(1);
  f.delivery.dispose();
});

it('does not spend an ambient opportunity while human public typing remains active', async () => {
  const f = fixture();
  f.delivery.noteHumanTyping('human');
  await f.at(0);
  await f.at(4999);
  expect(f.scheduled).toEqual([]);
  await f.at(5000);
  expect(f.scheduled).toMatchObject([{ seat: 2, task: { trigger: 'opening' }, deadlineAt: 25_000 }]);
  f.delivery.dispose();
});

it('limits ambient turns to five per day with the configured minimum interval', async () => {
  const f = fixture();
  f.spoke.mockImplementation(async (_, __, call) => ({ ...call, answer: { silent: true }, update: {} }));
  await f.at(0);
  await f.at(24_999);
  expect(f.scheduled).toHaveLength(1);
  for (const now of [25_000, 50_000, 75_000, 100_000, 125_000]) await f.at(now);
  expect(f.scheduled.map(row => [row.seat, row.task.trigger, row.deadlineAt])).toEqual([
    [2, 'opening', 20_000], [3, 'proactive', 45_000], [2, 'proactive', 70_000],
    [3, 'proactive', 95_000], [2, 'proactive', 120_000],
  ]);
  f.nextDay();
  await f.at(125_001);
  expect(f.scheduled.at(-1)).toMatchObject({ seat: 3, task: { trigger: 'opening' }, deadlineAt: 145_001 });
  f.delivery.dispose();
});

it.each([
  { channel: 'public', source: 'refreshed snapshot', flags: { busy: true } },
  { channel: 'public', source: 'append snapshot', flags: { pendingDeclaration: { actor: 1, ability: 'slayer', target: 2, intentId: 'intent' } } },
  { channel: 'direct', source: 'refreshed snapshot', flags: { pendingDeclarationReview: { id: 'review', actor: 1, day: 1, claim: { type: 'slayer', target: 2, intentId: 'intent' } } } },
  { channel: 'direct', source: 'append snapshot', flags: { busy: true } },
] as const)('does not append a prepared optional $channel turn when its $source closes the window', async ({ channel, source, flags }) => {
  const f = channel === 'direct' ? fixture('chat', createRoomAiBudget()) : fixture();
  if (channel === 'direct') f.delivery.noteHumanTyping('human');
  await f.at(0);
  expect(f.spoke.mock.calls.map(([, task]) => task.channel)).toEqual([channel]);
  expect(f.sends).toEqual([]);
  if (source === 'append snapshot') f.setAppendFlags(flags);
  else f.setWindowFlags(flags);
  await f.at(3000);
  expect(f.sends).toEqual([]);
  expect(f.completed).toMatchObject([{ kind: source === 'append snapshot' ? 'failed' : 'cancelled', task: { channel } }]);
  expect(f.seats.get('a')!.turns.read().revision).toBe(0);
  await f.delivery.dispose();
});

it('rejects a prepared write when facts advance while the authoritative append is suspended', async () => {
  const f = fixture();
  let resume!: () => void;
  f.setBeforeAppend(() => new Promise(resolve => { resume = resolve; }));
  await f.at(0);
  await f.at(3000);
  vi.spyOn(f.seats.get('a')!, 'revision').mockReturnValue('new-authorized-record');
  resume();
  await flush();
  expect(f.sends).toEqual([]);
  expect(f.seats.get('a')!.turns.read().revision).toBe(0);
  await f.delivery.dispose();
});

it('releases a queued mandatory turn after a local pre-append guard exception', async () => {
  const f = fixture();
  let beginGuard!: () => void;
  f.setBeforeAppend(() => new Promise(resolve => { beginGuard = resolve; }));
  f.failGuard();
  await f.at(0);
  await f.at(3000);
  expect(beginGuard).toBeTypeOf('function');
  const turns = f.seats.get('a')!.turns;
  let ballot: 'accepted' | 'discarded' | 'unknown' | undefined;
  void turns.run({
    task: { kind: 'vote', nominator: 1, nominee: 2, isDead: false, canRaise: true, deadVoteAvailable: false },
    requestId: 'ballot', requestTask: 'vote', priority: 'mandatory', refresh: async () => {}, valid: () => true,
    generate: async (_, call) => ({ ...call, update: { strategy: { note: 'ballot' } }, answer: { kind: 'vote', raised: false, useDeadVote: false } }),
    write: async () => ({ gameId: 'g', playerId: 'a', operationId: 'ballot', accepted: true }), lookup: async () => 'unknown',
  }).then(outcome => { ballot = outcome; });
  beginGuard();
  await flush();
  expect(f.sends).toEqual([]);
  expect(f.completed).toMatchObject([{ kind: 'failed', task: { channel: 'public' } }]);
  expect(ballot).toBe('accepted');
  expect(turns.read()).toMatchObject({ revision: 1, state: { strategy: { note: 'ballot' } } });
  await f.delivery.dispose();
});

it('observes an accepted host push during disposal while the write acknowledgement is pending', async () => {
  const f = fixture();
  let published!: ChatEvent, finishWrite!: () => void;
  f.setAfterAppend(row => new Promise(resolve => { published = row; finishWrite = resolve; }));
  await f.at(0);
  await f.at(3000);
  expect(f.sends).toHaveLength(1);
  const drain = f.delivery.dispose();
  expect(f.completed).toEqual([]);
  const turns = f.seats.get('a')!.turns;
  expect(turns.read().revision).toBe(0);
  f.emit(published);
  await drain;
  finishWrite();
  await flush();
  expect(f.completed).toMatchObject([{ kind: 'speech-ready', receipt: f.sends[0]!.receipt }]);
  expect(turns.read().revision).toBe(1);
});

it.each(['story', 'guest', 'human'] as const)('binds a private reply to the actual human sender %s', async sender => {
  const f = fixture('nominations');
  f.emit(f.event('B 是好人吗？', sender, 'a'));
  await f.at(0); await f.at(2000);
  expect(f.scheduled).toHaveLength(1);
  expect(f.scheduled[0]).toMatchObject({ seat: 2, requestTask: 'human-private-chat',
    task: { channel: 'direct', trigger: 'reply', to: sender === 'human' ? 1 : { kind: sender === 'story' ? 'storyteller' : 'spectator', id: sender, name: sender } } });
  expect(f.sends[0]?.receipt).toMatchObject({ playerId: 'a', channel: 'direct', peerAccountId: sender });
  f.delivery.dispose();
});

it('replaces an unsent reply to the same private conversation when a newer message arrives', async () => {
  const f = fixture('nominations');
  f.emit(f.event('第一条。', 'human', 'a', 7));
  await f.at(0);
  f.emit(f.event('第二条。', 'human', 'a', 8));
  await f.at(1000);
  await f.at(3000);
  await f.at(5000);
  expect(f.scheduled).toHaveLength(2);
  expect(f.completed.map(item => item.kind)).toEqual(['cancelled', 'speech-ready']);
  expect(f.sends).toHaveLength(1);
  f.delivery.dispose();
});

it('rotates legal AI initiation pairs and classifies the reply by actual participants', async () => {
  const budget = createRoomAiBudget();
  const f = fixture('chat', budget);
  await f.at(0);
  await f.at(3000);
  await f.at(3001);
  await f.at(5001);
  const direct = () => f.scheduled.filter(row => row.task.channel === 'direct');
  expect(direct().map(({ playerId, task, requestTask }) => [playerId, task.trigger, requestTask])).toEqual([
    ['a', 'proactive', 'ai-private-chat'], ['b', 'reply', 'ai-private-chat'],
  ]);
  f.nextDay();
  await f.at(6000);
  expect(direct().at(-1)).toMatchObject({ playerId: 'b', task: { trigger: 'proactive', channel: 'direct', to: 2 } });
  f.delivery.dispose();
});

it('reserves one AI private conversation and two physical attempts per day', async () => {
  const budget = createRoomAiBudget();
  expect(budget.openWhisper(1, 'a', 'b', 'first')).toBe(true);
  expect(budget.openWhisper(1, 'b', 'c', 'other')).toBe(false);
  expect(budget.replyWhisper(1, 'b', 'a', 'response')).toBe(true);
  const fetch = vi.fn<ChatFetch>(async () => ({ ok: true, status: 200, json: async () => ({ choices: [{ message: { content: '{}' } }] }) }));
  const attempt = (actor: string, requestId: string) => requestChatCompletion({ baseUrl: 'https://unused.invalid',
    model: 'm', apiKey: 'fake', messages: [{ role: 'user', content: 'test' }], fetch,
    reserveAttempt: weight => budget.reserve(actor, 1, 'ai-private-chat', requestId, weight) });
  await attempt('a', 'first');
  await expect(attempt('c', 'response')).rejects.toThrow();
  await attempt('a', 'first');
  await expect(attempt('b', 'response')).rejects.toThrow();
  expect(fetch).toHaveBeenCalledTimes(2);
  expect(budget.statistics()).toMatchObject({ admitted: 2, denied: 2, aiWhisperDays: 1, aiWhisperAttempts: 2 });
  expect(budget.openWhisper(2, 'c', 'a', 'fresh')).toBe(true);
});

it('enforces optional concurrency, daily request count and token cap while reserving mandatory slots', () => {
  const weight = { estimatedInputTokens: 100, maxOutputTokens: 100 };
  const budget = createRoomAiBudget();
  const first = budget.reserve('a', 1, 'public-chat', 'first', weight);
  const second = budget.reserve('b', 1, 'public-chat', 'second', weight);
  expect(typeof first).toBe('function'); expect(typeof second).toBe('function');
  expect(budget.reserve('b', 1, 'public-chat', 'defense:fake', weight)).toBe(false);
  expect(typeof budget.reserve('a', 1, 'vote', 'vote', weight)).toBe('function');
  if (first) { first(); first(); }
  if (second) second();
  for (let i = 2; i < 30; i++) {
    const release = budget.reserve('a', 1, 'public-chat', String(i), weight);
    expect(typeof release).toBe('function');
    if (release) release();
  }
  expect(budget.reserve('a', 1, 'public-chat', '31', weight)).toBe(false);
  budget.registerRequiredPublic('a', 1, 'defense');
  expect(typeof budget.reserve('a', 1, 'public-chat', 'defense', weight)).toBe('function');
  expect(budget.reserve('a', 2, 'public-chat', 'heavy', { ...weight, estimatedInputTokens: 180_000 })).toBe(false);
  expect(typeof budget.reserve('a', 2, 'public-chat', 'normal', weight)).toBe('function');
});

it('queues mandatory attempts FIFO and removes an aborted waiter', async () => {
  const budget = createRoomAiBudget();
  const weight = { estimatedInputTokens: 1, maxOutputTokens: 1 };
  const active = Array.from({ length: 6 }, (_, i) => budget.reserve(String(i), 1, 'vote', 'v', weight));
  expect(active.every(value => typeof value === 'function')).toBe(true);
  const obsolete = new AbortController(), live = new AbortController();
  const first = budget.admit('a', 1, 'vote', 'first', weight, obsolete.signal);
  const second = budget.admit('b', 1, 'vote', 'second', weight, live.signal);
  const third = budget.admit('c', 1, 'vote', 'third', weight, live.signal);
  obsolete.abort();
  expect(await first).toBe(false);
  active[0]! && active[0]();
  const res = await second;
  expect(budget.statistics()).toMatchObject({ admitted: 7, queuedRequired: 3, cancelledWaiting: 1 });
  if (res) res();
  const next = await third;
  expect(typeof next).toBe('function');
});
