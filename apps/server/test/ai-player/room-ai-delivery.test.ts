import { expect, it, vi } from 'vitest';
import type { Application, ChatEvent, SeatChatReceipt } from '@ticktale/communication';
import { requestChatCompletion, type ChatFetch } from '@ticktale/llm';
import { createInitialPlayerState, type LlmPlayer, type PlayerSelf } from '@ticktale/llm/player';
import { RoomError } from '@ticktale/room';
import type { GameDto, SnapshotDto } from '@ticktale/protocol';
import { playerTiming } from '../../src/application/ai-player/runtime/player-timing.js';
import { createRoomAiBudget } from '../../src/application/ai-player/runtime/room-ai-budget.js';
import { createRoomAiDelivery, type RoomSpeechSeat } from '../../src/application/ai-player/runtime/room-ai-delivery.js';
import { createSeatTurns } from '../../src/application/ai-player/runtime/room-ai-turns.js';
import type { SpeechCompletion, SpeechScheduled } from '../../src/application/ai-player/runtime/speech-types.js';

const flush = () => new Promise<void>(resolve => setImmediate(resolve));
const member = (accountId: string, seat: number | null, ai?: true) => ({ accountId, displayName: accountId, seat, joinedAt: 0, ...(ai ? { ai } : {}) });
const defaultMembers = [member('human', 1), member('a', 2, true), member('b', 3, true), member('story', null), member('guest', null)];
type WindowFlags = Partial<Pick<GameDto, 'busy' | 'pendingDeclaration' | 'pendingDeclarationReview' | 'evilChat'>>;
function fixture(stage = 'chat', budget = createRoomAiBudget({ ...playerTiming, directConversationsPerDay: 0 }), members = defaultMembers) {
  let clock = 0, day = 1, seq = 1, pastNominations = 0, closed = false, nomination: { nominator: number; nominee: number } | undefined;
  let roster = members;
  let windowFlags: WindowFlags = {}, appendFlags: Partial<GameDto> = {};
  let beforeAppend = async (): Promise<void> => {};
  let afterAppend = async (row: ChatEvent): Promise<void> => { emit(row); };
  let checkingGuard = false, guardError = false;
  const sends: { body: string; receipt: SeatChatReceipt }[] = [];
  const scheduled: SpeechScheduled[] = [];
  const completed: SpeechCompletion[] = [];
  const spoke = vi.fn<LlmPlayer['speak']>(async (_, __, call) => ({ ...call, answer: { say: ['我退水，还是刚才那句话。'] }, update: { strategy: { note: '更新' } } }));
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
          await afterAppend({ ...event(body, actor.id, peer, receipt.seq), receipt,
            ...(route.channel === 'evil' ? { channel: 'evil', entry: { ...event(body, actor.id, undefined, receipt.seq).entry, group: 'evil' } } : {}) });
          return receipt;
        },
        lookup: async () => receipt,
      };
    },
  };
  for (const row of members.filter(row => row.ai)) {
    const seat = row.seat!;
    const snapshot = () => ({ room: { status: closed ? 'closed' : 'playing', members: roster, storyteller: { kind: 'human', accountId: 'story' } },
      setup: { times: { vote: 5 } }, game: { id: 'g', lifecycle: 'running', dayNumber: day, phase: 'day', dayStage: stage, self: { seat },
        journalHead: 0, phaseDeadline: 800_000, nominations: Array(pastNominations), pendingNomination: nomination, ...windowFlags } }) as unknown as SnapshotDto;
    const self: PlayerSelf = { seat, name: row.displayName, role: null, alignment: null, alive: true, day: 1, phase: 'day',
      table: members.flatMap(entry => entry.seat === null ? [] : [{ seat: entry.seat, name: entry.displayName, alive: true }]) };
    seats.set(row.accountId, { actor: { id: row.accountId, displayName: row.displayName }, snapshot,
      revision: () => {
        if (checkingGuard && guardError) throw Error('seat facts unavailable during append');
        return 'facts';
      },
      facts: () => ({ revision: 'facts', self, information: [], actions: [], log: [] }),
      refresh: async () => {}, speak: spoke,
      turns: createSeatTurns({ gameId: 'g', playerId: row.accountId, scope: { seats: self.table.map(row => row.seat), roleIds: ['imp'] },
        now: () => clock, initialState: createInitialPlayerState([1, seat === 2 ? 3 : 2], { cardId: 'pink-elf' }) }) });
  }
  const delivery = createRoomAiDelivery({ application, roomId: 'room', gameId: 'g', seats, budget,
    now: () => clock, random: () => 0, onSchedule: item => scheduled.push(item), onComplete: item => completed.push(item) });
  const at = async (time: number) => { clock = time; delivery.tick(); await flush(); };
  return { delivery, emit: (row: ChatEvent) => { seq = Math.max(seq, row.entry.seq + 1); emit(row); }, event, at, sends, scheduled, completed, spoke, seats,
    leave: (id: string) => { roster = roster.filter(row => row.accountId !== id); },
    setStage: (value: string) => { stage = value; },
    closeRoom: () => { closed = true; },
    finishNomination: () => { pastNominations++; nomination = undefined; },
    setNomination: (nominee: number, nominator = 1) => { nomination = { nominator, nominee }; },
    setWindowFlags: (flags: WindowFlags) => { windowFlags = flags; },
    setAppendFlags: (flags: Partial<GameDto>) => { appendFlags = flags; },
    setBeforeAppend: (hook: typeof beforeAppend) => { beforeAppend = hook; },
    setAfterAppend: (hook: typeof afterAppend) => { afterAppend = hook; },
    failGuard: () => { guardError = true; },
    nextDay: () => { day++; },
  };
}

it('replies to human evil-group messages in the same group without waking public speech or looping on AI replies', async () => {
  const f = fixture('nominations');
  f.setWindowFlags({ evilChat: { members: [{ accountId: 'human', displayName: 'human' }, { accountId: 'a', displayName: 'a' }] } });
  const event: ChatEvent = { ...f.event('群内计划'), channel: 'evil', recipients: ['human', 'a', 'story'],
    entry: { ...f.event('群内计划').entry, group: 'evil' } };
  f.emit(event);
  await f.at(2000); await f.at(4000); await f.at(28_000);
  expect(f.sends.map(row => [row.receipt.playerId, row.receipt.channel])).toEqual([['a', 'evil']]);
  expect(f.spoke.mock.calls[0]?.[1]).toMatchObject({ kind: 'speech', channel: 'evil', trigger: 'reply' });
  expect(f.scheduled.every(row => row.task.channel === 'evil')).toBe(true);
  await f.delivery.dispose();
});

it('debounces human lines, wakes named listeners in order and keeps routing metadata outside the model context', async () => {
  const f = fixture('nominations');
  f.emit(f.event('3号，', 'human', undefined, 1));
  await f.at(1000);
  f.emit(f.event('还有2号', 'human', undefined, 2));
  await f.at(2749);
  expect(f.scheduled).toEqual([]);
  await f.at(2750);
  expect(f.scheduled.map(row => row.seat)).toEqual([3]);
  await f.at(4550); await f.at(4551); await f.at(7750);
  expect(f.scheduled.map(row => row.seat)).toEqual([3, 2]);
  expect(f.sends.map(row => row.body)).toEqual(['我退水，还是刚才那句话。', '我退水，还是刚才那句话。']);
  const [context, task] = f.spoke.mock.calls[0]!;
  expect(task).toEqual({ kind: 'speech', channel: 'public', trigger: 'proactive' });
  expect(Object.keys(context).sort()).toEqual(['actions', 'information', 'log', 'memory', 'persona', 'self', 'strategy']);
  await f.delivery.dispose();
});

it('honors audience and bypasses a named seat cooldown and continuous typing at the burst cap', async () => {
  const f = fixture('nominations');
  f.emit(f.event('3号', 'human', undefined, 20));
  await f.at(2000); await f.at(3800);
  expect(f.sends.map(row => row.receipt.playerId)).toEqual(['b']);
  f.emit({ ...f.event('2、3号', 'human', undefined, 22), recipients: ['b'] });
  f.delivery.noteHumanTyping('human');
  await f.at(7300);
  f.delivery.noteHumanTyping('human');
  await f.at(8299);
  expect(f.spoke).toHaveBeenCalledTimes(1);
  await f.at(8300); await f.at(10100);
  expect(f.sends.map(row => row.receipt.playerId)).toEqual(['b', 'b']);
  await f.delivery.dispose();
});

it('starts both hot and cold generations before either provider resolves', async () => {
  const f = fixture('nominations');
  f.emit(f.event('3号', 'human', undefined, 20));
  await f.at(2000); await f.at(3800);
  const resumes: (() => void)[] = [];
  f.spoke.mockImplementation((_, __, call) => new Promise(resolve => resumes.push(() => resolve({
    ...call, answer: { silent: true }, update: {} }))));
  f.emit(f.event('还想听听大家的想法', 'human', undefined, 22));
  await f.at(5550);
  expect(f.spoke.mock.calls.slice(1).map(call => call[2].playerId)).toEqual(['b', 'a']);
  resumes.forEach(resume => resume());
  await flush(); await f.delivery.dispose();
});

it.each(['speech', 'silent', 'failure'])('schedules prosecution then defense once after %s from the nominator', async mode => {
  const f = fixture('debate');
  f.setNomination(3, 2);
  if (mode === 'silent') f.spoke.mockImplementationOnce(async (_, __, call) => ({ ...call, answer: { silent: true }, update: {} }));
  if (mode === 'failure') f.spoke.mockRejectedValueOnce(Error('offline'));
  await f.at(0); await f.at(500); await f.at(501); await f.at(2000); await f.at(2500); await f.at(9000);
  expect(f.scheduled.map(({ seat, task }) => [seat, task.trigger])).toEqual([[2, 'prosecute'], [3, 'defense']]);
  await f.delivery.dispose();
});

it('suppresses the reverse AI wake, keeps the other mention and breathes after two complete groups', async () => {
  const f = fixture('nominations', undefined, [...defaultMembers, member('c', 4, true)]);
  f.spoke.mockImplementation(async (_, __, call) => ({ ...call, update: {},
    answer: { say: ['原话一', '原话二'], mentions: call.playerId === 'a' ? [3] : [2, 4] } }));
  f.emit(f.event('2号', 'human', undefined, 20));
  for (const t of [2000, 3800, 5235, 5236, 8435, 9870, 9871, 21_869]) await f.at(t);
  expect(f.scheduled.map(row => [row.playerId, row.task.trigger])).toEqual([['a', 'proactive'], ['b', 'proactive']]);
  expect(f.sends.map(row => row.body)).toEqual(['原话一', '原话二', '原话一', '原话二']);
  await f.at(21_870);
  expect(f.scheduled.map(row => row.playerId)).toEqual(['a', 'b', 'c']);
  await f.at(23_670); await f.at(25_105); await f.at(25_106);
  expect(f.scheduled.filter(row => row.opportunityId === JSON.stringify(['public', 24])).map(row => row.playerId)).toEqual(['c']);
  await f.delivery.dispose();
});

it.each(['immediate', 'late', 'late after phase change'] as const)('routes one wake with the final seq and time for %s tail metadata', async mode => {
  const f = fixture('nominations');
  const events: ChatEvent[] = [];
  f.setAfterAppend(async row => {
    events.push(row);
    if (mode === 'immediate' || events.length === 1) f.emit(row);
  });
  f.spoke.mockImplementationOnce(async (_, __, call) => ({
    ...call, answer: { say: ['首泡', '尾泡'], mentions: [3] }, update: {} }));
  f.emit(f.event('2号', 'human', undefined, 20));
  await f.at(2000); await f.at(3800); await f.at(5190);
  if (mode !== 'immediate') {
    f.emit(events[0]!);
    const missing = mode === 'late'
      ? [...f.seats.values()].map(seat => vi.spyOn(seat, 'snapshot').mockReturnValue(undefined)) : [];
    if (mode === 'late after phase change') f.setStage('accepting');
    await f.at(5191);
    expect(f.scheduled).toHaveLength(1);
    missing.forEach(cache => cache.mockRestore());
    f.setStage('nominations');
    f.emit(events[1]!);
  }
  f.emit(events[1]!); f.emit(events[0]!);
  await f.at(5192);
  if (mode === 'late after phase change') {
    expect(f.scheduled).toHaveLength(1);
    await f.delivery.dispose();
    return;
  }
  expect(f.scheduled).toHaveLength(2);
  expect(f.scheduled[1]).toMatchObject({
    opportunityId: JSON.stringify(['public', 22]), playerId: 'b',
    deadlineAt: (mode === 'immediate' ? 5190 : 5191) + 28_000,
  });
  await f.delivery.dispose();
});

it('routes a delayed tail on recovery when only the sender snapshot was missing during observation', async () => {
  const f = fixture('nominations');
  let tail!: ChatEvent;
  f.setAfterAppend(async row => {
    if (row.receipt!.operationId.endsWith('.2')) tail = row;
    else f.emit(row);
  });
  f.spoke.mockImplementationOnce(async (_, __, call) => ({
    ...call, answer: { say: ['首泡', '尾泡'], mentions: [3] }, update: {} }));
  f.emit(f.event('2号', 'human', undefined, 20));
  await f.at(2000); await f.at(3800); await f.at(5190);
  const missing = vi.spyOn(f.seats.get('a')!, 'snapshot').mockReturnValue(undefined);
  f.emit(tail);
  await f.at(5191);
  expect(f.scheduled).toHaveLength(1);
  missing.mockRestore();
  await f.at(5192);
  expect(f.scheduled).toHaveLength(2);
  expect(f.scheduled[1]).toMatchObject({ opportunityId: JSON.stringify(['public', 22]), deadlineAt: 33_190, playerId: 'b' });
  await f.delivery.dispose();
});

it.each(['same phase', 'different phase', 'just before expiry', 'expired', 'no authorized listener'] as const)(
  'handles a tail subscription received once during a complete snapshot outage (%s)', async recovery => {
    const f = fixture('nominations');
    let tail!: ChatEvent;
    f.setAfterAppend(async row => {
      if (row.receipt!.operationId.endsWith('.2')) tail = row;
      else f.emit(row);
    });
    f.spoke.mockImplementationOnce(async (_, __, call) => ({
      ...call, answer: { say: ['首泡', '尾泡'], mentions: [3] }, update: {} }));
    f.emit(f.event('2号', 'human', undefined, 20));
    await f.at(2000); await f.at(3800); await f.at(5190);
    expect(f.completed).toMatchObject([{ lastSeq: 22 }]);

    const missing = [...f.seats.values()].map(seat => vi.spyOn(seat, 'snapshot').mockReturnValue(undefined));
    await f.at(5200);
    f.emit({ ...tail, recipients: recovery === 'no authorized listener' ? ['a'] : ['b'] });
    missing[0]!.mockRestore();
    await f.at(5201);
    expect(f.scheduled).toHaveLength(1);
    missing[1]!.mockRestore();
    if (recovery === 'different phase') f.setStage('accepting');
    const restoredAt = recovery === 'expired' ? 33_200 : recovery === 'just before expiry' ? 33_199 : 5300;
    await f.at(restoredAt);
    f.setStage('nominations');
    await f.at(restoredAt + 1);

    if (recovery === 'same phase' || recovery === 'just before expiry') {
      expect(f.scheduled.slice(1)).toMatchObject([{
        opportunityId: JSON.stringify(['public', 22]), deadlineAt: 33_200, playerId: 'b',
      }]);
    } else expect(f.scheduled).toHaveLength(1);
    await f.delivery.dispose();
  },
);

it('routes late first-bubble metadata once after acknowledgement when the public phase still matches', async () => {
  const f = fixture('nominations');
  let published!: ChatEvent;
  f.setAfterAppend(async row => { published = row; });
  f.spoke.mockImplementationOnce(async (_, __, call) => ({
    ...call, answer: { say: ['没有座号的原话'], mentions: [3] }, update: {} }));
  f.emit(f.event('2号', 'human', undefined, 20));
  await f.at(2000); await f.at(3800);
  expect(f.completed).toHaveLength(1);
  f.emit(published); f.emit(published);
  await f.at(3801);
  expect(f.scheduled.map(row => row.playerId)).toEqual(['a', 'b']);
  await f.delivery.dispose();
});

it('lets a fresh human question interrupt the breathing window and resets the previous AI wake pair', async () => {
  const f = fixture('nominations');
  f.spoke.mockImplementation(async (_, __, call) => ({ ...call, update: {},
    answer: { say: ['说完了'], mentions: [call.playerId === 'a' ? 3 : 2] } }));
  f.emit(f.event('2号', 'human', undefined, 20));
  for (const t of [2000, 3800, 3801, 7000]) await f.at(t);
  expect(f.sends).toHaveLength(2);
  f.emit(f.event('3号请再说说', 'human', undefined, 25));
  await f.at(8750); await f.at(10_550); await f.at(10_551);
  expect(f.sends.map(row => row.receipt.playerId)).toEqual(['a', 'b', 'b']);
  expect(f.scheduled.map(row => row.playerId)).toEqual(['a', 'b', 'b', 'a']);
  await f.at(19_799);
  expect(f.sends).toHaveLength(3);
  await f.at(19_800);
  expect(f.sends.map(row => row.receipt.playerId)).toEqual(['a', 'b', 'b', 'a']);
  await f.delivery.dispose();
});

it.each([false, true])('suppresses an immediate return wake until the phase changes (change=%s)', async changePhase => {
  const f = fixture('nominations');
  f.spoke.mockImplementation(async (_, __, call) => ({ ...call, update: {},
    answer: { say: ['请继续'], mentions: [2] } }));
  f.emit(f.event('开始', 'a', undefined, 20));
  await f.at(0); await f.at(1800);
  expect(f.sends.map(row => row.receipt.playerId)).toEqual(['b']);
  if (changePhase) {
    f.setStage('accepting');
    await f.at(1801);
    f.setStage('nominations');
    f.emit(f.event('继续', 'b', undefined, 22));
  }
  await f.at(1802);
  expect(f.scheduled.map(row => row.playerId)).toEqual(changePhase ? ['b', 'a'] : ['b']);
  await f.delivery.dispose();
});

it('excludes the reverse AI wake even when the reply anchors the previous speaker’s role', async () => {
  const f = fixture('nominations', undefined, [...defaultMembers, member('c', 4, true)]);
  const a = f.seats.get('a')!;
  const facts = a.facts();
  vi.spyOn(a, 'facts').mockReturnValue({ ...facts, self: { ...facts.self, role: 'empath' } });
  f.spoke.mockImplementationOnce(async (_, __, call) => ({ ...call, answer: { say: ['共情者怎么看？'] }, update: {} }));
  f.emit(f.event('开始', 'a', undefined, 20));
  for (const t of [0, 1800, 1801]) await f.at(t);
  expect(f.completed.map(row => [row.playerId, row.kind])).toEqual([['b', 'speech-ready']]);
  expect(f.scheduled.map(row => row.playerId)).toEqual(['b']);
  await f.delivery.dispose();
});

it.each([1, 2])('keeps both AI wake pairs when an earlier completed group mentioning seat %i arrives late', async earlierTarget => {
  const f = fixture('nominations', undefined, [...defaultMembers, member('c', 4, true)]);
  let delayed!: ChatEvent;
  f.setAfterAppend(async row => {
    if (row.entry.sender.accountId === 'b') delayed = row;
    else f.emit(row);
  });
  f.spoke.mockImplementation(async (_, __, call) => ({ ...call, update: {},
    answer: { say: ['请继续'], mentions: call.playerId === 'a' ? [3, 4] : [call.playerId === 'b' ? earlierTarget : 2] } }));
  f.emit(f.event('2号', 'human', undefined, 20));
  for (const t of [1750, 3550, 3551, 6750, 18750]) await f.at(t);
  expect(f.scheduled.map(row => row.playerId)).toEqual(['a', 'b', 'c']);
  expect(delayed.entry.seq).toBe(22);
  f.emit(delayed);
  for (const t of [18751, 20550, 20551]) await f.at(t);
  expect(f.completed.map(row => [row.playerId, row.kind])).toEqual([['a', 'speech-ready'], ['b', 'speech-ready'], ['c', 'speech-ready']]);
  expect(f.scheduled.map(row => row.playerId)).toEqual(['a', 'b', 'c']);
  await f.delivery.dispose();
});

it.each([false, true])('keeps the AI pair when an earlier human event arrives late (replay=%s)', async replay => {
  const f = fixture('nominations');
  f.spoke.mockImplementation(async (_, __, call) => ({ ...call, update: {}, answer: { say: ['轮到你'], mentions: [2] } }));
  f.emit(f.event('开始', 'a', undefined, 20));
  await f.at(0);
  if (replay) f.emit(f.event('1号', 'human', undefined, 19));
  for (const t of [1750, 2000, 2001]) await f.at(t);
  expect(f.sends.map(row => row.receipt.playerId)).toEqual(['b']);
  expect(f.scheduled.map(row => row.playerId)).toEqual(['b']);
  await f.delivery.dispose();
});

it('routes a late human mention while retaining the breathing window from a newer AI group', async () => {
  const f = fixture('nominations', undefined, [...defaultMembers, member('c', 4, true)]);
  f.spoke.mockImplementation(async (_, __, call) => ({ ...call, update: {},
    answer: { say: ['请继续'], mentions: call.playerId === 'a' ? [3] : [4] } }));
  f.emit(f.event('2号', 'human', undefined, 16));
  await f.at(1750); await f.at(3550); await f.at(3551);
  // The public journal can also contain events outside this AI's audience.
  f.emit({ ...f.event('记入日志', 'guest', undefined, 19), recipients: [] });
  await f.at(6750);
  expect(f.sends.map(row => row.receipt.seq)).toEqual([17, 20]);
  f.spoke.mockImplementationOnce(async (_, __, call) => ({ ...call, update: {}, answer: { silent: true } }));
  f.emit(f.event('2号', 'human', undefined, 18));
  await f.at(6751);
  expect(f.scheduled.map(row => row.playerId)).toEqual(['a', 'b']);
  await f.at(8500); await f.at(18749);
  expect(f.scheduled.map(row => row.playerId)).toEqual(['a', 'b', 'a']);
  await f.at(18750); await f.at(20550); await f.at(20551);
  expect(f.scheduled.filter(row => row.opportunityId === JSON.stringify(['public', 18])).map(row => row.playerId)).toEqual(['a']);
  expect(f.scheduled.filter(row => row.opportunityId === JSON.stringify(['public', 20])).map(row => row.playerId)).toEqual(['c']);
  await f.delivery.dispose();
});

it('starts a debounced wake at the cap even when the human just added another short line', async () => {
  const f = fixture('nominations');
  f.emit(f.event('2号', 'human', undefined, 1));
  for (const [index, t] of [1500, 3000, 4400].entries()) {
    await f.at(t);
    f.emit(f.event('继续', 'human', undefined, index + 2));
  }
  await f.at(4500);
  expect(f.spoke.mock.calls.map(call => call[2].playerId)).toEqual(['a']);
  await f.delivery.dispose();
});

it('retries a definitively throttled tail using its original operation ID and no second state update', async () => {
  const f = fixture();
  f.spoke.mockImplementationOnce(async (_, __, call) => ({ ...call, answer: { say: ['一', '二'] }, update: {} }));
  await f.at(0); await f.at(1500);
  let firstTry = true;
  f.setBeforeAppend(async () => {
    if (firstTry) { firstTry = false; throw new RoomError('rate-limited', 'chat is too frequent'); }
  });
  await f.at(2845);
  expect(f.sends.map(row => row.body)).toEqual(['一']);
  await f.at(4190);
  expect(f.sends.map(row => row.body)).toEqual(['一', '二']);
  expect(f.seats.get('a')!.turns.read().revision).toBe(1);
  await f.delivery.dispose();
});

it.each(['closure', 'day'])('stops a suspended tail at the actual append boundary after %s', async reason => {
  const f = fixture();
  f.spoke.mockImplementationOnce(async (_, __, call) => ({ ...call, answer: { say: ['一', '二'] }, update: {} }));
  await f.at(0); await f.at(1500);
  let resume!: () => void;
  f.setBeforeAppend(() => new Promise(resolve => { resume = resolve; }));
  await f.at(2845);
  if (reason === 'closure') f.closeRoom();
  else f.nextDay();
  resume();
  await flush();
  expect(f.sends.map(row => row.body)).toEqual(['一']);
  expect(f.seats.get('a')!.turns.read().revision).toBe(1);
  expect(f.completed).toHaveLength(1);
  await f.delivery.dispose();
});

it('closes the direct burst when its recipient leaves between bubbles', async () => {
  const f = fixture('nominations');
  f.spoke.mockImplementationOnce(async (_, __, call) => ({ ...call, answer: { say: ['私聊一', '私聊二'] }, update: {} }));
  f.emit(f.event('私下说', 'human', 'a'));
  await f.at(0); await f.at(2000);
  f.leave('human');
  await f.at(3435);
  expect(f.sends.map(row => [row.body, row.receipt.peerAccountId])).toEqual([['私聊一', 'human']]);
  expect(f.seats.get('a')!.turns.read().revision).toBe(1);
  await f.delivery.dispose();
});

it.each(['day', 'night'] as const)('checks the live %s window before appending a tail after a cache miss', async phase => {
  const f = fixture();
  f.spoke.mockImplementationOnce(async (_, __, call) => ({ ...call, answer: { say: ['首泡', '尾泡'] }, update: {} }));
  await f.at(0); await f.at(1500);
  const seat = f.seats.get('a')!;
  const live = seat.snapshot;
  let missing = true;
  const cached = vi.spyOn(seat, 'snapshot').mockImplementation(() => missing ? undefined : live());
  // Room membership and phase at the append boundary are still authoritative.
  f.setBeforeAppend(async () => { missing = false; });
  f.setAppendFlags({ phase });
  await f.at(2890);
  missing = false;
  await f.at(2891);
  expect(f.sends.map(row => row.body)).toEqual(phase === 'day' ? ['首泡', '尾泡'] : ['首泡']);
  expect(new Set(f.sends.map(row => row.receipt.operationId)).size).toBe(f.sends.length);
  expect(seat.turns.read().revision).toBe(1);
  cached.mockRestore();
  await f.delivery.dispose();
});

it('finishes an accepted court group across the same nomination entering its public vote window', async () => {
  const f = fixture('debate');
  f.setNomination(3, 2);
  f.spoke.mockImplementationOnce(async (_, __, call) => ({ ...call, answer: { say: ['理由一', '理由二'] }, update: {} }));
  await f.at(0); await f.at(1000);
  f.setStage('vote');
  await f.at(2435);
  expect(f.sends.map(row => row.body)).toEqual(['理由一', '理由二']);
  expect(f.seats.get('a')!.turns.read().revision).toBe(1);
  await f.delivery.dispose();
});

it('gives a repeated same-pair nomination a fresh prosecution and defense', async () => {
  const f = fixture('debate');
  f.setNomination(3, 2);
  for (const t of [0, 1000, 1001, 4200]) await f.at(t);
  f.finishNomination();
  f.setNomination(3, 2);
  for (const t of [4201, 7400, 7401, 10600]) await f.at(t);
  expect(f.scheduled.map(row => row.task.trigger)).toEqual(['prosecute', 'defense', 'prosecute', 'defense']);
  expect(f.sends.map(row => row.receipt.playerId)).toEqual(['a', 'b', 'a', 'b']);
  expect(new Set(f.scheduled.map(row => row.requestId)).size).toBe(4);
  await f.delivery.dispose();
});

it('caps autonomous speech at eight accepted groups per day and reopens on the next day', async () => {
  const f = fixture();
  for (let t = 0; t <= 140_000; t += 500) await f.at(t);
  expect(f.sends).toHaveLength(8);
  f.nextDay();
  for (let t = 141_000; t <= 145_000; t += 500) await f.at(t);
  expect(f.sends).toHaveLength(9);
  await f.delivery.dispose();
});

it('answers a new human seat mention after the two court beats have finished', async () => {
  const f = fixture('debate');
  f.setNomination(3, 2);
  for (const t of [0, 1000, 1001, 4200]) await f.at(t);
  f.emit(f.event('2号能再讲一句吗？', 'human', undefined, 10));
  await f.at(5950); await f.at(7750);
  expect(f.scheduled.map(row => [row.task.trigger, row.playerId])).toEqual([
    ['prosecute', 'a'], ['defense', 'b'], ['proactive', 'a'],
  ]);
  await f.delivery.dispose();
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
  expect(f.scheduled).toMatchObject([{ seat: 2, task: { trigger: 'opening' }, deadlineAt: 33_000 }]);
  f.delivery.dispose();
});

it('keeps rotating ambient opportunities when every candidate stays silent', async () => {
  const f = fixture();
  f.spoke.mockImplementation(async (_, __, call) => ({ ...call, answer: { silent: true }, update: {} }));
  for (let t = 0; t < 18; t++) await f.at(t);
  expect(f.scheduled.map(row => row.seat)).toEqual(Array.from({ length: 18 }, (_, i) => i % 2 ? 3 : 2));
  expect(new Set(f.scheduled.map(row => row.requestId)).size).toBe(18);
  expect(f.completed.every(row => row.kind === 'silent')).toBe(true);
  await f.delivery.dispose();
});

it.each(['silent', 'failed'] as const)('rotates seats still waiting to speak when the opener is %s', async outcome => {
  const f = fixture('chat', undefined, [...defaultMembers, member('c', 4, true)]);
  // Drive ambient selection without introducing wakes from the completed group.
  f.setAfterAppend(async () => {});
  f.spoke.mockImplementation(async (_, __, call) => {
    if (call.playerId === 'a' && outcome === 'failed') throw Error('offline');
    return { ...call, answer: call.playerId === 'b' ? { say: ['公开结论。'] } : { silent: true }, update: {} };
  });
  const [gap] = playerTiming.ambientGapMs;
  const returnAt = 2 * gap + 1801;
  for (const t of [0, gap, gap + 1800, returnAt - 1, returnAt, returnAt + (outcome === 'failed' ? gap : 1)]) await f.at(t);
  expect(f.scheduled.map(row => row.playerId)).toEqual(['a', 'b', 'c', 'a', 'c']);
  expect(f.completed.map(row => [row.playerId, row.kind])).toEqual([
    ['a', outcome], ['b', 'speech-ready'], ['c', 'silent'], ['a', outcome], ['c', 'silent'],
  ]);
  await f.delivery.dispose();
});

it('clears the spoken seats on the next day while keeping the public attempt order', async () => {
  const f = fixture();
  f.setAfterAppend(async () => {});
  f.spoke.mockImplementationOnce(async (_, __, call) => ({ ...call, answer: { silent: true }, update: {} }));
  f.spoke.mockImplementationOnce(async (_, __, call) => ({ ...call, answer: { say: ['公开结论。'] }, update: {} }));
  f.spoke.mockImplementationOnce(async (_, __, call) => ({ ...call, answer: { silent: true }, update: {} }));
  const [gap] = playerTiming.ambientGapMs;
  for (const t of [0, 1, 1801, 1801 + gap]) await f.at(t);
  expect(f.completed.map(row => [row.playerId, row.kind])).toEqual([
    ['a', 'silent'], ['b', 'speech-ready'], ['a', 'silent'],
  ]);
  f.nextDay();
  await f.at(1802 + gap);
  expect(f.scheduled.map(row => row.playerId)).toEqual(['a', 'b', 'a', 'b']);
  await f.delivery.dispose();
});

it('keeps a seat eligible on the next day after its old public write completes late', async () => {
  const f = fixture();
  let acknowledge!: () => void;
  f.setAfterAppend(() => new Promise(resolve => { acknowledge = resolve; }));
  await f.at(0);
  await f.at(1500);
  expect(f.sends).toHaveLength(1);
  expect(f.completed).toEqual([]);

  f.nextDay();
  f.setStage('nominations');
  await f.at(1501);
  acknowledge();
  await flush();
  expect(f.completed).toMatchObject([{ playerId: 'a', kind: 'speech-ready' }]);
  f.spoke.mockImplementationOnce(async (_, __, call) => ({ ...call, answer: { silent: true }, update: {} }));
  f.emit(f.event('3号请先说。'));
  await f.at(3251);
  expect(f.completed.at(-1)).toMatchObject({ playerId: 'b', kind: 'silent' });

  f.setStage('chat');
  await f.at(1501 + playerTiming.ambientGapMs[0]);
  expect(f.scheduled.map(row => row.playerId)).toEqual(['a', 'b', 'a']);
  await f.delivery.dispose();
});

it.each(['direct', 'evil'] as const)('keeps a %s reply speaker eligible for the public opener', async channel => {
  const f = fixture('nominations');
  if (channel === 'direct') f.emit(f.event('私下说。', 'human', 'a'));
  else {
    f.setWindowFlags({ evilChat: { members: [{ accountId: 'human', displayName: 'human' }, { accountId: 'a', displayName: 'a' }] } });
    const event = f.event('群内计划。');
    f.emit({ ...event, channel: 'evil', recipients: ['human', 'a', 'story'], entry: { ...event.entry, group: 'evil' } });
  }
  await f.at(2000);
  await f.at(4000);
  expect(f.completed).toMatchObject([{ playerId: 'a', kind: 'speech-ready', task: { channel } }]);
  f.setStage('chat');
  await f.at(4001);
  expect(f.scheduled.at(-1)).toMatchObject({ playerId: 'a', task: { channel: 'public', trigger: 'opening' } });
  await f.delivery.dispose();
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
