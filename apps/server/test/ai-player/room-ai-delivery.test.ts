import { describe, expect, it, vi } from 'vitest';
import type { Application, ChatEvent, SeatChatReceipt } from '@ticktale/communication';
import { requestChatCompletion, type ChatFetch } from '@ticktale/llm';
import { createInitialPlayerState, type LlmPlayer, type SelfAnchor } from '@ticktale/llm/player';
import { RoomError } from '@ticktale/room';
import type { GameDto, SnapshotDto } from '@ticktale/protocol';
import { fixtureTiming } from './scheduling-test-timing.js';
import { playerTiming as baseTiming, resolveRoomPlayerTiming } from '../../src/application/ai-player/runtime/player-timing.js';
import { createRoomAiBudget } from '../../src/application/ai-player/runtime/room-ai-budget.js';
import { createRoomAiDelivery, type RoomSpeechSeat } from '../../src/application/ai-player/runtime/room-ai-delivery.js';
import { createSeatTurns } from '../../src/application/ai-player/runtime/room-ai-turns.js';
import type { SpeechCompletion, SpeechScheduled } from '../../src/application/ai-player/runtime/speech-types.js';
import type { AiTurnAuditEvent, TurnObserver } from '../../src/application/ai-player/runtime/turn-audit.js';

const flush = () => new Promise<void>(resolve => setImmediate(resolve));
const member = (accountId: string, seat: number | null, ai?: true) => ({ accountId, displayName: accountId, seat, joinedAt: 0, ...(ai ? { ai } : {}) });
const defaultMembers = [member('human', 1), member('a', 2, true), member('b', 3, true), member('story', null), member('guest', null)];
const ambientOnlyTiming = { ...fixtureTiming, laterDayOpeningSeats: 0 };
type WindowFlags = Partial<Pick<GameDto, 'busy' | 'pendingDeclaration' | 'pendingDeclarationReview' | 'evilChat' | 'executionResolved' | 'executedToday' | 'voting' | 'phaseDeadline' | 'journalHead' | 'dawn'>>;
function fixture(stage = 'chat', budget = createRoomAiBudget({ ...fixtureTiming, directConversationsPerDay: 0 }), members = defaultMembers,
  { random = () => 0, timing = fixtureTiming, isNominationActive, onSpeechTrace }: {
    random?: () => number; timing?: typeof fixtureTiming; isNominationActive?: () => boolean; onSpeechTrace?: TurnObserver;
  } = {}) {
  let clock = 0, day = 1, seq = 1, pastNominations = 0, closed = false, nomination: { nominator: number; nominee: number } | undefined;
  let roster = members;
  const dead = new Set<string>();
  const snapshotDays = new Map<string, number>();
  let windowFlags: WindowFlags = {}, appendFlags: Partial<GameDto> = {};
  let beforeAppend = async (): Promise<void> => {};
  let afterAppend = async (row: ChatEvent): Promise<void> => { emit(row); };
  let guardError = false, lookupAvailable = true;
  const sends: { body: string; receipt: SeatChatReceipt }[] = [];
  const scheduled: SpeechScheduled[] = [];
  const completed: SpeechCompletion[] = [];
  const onFailure = vi.fn();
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
          const live = { ...seats.get(actor.id)!.snapshot()!.game!, ...appendFlags };
          if (guardError) Object.defineProperty(live, 'lifecycle', { get() { throw Error('live game unavailable during append'); } });
          if (!guard(live)) throw Error('cannot send');
          receipt = { gameId: operation.gameId, playerId: actor.id, operationId: operation.operationId, accepted: true,
            ...route, entryId: String(seq), seq: seq++ };
          sends.push({ body, receipt });
          await afterAppend({ ...event(body, actor.id, peer, receipt.seq), receipt,
            ...(route.channel === 'evil' ? { channel: 'evil', entry: { ...event(body, actor.id, undefined, receipt.seq).entry, group: 'evil' } } : {}) });
          return receipt;
        },
        lookup: async () => lookupAvailable ? receipt : undefined,
      };
    },
  };
  for (const row of members.filter(row => row.ai)) {
    const seat = row.seat!;
    const snapshot = () => ({ room: { status: closed ? 'closed' : 'playing', members: roster, storyteller: { kind: 'human', accountId: 'story' } },
      setup: { times: { vote: 5 } }, game: { id: 'g', lifecycle: 'running', dayNumber: snapshotDays.get(row.accountId) ?? day, phase: 'day', dayStage: stage, self: { seat },
        players: roster.flatMap(member => member.seat === null ? [] : [{ seat: member.seat, alive: !dead.has(member.accountId) }]),
        journalHead: 0, phaseDeadline: 800_000, nominations: Array(pastNominations), pendingNomination: nomination, ...windowFlags } }) as unknown as SnapshotDto;
    const self: SelfAnchor = { seat, name: row.displayName, role: null, alignment: null, alive: true, deadVoteAvailable: true };
    const board = members.flatMap(entry => entry.seat === null ? [] : [{
      seat: entry.seat, name: entry.displayName, ...(entry.seat === seat ? { isSelf: true as const } : {}),
      alive: true, deadVoteUsed: false, nominatedToday: false, wasNominatedToday: false,
    }]);
    seats.set(row.accountId, { actor: { id: row.accountId, displayName: row.displayName }, snapshot,
      facts: () => ({ revision: 'facts', day: 1, phase: 'day', self, board, publicLedger: { days: [] }, publicChat: [], privateChat: [], information: [], actions: [] }),
      refresh: async () => {}, speak: spoke,
      turns: createSeatTurns({ gameId: 'g', playerId: row.accountId, scope: { seats: board.map(row => row.seat), selfSeat: seat, roleIds: ['imp'] },
        now: () => clock, initialState: createInitialPlayerState([1, seat === 2 ? 3 : 2], { cardId: 'pink-elf' }) }) });
  }
  const delivery = createRoomAiDelivery({ application, roomId: 'room', gameId: 'g', seats, budget, isNominationActive, onSpeechTrace,
    now: () => clock, random, timing, onFailure, onSchedule: item => scheduled.push(item), onComplete: item => completed.push(item) });
  const at = async (time: number) => { clock = time; delivery.tick(); await flush(); };
  return { delivery, onFailure, emit: (row: ChatEvent) => { seq = Math.max(seq, row.entry.seq + 1); emit(row); }, event, at, sends, scheduled, completed, spoke, seats,
    leave: (id: string) => { roster = roster.filter(row => row.accountId !== id); },
    setStage: (value: string) => { stage = value; },
    closeRoom: () => { closed = true; },
    finishNomination: () => { pastNominations++; nomination = undefined; },
    setNomination: (nominee: number, nominator = 1) => { nomination = { nominator, nominee }; },
    setWindowFlags: (flags: WindowFlags) => { windowFlags = flags; },
    setAppendFlags: (flags: Partial<GameDto>) => { appendFlags = flags; },
    setBeforeAppend: (hook: typeof beforeAppend) => { beforeAppend = hook; },
    setAfterAppend: (hook: typeof afterAppend) => { afterAppend = hook; },
    disableLookup: () => { lookupAvailable = false; },
    enableLookup: () => { lookupAvailable = true; },
    failGuard: () => { guardError = true; },
    markDead: (id: string) => { dead.add(id); },
    setClock: (value: number) => { clock = value; },
    setSnapshotDay: (id: string, value: number) => { snapshotDays.set(id, value); },
    nextDay: () => { day++; },
  };
}

it('stops requeuing optional speech below the learned window without blocking a short defense', async () => {
  const f = fixture('chat', undefined, [member('human', 1), member('a', 2, true)]);
  f.spoke.mockImplementationOnce(async (_, __, call) => {
    call.onSpeechWindow?.(12_000);
    return { ...call, answer: { silent: true }, update: {} };
  });
  try {
    f.setWindowFlags({ phaseDeadline: 20_000 });
    await f.at(0);
    await f.at(100);
    expect(f.spoke).toHaveBeenCalledOnce();
    f.emit(f.event('2号，你怎么看？'));
    await f.at(11_000);
    await f.at(14_000);
    await f.at(15_000);
    expect(f.spoke).toHaveBeenCalledOnce();
    f.setStage('debate');
    f.setNomination(2);
    await f.at(15_100);
    expect(f.spoke.mock.calls.at(-1)?.[1].trigger).toBe('defense');
  } finally { await f.delivery.dispose(); }
});

function privateRole(f: ReturnType<typeof fixture>, actor: string, role: string, alignment: 'good' | 'evil' = 'good') {
  const seat = f.seats.get(actor)!;
  const snapshot = seat.snapshot;
  const facts = seat.facts;
  seat.snapshot = () => {
    const view = snapshot()!;
    return { ...view, game: { ...view.game!, self: { ...view.game!.self!, role, alignment } } };
  };
  seat.facts = () => {
    const view = facts();
    return { ...view, self: { ...view.self, role, alignment } };
  };
}

async function planWhisper(f: ReturnType<typeof fixture>, actor: string, target: number) {
  const seat = f.seats.get(actor)!;
  const day = seat.snapshot()!.game!.dayNumber;
  const whisperIntent = { target, topic: '核对首夜读数', day };
  const outcome = await seat.turns.run({
    task: { kind: 'speech', channel: 'public', trigger: 'proactive' }, requestId: `intent-${actor}-${day}-${target}`,
    requestTask: 'public-chat', priority: 'optional', valid: () => true, refresh: async () => {},
    generate: async (_, call) => ({ ...call, answer: { silent: true }, update: { strategy: { whisperIntent } } }),
    write: async () => 'rejected', lookup: async () => 'unknown',
  });
  expect(outcome).toBe('accepted');
}

describe('speech audit', () => {
  function setup(stage = 'chat') {
    const traces: AiTurnAuditEvent[] = [];
    const f = fixture(stage, undefined, [member('human', 1), member('a', 2, true)], {
      timing: { ...fixtureTiming, receiptUnknownTimeoutMs: 4000, ambientTurnsPerDay: 0 },
      onSpeechTrace: event => traces.push(event),
    });
    return { ...f, traces };
  }

  it.each(['first', 'tail'])('waits for the late %s receipt after channel release and disposal, once per burst', async delayed => {
    const f = setup();
    f.disableLookup();
    let pending!: ChatEvent;
    f.spoke.mockImplementation(async (_, __, call) => {
      call.onPrompt?.({ inputChars: 321, fastPath: false });
      return { ...call, styleAngle: '追问', update: {}, answer: { say: ['一', '二'] } };
    });
    f.setAfterAppend(async event => {
      if (delayed === 'tail' && event.entry.body === '一') return f.emit(event);
      pending = event;
      throw Error('lost acknowledgement');
    });
    await f.at(0); await f.at(1500);
    if (delayed === 'tail') await f.at(2845);
    expect(await f.delivery.reconcile(pending.receipt!.operationId)).toBe('unknown');
    await f.at(7000);
    expect(f.onFailure).toHaveBeenCalledOnce();
    const drain = f.delivery.dispose();
    expect(f.traces).toEqual([]);
    f.emit(pending); f.emit(pending);
    await drain;
    expect(f.traces).toEqual([expect.objectContaining({
      requestId: f.scheduled[0]!.requestId, seat: 2, day: 1, stage: 'chat', taskKind: 'speech',
      channel: 'public', trigger: 'opening', styleAngle: '追问', inputChars: 321, attempts: 1, latencyMs: 7000,
      modelOutcome: 'ok', acceptedOutcome: 'accepted', publishedOutcome: 'published',
    })]);
    expect(f.traces[0]).not.toHaveProperty('cancelReason');
  });

  it('keeps deliberate silence distinct from a rejected draft or failed dispatch', async () => {
    const f = setup();
    f.spoke.mockImplementation(async (_, __, call) => ({ ...call, update: {}, answer: { silent: true } }));
    await f.at(0);
    await f.delivery.dispose();
    expect(f.traces).toEqual([expect.objectContaining({
      modelOutcome: 'silent', acceptedOutcome: 'skipped', publishedOutcome: 'not_applicable',
    })]);
    expect(f.sends).toEqual([]);
  });

  it.each(['phase_changed', 'deadline_exceeded', 'disposed', 'human_interrupt'] as const)(
    'preserves the model response when an unpublished draft is cancelled by %s', async reason => {
      const f = setup();
      await f.at(0);
      if (reason === 'phase_changed') f.setAppendFlags({ dayStage: 'nominations' });
      if (reason === 'human_interrupt') f.setBeforeAppend(async () => f.emit(f.event('2号，先解释一下。')));
      if (reason !== 'disposed') await f.at(reason === 'deadline_exceeded' ? f.scheduled[0]!.deadlineAt : 1500);
      await f.delivery.dispose();
      expect(f.traces).toEqual([expect.objectContaining({
        modelOutcome: 'ok', acceptedOutcome: 'rejected', publishedOutcome: 'dropped', cancelReason: reason,
      })]);
      expect(f.sends).toEqual([]);
    });

  it('traces superseded and disposed whispers even before SeatTurns starts', async () => {
    const f = setup('nominations');
    f.emit(f.event('等等。', 'human', 'a', 7));
    await f.at(0);
    f.emit(f.event('我再补一条。', 'human', 'a', 8));
    await f.at(1000);
    await f.delivery.dispose();
    expect(f.spoke).not.toHaveBeenCalled();
    expect(f.traces).toEqual(['human_interrupt', 'disposed'].map((cancelReason, index) => expect.objectContaining({
      requestId: f.scheduled[index]!.requestId, channel: 'direct', trigger: 'reply', cancelReason,
      attempts: 0, modelOutcome: 'aborted', acceptedOutcome: 'rejected', publishedOutcome: 'dropped',
    })));
  });

  it('records a provider budget refusal without misclassifying it as silence', async () => {
    const f = setup();
    f.spoke.mockRejectedValue({ reason: 'budget' });
    await f.at(0);
    await f.delivery.dispose();
    expect(f.traces).toEqual([expect.objectContaining({
      cancelReason: 'budget_denied', modelOutcome: 'aborted', acceptedOutcome: 'rejected', publishedOutcome: 'dropped',
    })]);
  });
});

describe('elastic opening round', () => {
  const members = [...defaultMembers, member('d', 6, true), member('human2', 4), member('c', 5, true)];
  const clockThrough = async (f: ReturnType<typeof fixture>, start: number, end: number) => {
    for (let t = start; t <= end; t += 100) await f.at(t);
  };

  it('offers last words once when a dead seat stays silent, while still answering a new direct question', async () => {
    const f = fixture('chat', undefined, [member('human', 1), member('a', 2, true)], { timing: ambientOnlyTiming });
    f.nextDay();
    f.markDead('a');
    Object.assign(f.seats.get('a')!, { diedToday: () => true });
    f.spoke.mockImplementationOnce(async (_, __, call) => ({ ...call, answer: { silent: true }, update: {} }));
    try {
      await clockThrough(f, 0, 25_000);
      expect(f.scheduled.map(row => row.task.trigger)).toEqual(['opening']);
      expect(f.sends).toHaveLength(0);
      f.emit(f.event('2号，昨天验的谁？'));
      await clockThrough(f, 25_100, 30_000);
      expect(f.scheduled.map(row => row.task.trigger)).toEqual(['opening', 'reply']);
      expect(f.sends).toHaveLength(1);
    } finally { await f.delivery.dispose(); }
  });

  it('prefetches a capped day-two opening with newly dead seats first and pauses for a human wake', async () => {
    const timing = { ...fixtureTiming, ambientTurnsPerDay: 0, directStartDelayMs: 0 };
    const f = fixture('chat', createRoomAiBudget(timing), [...members, member('e', 7, true)], { timing });
    f.nextDay();
    for (const id of ['b', 'c', 'd']) f.markDead(id);
    for (const id of ['c', 'd']) Object.assign(f.seats.get(id)!, { diedToday: () => true });
    let releaseHead!: () => void;
    f.spoke.mockImplementation(async (_, task, call) => {
      if (task.trigger === 'opening' && call.playerId === 'c') await new Promise<void>(resolve => { releaseHead = resolve; });
      return { ...call, update: {}, answer: { say: ['盘点昨夜。'] } };
    });
    await clockThrough(f, 0, 1600);
    expect(f.spoke.mock.calls.map(([, , call]) => call.playerId)).toEqual(['c', 'd']);
    expect(f.sends).toEqual([]);
    expect(f.scheduled.map(row => row.task.channel)).toEqual(['public', 'public']);

    f.emit(f.event('7号请先说。'));
    releaseHead();
    await clockThrough(f, 1700, 5300);
    expect(f.sends.map(row => row.receipt.playerId)).toEqual(['e']);
    await clockThrough(f, 5400, 15000);
    expect(f.sends.filter(row => row.receipt.channel === 'public').map(row => row.receipt.playerId)).toEqual(['e', 'c', 'd', 'a']);
    expect(f.scheduled.filter(row => row.task.trigger === 'opening').map(row => row.playerId)).toEqual(['c', 'd', 'a']);

    f.setStage('nominations');
    await f.at(15001);
    f.setStage('chat');
    await f.at(15002);
    expect(f.scheduled.filter(row => row.task.trigger === 'opening')).toHaveLength(3);
    await f.delivery.dispose();
  });

  it('prefetches only matching-day seats when one seat sees the new day first', async () => {
    const timing = { ...fixtureTiming, ambientTurnsPerDay: 0 };
    const table = [member('human', 1), member('b', 3, true), member('a', 2, true), member('c', 4, true)];
    const f = fixture('chat', undefined, table, { timing });
    f.nextDay();
    f.setSnapshotDay('a', 3);
    f.setAppendFlags({ dayNumber: 3 });
    await clockThrough(f, 0, 3000);
    expect(f.scheduled.map(row => row.playerId)).toEqual(['a']);
    expect(f.spoke.mock.calls.map(([, , call]) => call.playerId)).toEqual(['a']);
    expect(f.sends.map(row => row.receipt.playerId)).toEqual(['a']);

    f.nextDay();
    await clockThrough(f, 3100, 14000);
    expect(f.scheduled.map(row => row.playerId)).toEqual(['a', 'b', 'c']);
    expect(f.sends.map(row => row.receipt.playerId)).toEqual(['a', 'b', 'c']);

    f.setSnapshotDay('b', 2);
    await f.at(14100);
    f.setSnapshotDay('b', 3);
    await f.at(14200);
    expect(f.scheduled).toHaveLength(3);
    await f.delivery.dispose();
  });

  it('keeps the announced dawn death at the opening head while its own snapshot catches up', async () => {
    const timing = { ...fixtureTiming, ambientTurnsPerDay: 0 };
    const table = [member('human', 1), member('b', 3, true), member('a', 2, true)];
    const f = fixture('chat', undefined, table, { timing });
    f.nextDay();
    f.markDead('b');
    f.setSnapshotDay('b', 1);
    const diedToday = vi.fn(() => false);
    Object.assign(f.seats.get('b')!, { diedToday });
    f.setWindowFlags({ dawn: { day: 2, deaths: [3] } });

    await clockThrough(f, 0, 3000);
    expect(f.spoke.mock.calls.map(([, , call]) => call.playerId)).toEqual(['a']);
    expect(f.sends).toEqual([]);

    f.setSnapshotDay('b', 2);
    diedToday.mockReturnValue(true);
    await clockThrough(f, 3100, 9000);
    expect(f.scheduled.map(row => row.playerId)).toEqual(['a', 'b']);
    expect(f.sends.map(row => row.receipt.playerId)).toEqual(['b', 'a']);
    await f.delivery.dispose();
  });

  it('excludes yesterday’s death from today’s opening even if old seat and dawn records still report it', async () => {
    const timing = { ...fixtureTiming, ambientTurnsPerDay: 0 };
    const f = fixture('chat', undefined, [...defaultMembers, member('c', 4, true)], { timing });
    f.nextDay();
    f.nextDay();
    f.markDead('b');
    f.setSnapshotDay('b', 2);
    Object.assign(f.seats.get('b')!, { diedToday: () => true });
    f.setWindowFlags({ dawn: { day: 2, deaths: [3] } });

    await clockThrough(f, 0, 6000);
    expect(f.scheduled.map(row => row.playerId)).toEqual(['a', 'c']);
    expect(f.sends.map(row => row.receipt.playerId)).toEqual(['a', 'c']);
    await f.delivery.dispose();
  });

  it('uses the opening day when death facts lag behind current seat snapshots', async () => {
    const timing = { ...fixtureTiming, ambientTurnsPerDay: 0, laterDayOpeningSeats: 2 };
    const f = fixture('chat', undefined, [...defaultMembers, member('c', 4, true)], { timing });
    f.nextDay();
    f.nextDay();
    f.markDead('b');
    f.markDead('c');
    const diedYesterday = vi.fn((expectedDay = 2) => expectedDay === 2);
    Object.assign(f.seats.get('b')!, { diedToday: diedYesterday });
    Object.assign(f.seats.get('c')!, { diedToday: () => false });
    f.setWindowFlags({ dawn: { day: 3, deaths: [4] } });

    await clockThrough(f, 0, 8000);
    expect(f.sends.map(row => row.receipt.playerId)).toEqual(['c', 'a']);
    expect(diedYesterday).toHaveBeenCalledWith(3);
    await f.delivery.dispose();
  });

  it('handles a day-three human mention while the first seat still has a day-two snapshot', async () => {
    const timing = { ...fixtureTiming, ambientTurnsPerDay: 0 };
    const f = fixture('chat', undefined, defaultMembers, { timing });
    f.nextDay();
    f.nextDay();
    await clockThrough(f, 0, 8000);
    expect(f.sends.map(row => row.receipt.playerId)).toEqual(['a', 'b']);

    f.setSnapshotDay('a', 2);
    f.emit(f.event('3号请再说。', 'human', undefined, 20));
    await clockThrough(f, 8100, 13000);
    expect(f.scheduled.map(row => [row.playerId, row.task.trigger])).toEqual([
      ['a', 'opening'], ['b', 'opening'], ['b', 'reply'],
    ]);
    expect(f.sends.map(row => row.receipt.playerId)).toEqual(['a', 'b', 'b']);
    await f.delivery.dispose();
  });

  it.each(['reconciles in time', 'stays unresolved', 'reconciles late'] as const)('retains the day-two opening head up to its deadline when a released day-one receipt %s', async outcome => {
    const timing = { ...fixtureTiming, ambientTurnsPerDay: 0, receiptUnknownTimeoutMs: 4000, optionalTurnDeadlineMs: 12000 };
    const f = fixture('chat', undefined, defaultMembers, { timing });
    let oldWrite!: ChatEvent, acknowledge!: () => void;
    f.setAfterAppend(async event => {
      if (event.position?.day === 1) {
        oldWrite = event;
        await new Promise<void>(resolve => { acknowledge = resolve; });
      } else f.emit(event);
    });
    await f.at(0);
    await f.at(1500);
    expect(f.sends.map(row => row.receipt.playerId)).toEqual(['a']);

    f.nextDay();
    await clockThrough(f, 2000, 5500);
    await f.at(5501);
    expect(f.onFailure).toHaveBeenCalledTimes(1);
    expect(f.delivery.pendingReceipts()).toEqual([oldWrite.receipt!.operationId]);
    expect(f.spoke.mock.calls.map(([, , call]) => call.playerId)).toEqual(['a', 'b', 'b']);
    expect(f.sends.map(row => row.receipt.playerId)).toEqual(['a']);

    if (outcome === 'reconciles in time') f.emit(oldWrite);
    await clockThrough(f, 5600, 13900);
    expect(f.sends.map(row => row.receipt.playerId)).toEqual(outcome === 'reconciles in time' ? ['a', 'a', 'b'] : ['a']);
    if (outcome !== 'reconciles in time') {
      if (outcome === 'reconciles late') {
        f.setClock(14000);
        f.emit(oldWrite);
      }
      await f.at(14000);
      expect(f.sends.map(row => row.receipt.playerId)).toEqual(['a', 'b']);
      if (outcome === 'stays unresolved') f.emit(oldWrite);
    }
    acknowledge();
    await f.delivery.dispose();
  });

  async function unacknowledgedPrivateReply(channel: 'direct' | 'evil', laterDayOpeningSeats: number) {
    const timing = { ...fixtureTiming, ambientTurnsPerDay: 0, laterDayOpeningSeats,
      receiptUnknownTimeoutMs: 4000, optionalTurnDeadlineMs: 12000 };
    const f = fixture('nominations', undefined, defaultMembers, { timing });
    f.setWindowFlags({ executionResolved: true,
      evilChat: { members: [{ accountId: 'human', displayName: 'human' }, { accountId: 'a', displayName: 'a' }] } });
    let oldWrite!: ChatEvent;
    f.disableLookup();
    f.setAfterAppend(async event => {
      if (event.receipt?.channel === channel) { oldWrite = event; throw Error('lost acknowledgement'); }
    });
    const privateMessage = f.event('私下再聊。', 'human', 'a');
    f.emit(channel === 'direct' ? privateMessage : { ...f.event('群内再聊。'), channel, recipients: ['human', 'a'],
      entry: { ...f.event('群内再聊。').entry, group: 'evil' } });
    await f.at(0);
    await f.at(2000);
    expect(f.delivery.pendingReceipts()).toEqual([oldWrite.receipt!.operationId]);
    return { f, oldWrite };
  }

  it.each(['direct', 'evil'] as const)('cancels a same-day human wake when the earlier %s reply times out', async channel => {
    const { f, oldWrite } = await unacknowledgedPrivateReply(channel, 0);
    f.emit(f.event('2号请回答。', 'human', undefined, 20));
    await clockThrough(f, 2100, 6000);
    const wake = f.scheduled.find(row => row.task.channel === 'public')!;
    expect(f.completed).toMatchObject([{ requestId: wake.requestId, playerId: 'a', kind: 'cancelled' }]);
    f.emit(oldWrite);
    await f.at(8000);
    expect(f.sends.map(row => row.receipt.channel)).toEqual([channel]);
    await f.delivery.dispose();
  });

  it.each([
    ['direct', 'opening', 'in time'], ['evil', 'opening', 'late'],
    ['evil', 'human wake', 'in time'], ['direct', 'human wake', 'late'],
  ] as const)('handles a day-one %s timeout behind which a day-two %s waits, with acknowledgement %s', async (channel, successor, arrival) => {
    const opening = successor === 'opening';
    const { f, oldWrite } = await unacknowledgedPrivateReply(channel, opening ? 2 : 0);
    f.nextDay();
    f.setStage('chat');
    f.setWindowFlags({});
    f.setClock(2500);
    if (!opening) f.emit(f.event('2号请回答。', 'human', undefined, 20));
    await clockThrough(f, 2500, 5900);
    const queued = f.scheduled.find(row => row.task.channel === 'public' && row.playerId === 'a')!;
    expect(queued).toMatchObject({ task: { trigger: opening ? 'opening' : 'reply' } });
    expect(f.spoke.mock.calls.map(([, task, call]) => [task.channel, call.playerId]))
      .toEqual(opening ? [[channel, 'a'], ['public', 'b']] : [[channel, 'a']]);
    await f.at(6000);
    expect(f.onFailure).toHaveBeenCalledTimes(1);
    expect(f.completed.find(row => row.requestId === queued.requestId)).toBeUndefined();
    expect(f.sends.map(row => row.receipt.channel)).toEqual([channel]);
    expect(f.spoke.mock.calls.filter(([, task, call]) => task.channel === 'public' && call.playerId === 'a')).toHaveLength(0);

    if (arrival === 'late') await f.at(queued.deadlineAt);
    f.emit(oldWrite);
    await flush();
    await clockThrough(f, arrival === 'late' ? queued.deadlineAt + 100 : 6100, 23000);
    expect(f.completed.find(row => row.requestId === queued.requestId)?.kind)
      .toBe(arrival === 'late' ? 'expired' : 'speech-ready');
    const ownPublic = f.sends.filter(row => row.receipt.playerId === 'a' && row.receipt.channel === 'public');
    expect(ownPublic.map(row => row.receipt.operationId)).toEqual(arrival === 'late' ? [] : [queued.requestId]);
    expect(f.spoke.mock.calls.filter(([, task, call]) => task.channel === 'public' && call.playerId === 'a'))
      .toHaveLength(arrival === 'late' ? 0 : 1);
    if (opening) expect(f.sends.some(row => row.receipt.playerId === 'b')).toBe(true);
    await f.delivery.dispose();
  });

  it('prefetches one seat, publishes clockwise from a random human seat and resumes discussion after the last receipt', async () => {
    const random = vi.fn(() => 0).mockReturnValueOnce(0.51); // Seat 4 of six is human.
    const f = fixture('chat', undefined, members, { random });
    let release!: () => void;
    f.spoke.mockImplementation(async (_, task, call) => {
      if (task.trigger === 'opening' && call.playerId === 'c') await new Promise<void>(resolve => { release = resolve; });
      return { ...call, answer: { say: ['继续'], mentions: [2] }, update: {} };
    });
    await clockThrough(f, 0, 3000);
    expect(f.spoke.mock.calls.map(call => call[2].playerId)).toEqual(['c', 'd']);
    expect(f.sends).toEqual([]);
    release();
    await flush();
    await f.at(3001);
    await f.at(4799);
    expect(f.sends.map(row => row.receipt.playerId)).toEqual(['c']);
    await f.at(4800);
    await clockThrough(f, 4900, 8300);
    expect(f.sends.map(row => row.receipt.playerId)).toEqual(['c', 'd', 'a']);
    await f.at(8400);
    expect(f.sends.map(row => row.receipt.playerId)).toEqual(['c', 'd', 'a', 'b']);
    expect(f.scheduled.map(row => row.task.trigger)).toEqual(Array(4).fill('opening'));
    await f.at(14899);
    expect(f.scheduled).toHaveLength(4);
    await f.at(14900);
    expect(f.scheduled.at(-1)).toMatchObject({ playerId: 'c', task: { trigger: 'proactive' } });
    await f.delivery.dispose();
  });

  it.each([['a', 2, false], ['b', 3, false], ['c', 5, false], ['b', 3, true]] as const)(
    'gives a human question to %s (seat %i) priority and resumes remaining seats even on silence=%s', async (id, seat, silent) => {
      const f = fixture('chat', undefined, members, { timing: { ...fixtureTiming, ambientTurnsPerDay: 0 } });
      f.spoke.mockImplementation(async (_, task, call) => ({
        ...call, answer: task.trigger === 'reply' && silent ? { silent: true } : { say: [task.trigger] }, update: {},
      }));
      await f.at(0); await f.at(100);
      f.emit(f.event(`${seat}号请回应`));
      await clockThrough(f, 200, 18000);
      expect(f.sends.map(row => [row.receipt.playerId, row.body])).toEqual([
        ...(silent ? [] : [[id, 'reply']]), ...['a', 'b', 'c', 'd'].filter(key => silent || key !== id).map(key => [key, 'opening']),
      ]);
      expect(f.spoke.mock.calls.filter(([, task, call]) => task.trigger === 'opening' && call.playerId === 'a')).toHaveLength(1);
      await f.delivery.dispose();
    });

  it('keeps an unknown opening write until its pushed receipt commits exactly once while a human response waits', async () => {
    const f = fixture('chat', undefined, defaultMembers, { timing: { ...fixtureTiming, ambientTurnsPerDay: 0 } });
    let published!: ChatEvent;
    f.disableLookup();
    f.setAfterAppend(async event => { published = event; throw Error('lost acknowledgement'); });
    await f.at(0); await f.at(1500);
    expect(published).toBeDefined();
    expect(f.delivery.pendingReceipts()).toEqual([published.receipt!.operationId]);
    f.emit(f.event('2号请回答'));
    await f.at(3250);
    expect(f.scheduled.at(-1)).toMatchObject({ playerId: 'a', task: { trigger: 'reply' } });
    expect(f.seats.get('a')!.turns.read().revision).toBe(0);
    f.emit(published); f.emit(published);
    f.setAfterAppend(async event => { f.emit(event); });
    await clockThrough(f, 3300, 12000);
    expect(f.sends.map(row => row.receipt.playerId)).toEqual(['a', 'a', 'b']);
    expect(f.seats.get('a')!.turns.read().revision).toBe(2);
    expect(f.delivery.pendingReceipts()).toEqual([]);
    await f.delivery.dispose();
  });

  it('restores an unsent seat when the human response is already silent at the suspended append guard', async () => {
    const f = fixture('chat', undefined, defaultMembers, { timing: { ...fixtureTiming, ambientTurnsPerDay: 0 } });
    f.spoke.mockImplementation(async (_, task, call) => ({
      ...call, answer: task.trigger === 'reply' ? { silent: true } : { say: ['破冰'] }, update: {},
    }));
    let release!: () => void;
    f.setBeforeAppend(() => new Promise(resolve => { release = resolve; }));
    await f.at(0); await f.at(1500);
    f.emit(f.event('3号请回答'));
    await f.at(3250);
    expect(f.completed.at(-1)).toMatchObject({ playerId: 'b', kind: 'silent' });
    f.setBeforeAppend(async () => {}); release(); await flush();
    expect(f.sends).toEqual([]);
    await clockThrough(f, 3300, 10000);
    expect(f.sends.map(row => row.receipt.playerId)).toEqual(['a', 'b']);
    await f.delivery.dispose();
  });

  it.each([27000, 90000])('publishes a prepared follower once after the late head is acknowledged at %i and its reading gap ends', async acknowledgedAt => {
    const f = fixture('chat', undefined, defaultMembers, { timing: { ...fixtureTiming, ambientTurnsPerDay: 0, optionalTurnDeadlineMs: 28000, receiptUnknownTimeoutMs: 120000 } });
    let finishHead!: () => void, headReceipt!: ChatEvent;
    f.spoke.mockImplementation(async (_, __, call) => {
      if (call.playerId === 'a') await new Promise<void>(resolve => { finishHead = resolve; });
      return { ...call, answer: { say: [call.requestId] }, update: {} };
    });
    f.disableLookup();
    f.setAfterAppend(async event => {
      if (acknowledgedAt > 27000 && event.receipt!.playerId === 'a') {
        headReceipt = event;
        throw Error('lost acknowledgement');
      }
      f.emit(event);
    });
    await f.at(0);
    const firstFollower = f.scheduled.find(row => row.playerId === 'b')!;
    await f.at(27000);
    finishHead(); await flush();
    await clockThrough(f, 27100, acknowledgedAt);
    expect(f.spoke.mock.calls.map(call => call[2].playerId)).toEqual(['a', 'b']);
    if (acknowledgedAt > 27000) { f.emit(headReceipt); f.emit(headReceipt); }
    await clockThrough(f, acknowledgedAt + 100, acknowledgedAt + 1700);
    expect(f.sends.map(row => row.receipt.playerId)).toEqual(['a']);
    await clockThrough(f, acknowledgedAt + 1800, acknowledgedAt + 10000);
    expect(f.sends.map(row => row.receipt.playerId)).toEqual(['a', 'b']);
    expect(f.sends[1]!.receipt.operationId).not.toBe(firstFollower.requestId);
    expect(f.sends[1]!.body).toBe(f.sends[1]!.receipt.operationId);
    expect(f.seats.get('b')!.turns.read().revision).toBe(1);
    await f.delivery.dispose();
  });

  it('advances past a head whose own model times out while the follower waits', async () => {
    const f = fixture('chat', undefined, defaultMembers, { timing: { ...fixtureTiming, ambientTurnsPerDay: 0, optionalTurnDeadlineMs: 28000 } });
    let finishHead!: () => void;
    f.spoke.mockImplementation(async (_, __, call) => {
      if (call.playerId === 'a') await new Promise<void>(resolve => { finishHead = resolve; });
      return { ...call, answer: { say: ['轮到我了'] }, update: {} };
    });
    await f.at(0);
    await f.at(28000);
    finishHead(); await flush();
    await clockThrough(f, 28100, 60000);
    expect(f.spoke.mock.calls.filter(call => call[2].playerId === 'a')).toHaveLength(1);
    expect(f.sends.map(row => row.receipt.playerId)).toEqual(['b']);
    await f.delivery.dispose();
  });

  it.each([26100, 28001])('restores prepared seats when a human reply at %i or its reading gap crosses their deadline', async replyAt => {
    const f = fixture('chat', undefined, members, { timing: { ...fixtureTiming, ambientTurnsPerDay: 0, optionalTurnDeadlineMs: 28000 } });
    let finishReply!: () => void;
    f.spoke.mockImplementation(async (_, task, call) => {
      if (task.trigger === 'reply') await new Promise<void>(resolve => { finishReply = resolve; });
      return { ...call, answer: { say: [task.trigger] }, update: {} };
    });
    await f.at(0); await f.at(1400);
    f.emit(f.event('5号请回答'));
    await f.at(3150); await f.at(replyAt);
    expect(f.sends).toEqual([]);
    finishReply(); await flush();
    expect(f.sends.map(row => row.receipt.playerId)).toEqual(['c']);
    await f.at(28001);
    await clockThrough(f, 28100, 40000);
    expect(f.sends.map(row => [row.receipt.playerId, row.body])).toEqual([
      ['c', 'reply'], ['a', 'opening'], ['b', 'opening'], ['d', 'opening'],
    ]);
    await f.delivery.dispose();
  });

  it.each(['recovers', 'leaves', 'times out'] as const)('preserves the clockwise place of an unreadable first seat until it %s', async outcome => {
    const f = fixture('chat', undefined, members, { timing: { ...fixtureTiming, ambientTurnsPerDay: 0, optionalTurnDeadlineMs: 28000 } });
    const missing = vi.spyOn(f.seats.get('a')!, 'snapshot').mockReturnValue(undefined);
    await f.at(0);
    if (outcome === 'recovers') missing.mockRestore();
    if (outcome === 'leaves') f.leave('a');
    if (outcome === 'times out') {
      await f.at(27999);
      expect(f.sends).toEqual([]);
      await clockThrough(f, 28000, 40000);
    } else await clockThrough(f, 100, 12000);
    expect(f.sends.map(row => row.receipt.playerId)).toEqual(outcome === 'recovers' ? ['a', 'b', 'c', 'd'] : ['b', 'c', 'd']);
    if (outcome !== 'recovers') missing.mockRestore();
    await f.delivery.dispose();
  });

  it.each(['recovers', 'times out'] as const)('retains the next draft when the prepared head loses its snapshot and %s', async outcome => {
    const f = fixture('chat', undefined, members, { timing: { ...fixtureTiming, ambientTurnsPerDay: 0, optionalTurnDeadlineMs: 28000 } });
    await f.at(0);
    const missing = vi.spyOn(f.seats.get('a')!, 'snapshot').mockReturnValue(undefined);
    await f.at(100); await f.at(200);
    if (outcome === 'recovers') missing.mockRestore();
    await clockThrough(f, 300, outcome === 'recovers' ? 12000 : 40000);
    expect(f.sends.map(row => row.receipt.playerId)).toEqual(outcome === 'recovers' ? ['a', 'b', 'c', 'd'] : ['b', 'c', 'd']);
    if (outcome === 'times out') missing.mockRestore();
    await f.delivery.dispose();
  });

  it('advances past silence and failure without delaying the next opening seat', async () => {
    const f = fixture('chat', undefined, members, { timing: { ...fixtureTiming, ambientTurnsPerDay: 0 } });
    f.spoke.mockImplementation(async (_, __, call) => {
      if (call.playerId === 'b') throw Error('unavailable');
      return { ...call, answer: call.playerId === 'a' ? { silent: true } : { say: ['继续'] }, update: {} };
    });
    await clockThrough(f, 0, 5000);
    expect(f.completed.map(row => [row.playerId, row.kind]).sort()).toEqual([
      ['a', 'silent'], ['b', 'failed'], ['c', 'speech-ready'], ['d', 'speech-ready'],
    ]);
    expect(f.sends.map(row => row.receipt.playerId)).toEqual(['c', 'd']);
    await f.delivery.dispose();
  });

  it('holds AI wakes while the last opener awaits its receipt and releases them after it settles', async () => {
    const f = fixture();
    let last!: ChatEvent, acknowledge!: () => void;
    f.setAfterAppend(async event => {
      if (event.receipt!.playerId === 'a') f.emit(event);
      else await new Promise<void>(resolve => { last = event; acknowledge = resolve; });
    });
    await f.at(0); await f.at(1500); await f.at(3300);
    expect(f.completed.map(row => row.playerId)).toEqual(['a']);
    f.emit(f.event('还要听听别人的看法', 'b', undefined, 20));
    await f.at(5500);
    expect(f.scheduled.map(row => row.task.trigger)).toEqual(['opening', 'opening']);
    f.emit(last); acknowledge(); await flush();
    await f.at(5501);
    expect(f.scheduled.at(-1)).toMatchObject({ playerId: 'a', opportunityId: JSON.stringify(['public', 20]) });
    await f.delivery.dispose();
  });

  it('limits the opening queue to four attempts and gives the first fresh listener the next turn', async () => {
    const f = fixture('chat', undefined, [...members, member('e', 7, true), member('f', 8, true)]);
    f.spoke.mockImplementation(async (_, task, call) => ({
      ...call, update: {}, answer: task.trigger === 'opening' && call.playerId === 'b' ? { silent: true } : { say: ['报到'] },
    }));
    await clockThrough(f, 0, 12000);
    expect(f.scheduled.filter(row => row.task.trigger === 'opening').map(row => row.playerId)).toEqual(['a', 'b', 'c', 'd']);
    expect(f.sends.map(row => row.receipt.playerId)).toEqual(['a', 'c', 'd', 'e']);
    expect(f.scheduled.find(row => row.task.trigger === 'proactive')).toMatchObject({ playerId: 'e' });
    await f.delivery.dispose();
  });

  it('cancels unpublished drafts on leaving chat, serves court and never restarts the same round', async () => {
    const f = fixture('chat', undefined, members, { timing: { ...fixtureTiming, ambientTurnsPerDay: 0 } });
    await f.at(0); await f.at(1);
    f.setStage('debate'); f.setNomination(3, 2);
    await clockThrough(f, 100, 8000);
    f.finishNomination(); f.setStage('chat');
    await clockThrough(f, 8100, 15000);
    expect(f.completed.map(row => [row.task.trigger, row.kind])).toEqual([
      ['opening', 'cancelled'], ['opening', 'cancelled'], ['prosecute', 'speech-ready'], ['defense', 'speech-ready'],
    ]);
    await f.delivery.dispose();
  });

  it('gives both newly dead seats a counted ambient turn when day-two prefetch is disabled', async () => {
    const f = fixture('chat', undefined, members, { timing: { ...ambientOnlyTiming, ambientTurnsPerDay: 2 } });
    f.nextDay();
    Object.assign(f.seats.get('c')!, { diedToday: () => true });
    Object.assign(f.seats.get('d')!, { diedToday: () => true });
    f.setAfterAppend(async () => {});
    await clockThrough(f, 0, 25000);
    expect(f.completed.map(row => [row.playerId, row.task.trigger])).toEqual([['d', 'opening'], ['c', 'opening']]);
    await f.delivery.dispose();
  });

  it('uses the ambient day for selection and the prompt when cached death facts still describe yesterday', async () => {
    const timing = { ...fixtureTiming, laterDayOpeningSeats: 1, ambientTurnsPerDay: 2 };
    const f = fixture('chat', undefined, [...defaultMembers, member('c', 4, true)], { timing });
    f.nextDay();
    f.nextDay();
    f.markDead('c');
    Object.assign(f.seats.get('c')!, { diedToday: (expectedDay = 2) => expectedDay === 2 });
    f.setAfterAppend(async () => {});
    await clockThrough(f, 0, 30000);
    expect(f.completed.map(row => [row.playerId, row.task.trigger])).toEqual([
      ['a', 'opening'], ['b', 'proactive'], ['a', 'proactive'],
    ]);
    await f.delivery.dispose();
  });

  it('counts the day-two deceased ambient starter in the four-turn relay and applies the independent breath gap', async () => {
    const f = fixture('chat', undefined, members, { timing: { ...ambientOnlyTiming, breatheGapMs: [4000, 4000] } });
    f.nextDay();
    Object.assign(f.seats.get('d')!, { diedToday: () => true });
    const mentions = { d: 2, a: 3, b: 5, c: 6 };
    f.spoke.mockImplementation(async (_, __, call) => ({
      ...call, answer: { say: ['请继续'], mentions: [mentions[call.playerId as keyof typeof mentions]] }, update: {},
    }));
    let fourthAt = 0;
    for (; fourthAt < 16000; fourthAt += 100) {
      await f.at(fourthAt);
      if (f.sends.length === 4) break;
    }
    expect(f.sends.map(row => row.receipt.playerId)).toEqual(['d', 'a', 'b', 'c']);
    await f.at(fourthAt + 3999);
    expect(f.scheduled).toHaveLength(4);
    await f.at(fourthAt + 4000);
    expect(f.scheduled.at(-1)).toMatchObject({ playerId: 'd', opportunityId: JSON.stringify(['public', 4]) });
    await f.delivery.dispose();
  });
});

it('replies to human evil-group messages in the same group without waking public speech or looping on AI replies', async () => {
  const f = fixture('nominations');
  f.setWindowFlags({ executionResolved: true, evilChat: { members: [{ accountId: 'human', displayName: 'human' }, { accountId: 'a', displayName: 'a' }] } });
  const event: ChatEvent = { ...f.event('群内计划'), channel: 'evil', recipients: ['human', 'a', 'story'],
    entry: { ...f.event('群内计划').entry, group: 'evil' } };
  f.emit(event);
  await f.at(2000); await f.at(4000); await f.at(28_000);
  expect(f.sends.map(row => [row.receipt.playerId, row.receipt.channel])).toEqual([['a', 'evil']]);
  expect(f.spoke.mock.calls[0]?.[1]).toMatchObject({ kind: 'speech', channel: 'evil', trigger: 'reply' });
  expect(f.scheduled.every(row => row.task.channel === 'evil')).toBe(true);
  await f.delivery.dispose();
});

it.each([false, true])('does not schedule evil-group AI speech when the authorized roster is unavailable (previously available: %s)', async previouslyAvailable => {
  const f = fixture('nominations');
  f.setWindowFlags({ executionResolved: true, ...(previouslyAvailable ? {
    evilChat: { members: [{ accountId: 'human', displayName: 'human' }, { accountId: 'a', displayName: 'a' }] },
  } : {}) });
  const row = f.event('不应通过群聊泄漏同伴');
  f.emit({ ...row, channel: 'evil', recipients: ['human', 'a', 'story'], entry: { ...row.entry, group: 'evil' } });
  f.setWindowFlags({ executionResolved: true });
  await f.at(2000); await f.at(4000); await f.at(28_000);
  expect(f.scheduled).toEqual([]);
  expect(f.sends).toEqual([]);
  await f.delivery.dispose();
});

it.each([
  ['direct', 59_999, 119_999], ['direct', 60_000, undefined],
  ['evil', 59_999, 119_999], ['evil', 60_000, undefined],
] as const)('checks %s reply freshness at age %i ms before setting the inference deadline', async (channel, age, deadlineAt) => {
  const f = fixture('nominations');
  f.setWindowFlags({ executionResolved: true,
    evilChat: { members: [{ accountId: 'human', displayName: 'human' }, { accountId: 'a', displayName: 'a' }] } });
  const row = f.event('私下再聊。', 'human', 'a');
  f.emit(channel === 'direct' ? row : { ...row, channel, entry: { ...row.entry, group: 'evil' } });
  await f.at(age);
  expect(f.scheduled.map(speech => [speech.task.channel, speech.playerId, speech.deadlineAt]))
    .toEqual(deadlineAt === undefined ? [] : [[channel, 'a', deadlineAt]]);
  expect(f.spoke.mock.calls.map(([, , call]) => call.deadlineAt)).toEqual(deadlineAt === undefined ? [] : [deadlineAt]);
  await f.delivery.dispose();
});

it('debounces human lines, wakes one named listener and keeps routing metadata outside the model context', async () => {
  const f = fixture('nominations');
  f.emit(f.event('3号，', 'human', undefined, 1));
  await f.at(1000);
  f.emit(f.event('还有2号', 'human', undefined, 2));
  await f.at(2199);
  expect(f.scheduled).toEqual([]);
  await f.at(2200);
  expect(f.scheduled.map(row => row.seat)).toEqual([3]);
  await f.at(4550); await f.at(4551); await f.at(7750);
  expect(f.scheduled.filter(row => row.opportunityId === JSON.stringify(['public', 2])).map(row => row.seat)).toEqual([3]);
  expect(f.scheduled[1]?.task.trigger).toBe('proactive');
  expect(f.sends.map(row => row.body)).toEqual(['我退水，还是刚才那句话。', '我退水，还是刚才那句话。']);
  const [context, task] = f.spoke.mock.calls[0]!;
  expect(task).toEqual({ kind: 'speech', channel: 'public', trigger: 'reply', prompt: expect.stringContaining('1号刚点到你') });
  expect(Object.keys(context).sort()).toEqual([
    'actions', 'board', 'day', 'information', 'memory', 'persona', 'phase', 'privateChat', 'publicChat', 'publicLedger', 'self', 'strategy',
  ]);
  await f.delivery.dispose();
});

describe('public wake scheduling', () => {
  const members = [...defaultMembers, member('c', 4, true), member('d', 5, true), member('e', 6, true)];
  const wakeId = JSON.stringify(['public', 20]);

  it.each(['human', 'e'])('treats reported seats from %s as one optional topic, not two demands for answers', async sender => {
    const f = fixture('nominations', undefined, members);
    f.spoke.mockImplementation(async (_, __, call) => ({ ...call, answer: { silent: true }, update: {} }));
    f.emit(f.event('2号已经回应过，和3号的首夜信息对得上，但还需要独立印证。', sender, undefined, 20));
    await f.at(1200); await f.at(1201);
    expect(f.scheduled.filter(row => row.opportunityId === wakeId)).toMatchObject([{ seat: 2, task: { trigger: 'proactive' } }]);
    expect(f.scheduled[0]!.task.prompt).toBeUndefined();
    await f.delivery.dispose();
  });

  it('checks push cooldown on an incidental reference but still lets a human ask the seat directly', async () => {
    const f = fixture('nominations', undefined, members);
    const turns = f.seats.get('a')!.turns;
    await turns.run({ requestId: 'push', requestTask: 'public-chat', priority: 'optional',
      task: { kind: 'speech', channel: 'public', trigger: 'proactive' }, refresh: async () => {}, valid: () => true,
      generate: async (_, call) => ({ ...call, update: { strategy: { push: { target: 1, day: 1 } } }, answer: { silent: true } }),
      write: async () => 'rejected', lookup: async () => 'unknown' });
    expect(turns.read().state.strategy.push).toMatchObject({ target: 1, day: 1 });
    f.spoke.mockImplementation(async (_, __, call) => ({ ...call, answer: { silent: true }, update: {} }));
    for (const [i, speaker] of ['b', 'c', 'd'].entries()) {
      f.emit({ ...f.event('1号已经解释过。', speaker, undefined, 17 + i), recipients: [speaker] });
    }
    f.emit(f.event('2号的厨师信息也要记下来。', 'e', undefined, 20));
    await f.at(0);
    expect(f.scheduled.filter(row => row.opportunityId === wakeId)).toEqual([]);
    f.emit(f.event('2号，能解释一下吗？', 'human', undefined, 21));
    await f.at(1200);
    expect(f.scheduled.at(-1)).toMatchObject({ seat: 2, task: { trigger: 'reply' } });
    await f.delivery.dispose();
  });

  it.each([
    [25_000, [['a', 60_000], ['b', 85_000]]],
    [40_000, [['a', 60_000]]],
  ] as const)('applies wake freshness to the queued second listener after %i ms', async (elapsed, calls) => {
    const f = fixture('nominations', undefined, members);
    const fetch = vi.fn<ChatFetch>(async () => ({ ok: true, status: 200,
      json: async () => ({ choices: [{ message: { content: '{}' } }] }) }));
    let finishFirst!: () => void;
    f.spoke.mockImplementation(async (_, __, call) => {
      await requestChatCompletion({ baseUrl: 'https://unused.invalid', model: 'm', apiKey: 'fake',
        messages: [{ role: 'user', content: 'test' }], signal: call.signal, fetch });
      if (call.playerId === 'a') await new Promise<void>(resolve => { finishFirst = resolve; });
      return { ...call, answer: { silent: true }, update: {} };
    });
    f.emit(f.event('2号先说，3号接着说。', 'e', undefined, 20));
    await f.at(0);
    await f.at(elapsed);
    expect(f.scheduled).toMatchObject([{ playerId: 'a', opportunityId: wakeId, deadlineAt: 60_000 }]);
    expect(fetch).toHaveBeenCalledTimes(1);

    finishFirst();
    await flush();
    await f.at(elapsed);
    expect(f.scheduled.map(row => [row.opportunityId, row.playerId, row.deadlineAt]))
      .toEqual(calls.map(([playerId, deadlineAt]) => [wakeId, playerId, deadlineAt]));
    expect(f.spoke.mock.calls.map(([, , call]) => [call.playerId, call.deadlineAt])).toEqual(calls);
    expect(fetch).toHaveBeenCalledTimes(calls.length);
    await f.delivery.dispose();
  });

  it.each([
    ['e', 39_999, 1, undefined], ['e', 40_000, 0, undefined], ['e', 8000, 0, 8000],
    ['human', 59_999, 1, undefined], ['human', 60_000, 0, undefined],
  ] as const)('makes %s wake at age %i ms start %i provider requests', async (sender, age, requests, wakeStaleMs) => {
    const f = fixture('nominations', undefined, members, { timing: { ...fixtureTiming, retryAmbientGapMs: [120_000, 120_000],
      ...(wakeStaleMs === undefined ? {} : { wakeStaleMs }) } });
    const fetch = vi.fn<ChatFetch>(async () => ({ ok: true, status: 200,
      json: async () => ({ choices: [{ message: { content: '{}' } }] }) }));
    f.spoke.mockImplementationOnce(async (_, __, call) => ({ ...call, answer: { silent: true }, update: {} }));
    await f.at(0); // The initial ambient attempt backs off through the wake window.
    f.spoke.mockClear();
    f.spoke.mockImplementation(async (_, __, call) => {
      await requestChatCompletion({ baseUrl: 'https://unused.invalid', model: 'm', apiKey: 'fake',
        messages: [{ role: 'user', content: 'test' }], signal: call.signal, fetch });
      return { ...call, answer: { silent: true }, update: {} };
    });
    f.setClock(1000);
    f.emit(f.event('3号请说。', sender, undefined, 20));
    await f.at(1000 + age);
    expect(fetch).toHaveBeenCalledTimes(requests);
    expect(f.spoke).toHaveBeenCalledTimes(requests);
    expect(f.scheduled.filter(row => row.opportunityId === wakeId).map(row => row.playerId)).toEqual(requests ? ['b'] : []);
    await f.delivery.dispose();
  });

  it.each([
    ['e', ['d', 'a']], ['human', ['d', 'a', 'c', 'b']],
  ] as const)('keeps the ordered named listeners allowed for %s', async (sender, listeners) => {
    const f = fixture('nominations', undefined, members);
    f.spoke.mockImplementation(async (_, __, call) => ({ ...call, answer: { silent: true }, update: {} }));
    f.emit(f.event('5号、2号、4号、3号，依次说说。', sender, undefined, 20));
    for (const time of [1200, 1201, 1202, 1203]) await f.at(time);
    expect(f.scheduled.filter(row => row.opportunityId === wakeId).map(row => row.playerId)).toEqual(listeners);
    await f.delivery.dispose();
  });

  it('caps a freshly scheduled public wake at the phase deadline', async () => {
    const f = fixture('nominations');
    f.setWindowFlags({ phaseDeadline: 30_000 });
    f.emit(f.event('3号请说。'));
    await f.at(1200);
    expect(f.scheduled).toMatchObject([{ playerId: 'b', deadlineAt: 30_000 }]);
    expect(f.spoke.mock.calls[0]?.[2].deadlineAt).toBe(30_000);
    await f.delivery.dispose();
  });

  it('caps a defense at the end of voting when there is no phase deadline', async () => {
    const f = fixture('vote');
    f.setWindowFlags({ phaseDeadline: undefined,
      voting: { id: 'v', nominator: 1, nominee: 3, order: [2, 3, 1], cursor: 0, deadline: 10_000, ballots: [] } });
    await f.at(1200);
    expect(f.scheduled).toMatchObject([{ playerId: 'b', task: { trigger: 'defense' }, deadlineAt: 25_000 }]);
    expect(f.spoke.mock.calls[0]?.[2].deadlineAt).toBe(25_000);
    await f.delivery.dispose();
  });
});

it('honors the audience and releases a named seat during continuous typing after the ordinary debounce', async () => {
  const f = fixture('nominations');
  f.emit(f.event('3号', 'human', undefined, 20));
  await f.at(2000); await f.at(3800);
  expect(f.sends.map(row => row.receipt.playerId)).toEqual(['b']);
  f.emit({ ...f.event('2、3号', 'human', undefined, 22), recipients: ['b'] });
  f.delivery.noteHumanTyping('human');
  await f.at(4999);
  f.delivery.noteHumanTyping('human');
  expect(f.spoke).toHaveBeenCalledTimes(1);
  await f.at(5000); await f.at(7600);
  expect(f.sends.map(row => row.receipt.playerId)).toEqual(['b', 'b']);
  await f.delivery.dispose();
});

it('gives the named speaker the next public slot over a pending ambient generation', async () => {
  const f = fixture('nominations');
  f.spoke.mockImplementationOnce(() => new Promise(() => {}));
  await f.at(0);
  f.emit(f.event('@3号你怎么看？'));
  await flush(); // The preempted draft releases its seat on the cancellation microtask.
  await f.at(1200); await f.at(2100);
  expect(f.completed.map(row => [row.playerId, row.kind])).toEqual([['a', 'cancelled'], ['b', 'speech-ready']]);
  expect(f.sends.map(row => row.receipt.playerId)).toEqual(['b']);
  await f.delivery.dispose();
});

it('answers a human role question via a public claimant instead of waking the undisclosed role', async () => {
  const f = fixture('nominations');
  privateRole(f, 'a', 'empath');
  f.emit(f.event('我是共情者。', 'b', undefined, 6));
  f.emit(f.event('共情者报下读数？'));
  await f.at(1200); await f.at(2100);
  expect(f.scheduled.map(row => [row.playerId, row.task.trigger])).toEqual([['b', 'reply']]);
  await f.delivery.dispose();
});

it('wakes one new living speaker at 11s if an ambient generation stalls', async () => {
  const f = fixture('chat', undefined, defaultMembers, { timing: ambientOnlyTiming });
  f.nextDay();
  f.spoke.mockImplementationOnce(() => new Promise(() => {}));
  await f.at(0); await f.at(10_999);
  expect(f.scheduled.map(row => row.playerId)).toEqual(['a']);
  await f.at(11_000); await f.at(11_001);
  expect(f.scheduled.map(row => row.playerId)).toEqual(['a', 'b']);
  expect(f.scheduled[1]?.task.prompt).toContain('新话题');
  await f.delivery.dispose();
});

it('starts one quiet listener before any provider resolves after a general human remark', async () => {
  const f = fixture('nominations');
  f.emit(f.event('3号', 'human', undefined, 20));
  await f.at(2000); await f.at(3800);
  const resumes: (() => void)[] = [];
  f.spoke.mockImplementation((_, __, call) => new Promise(resolve => resumes.push(() => resolve({
    ...call, answer: { silent: true }, update: {} }))));
  f.emit(f.event('还想听听大家的想法', 'human', undefined, 22));
  await f.at(5550);
  expect(f.spoke.mock.calls.slice(1).map(call => call[2].playerId)).toEqual(['a']);
  resumes.forEach(resume => resume());
  await flush(); await f.delivery.dispose();
});

it('publishes one human-woken draft even if a private message arrives in between', async () => {
  const f = fixture('nominations');
  f.emit(f.event('3号', 'human', undefined, 20));
  await f.at(2000); await f.at(3800);
  f.emit(f.event('大家怎么想', 'human', undefined, 22));
  await f.at(5550);
  f.emit(f.event('私聊', 'human', 'a', 23));
  await f.at(7350); await f.at(9950);
  expect(f.sends.filter(row => row.receipt.channel === 'public').map(row => row.receipt.playerId)).toEqual(['b', 'a']);
  await f.delivery.dispose();
});

it.each(['speech', 'silent', 'failure'])('retries only transient prosecution failures and publishes one defense after %s', async mode => {
  const f = fixture('debate');
  f.setNomination(3, 2);
  if (mode === 'silent') f.spoke.mockImplementationOnce(async (_, __, call) => ({ ...call, answer: { silent: true }, update: {} }));
  if (mode === 'failure') f.spoke.mockRejectedValueOnce(Error('offline'));
  await f.at(0); await f.at(500); await f.at(501); await f.at(2000); await f.at(2500); await f.at(9000);
  expect(f.scheduled.map(({ seat, task }) => [seat, task.trigger])).toEqual(mode === 'failure'
    ? [[2, 'prosecute'], [2, 'prosecute'], [3, 'defense']] : [[2, 'prosecute'], [3, 'defense']]);
  expect(f.sends.filter(row => row.receipt.playerId === 'b')).toHaveLength(1);
  await f.delivery.dispose();
});

describe('court speech deadlines and confirmed publication', () => {
  it('prepares a defense at 4s and releases it at the 11s prosecution cap even if the provider ignores abort', async () => {
    const f = fixture('debate');
    f.setNomination(3, 2);
    f.setWindowFlags({ phaseDeadline: 30_000 });
    f.spoke.mockImplementationOnce(() => new Promise(() => {}));
    await f.at(0);
    await f.at(3999);
    expect(f.scheduled).toMatchObject([{ seat: 2, deadlineAt: 11_000 }]);
    await f.at(4000);
    expect(f.spoke.mock.calls[1]?.[2]).toMatchObject({ playerId: 'b', deadlineAt: 30_000, courtSpeechMinRemainingMs: 4500 });
    await f.at(10_999);
    expect(f.sends).toHaveLength(0);
    expect(f.seats.get('b')!.turns.read().revision).toBe(0);
    await f.at(11_000);
    expect(f.spoke.mock.calls[0]?.[2].signal?.aborted).toBe(true);
    expect(f.sends.map(row => row.receipt.playerId)).toEqual(['b']);
    expect(f.seats.get('b')!.turns.read().revision).toBe(1);
    await f.delivery.dispose();
  });

  it('refreshes a still-running prefetch once when the prosecution publishes with time in hand', async () => {
    const f = fixture('debate');
    f.setNomination(3, 2);
    f.setWindowFlags({ phaseDeadline: 30_000 });
    let prosecute!: () => void;
    f.spoke.mockImplementationOnce((_, __, call) => new Promise(resolve => {
      prosecute = () => resolve({ ...call, answer: { say: ['你之前提过三号。'] }, update: {} });
    })).mockImplementationOnce(() => new Promise(() => {}));
    await f.at(0);
    await f.at(4000);
    prosecute();
    await flush();
    await f.at(4100);
    expect(f.spoke.mock.calls[1]?.[2].signal?.aborted).toBe(true);
    await f.at(7000);
    expect(f.sends.map(row => row.receipt.playerId)).toEqual(['a', 'b']);
    expect(f.scheduled.map(row => row.task.trigger)).toEqual(['prosecute', 'defense', 'defense']);
    await f.delivery.dispose();
  });

  it('skips late prosecution, retries two failed defenses and still admits the final 4.5s window', async () => {
    const f = fixture('debate');
    f.setNomination(3, 2);
    f.setWindowFlags({ phaseDeadline: 30_000 });
    f.spoke.mockRejectedValueOnce(Error('busy')).mockRejectedValueOnce(Error('network'));
    for (const t of [15_001, 20_000, 25_500, 28_000]) await f.at(t);
    expect(f.scheduled.map(row => row.task.trigger)).toEqual(['defense', 'defense', 'defense']);
    expect(f.sends.map(row => row.receipt.playerId)).toEqual(['b']);
    expect(f.seats.get('b')!.turns.read().revision).toBe(1);
    await f.delivery.dispose();
  });

  it('starts the defense immediately upon a human accusation and waits for the first receipt before marking success', async () => {
    const f = fixture('debate');
    f.setNomination(3, 1);
    f.setWindowFlags({ phaseDeadline: 30_000 });
    await f.at(0);
    await f.at(2500);
    expect(f.spoke).not.toHaveBeenCalled();
    f.emit(f.event('三号昨天交代的验人和今天不同。'));
    await f.at(2501);
    expect(f.spoke).toHaveBeenCalledTimes(1);
    f.setBeforeAppend(async () => { throw new RoomError('rate-limited', 'chat is too frequent'); });
    await f.at(4500);
    expect(f.completed).toMatchObject([{ kind: 'failed' }]);
    f.setBeforeAppend(async () => {});
    await f.at(4501); await f.at(5600);
    expect(f.sends.map(row => row.receipt.playerId)).toEqual(['b']);
    await f.delivery.dispose();
  });
});

it('freezes optional nominations chat during an active decision but permits a human addressing one seat', async () => {
  const f = fixture('nominations', undefined, defaultMembers, { isNominationActive: () => true });
  await f.at(0);
  f.emit(f.event('大家说说自己的看法'));
  await f.at(1500);
  expect(f.scheduled).toEqual([]);
  f.emit(f.event('3号能对一下吗？', 'human', undefined, 10));
  await f.at(3000); await f.at(5000);
  expect(f.sends.map(row => row.receipt.playerId)).toEqual(['b']);
  await f.delivery.dispose();
});

it('counts a two-bubble group once, including the first answer to a human question', async () => {
  const f = fixture('nominations', undefined, [...defaultMembers, member('c', 4, true)], { timing: { ...fixtureTiming, breatheChainLimit: 4 } });
  f.spoke.mockImplementation(async (_, __, call) => ({ ...call, update: {},
    answer: { say: ['原话一', '请依次说说'], mentions: call.playerId === 'a' ? [3] : [2, 4] } }));
  f.emit(f.event('2号', 'human', undefined, 20));
  for (let t = 0; t <= 18_000; t += 100) await f.at(t);
  expect(f.completed.map(row => row.playerId)).toEqual(['a', 'b', 'a', 'c']);
  expect(f.sends).toHaveLength(8);
  expect(f.sends.at(-1)?.receipt.seq).toBe(28);
  expect(f.scheduled.map(row => row.playerId)).toEqual(['a', 'b', 'a', 'c']);
  await f.at(25_000);
  expect(f.scheduled.at(-1)?.playerId).toBe('b');
  await f.delivery.dispose();
});

it.each(['fresh', 'late'] as const)('handles a %s human question during the four-group breathing window', async order => {
  const f = fixture('nominations', undefined, [...defaultMembers, member('c', 4, true), member('d', 5, true)], { timing: { ...fixtureTiming, breatheChainLimit: 4 } });
  const next = { a: 3, b: 4, c: 5, d: 2 };
  f.spoke.mockImplementation(async (_, __, call) => ({ ...call, update: {},
    answer: { say: ['请继续'], mentions: [next[call.playerId as keyof typeof next]] } }));
  f.emit(f.event('2号怎么看', 'human', undefined, 10));
  let endedAt = 0;
  for (; endedAt <= 20_000; endedAt += 100) {
    await f.at(endedAt);
    if (f.sends.length === 3 && f.scheduled.length === 3) {
      // Leave a sequence number free for the human observation delivered after group four.
      f.emit(f.event('旁观者之间的私聊', 'story', 'guest', 100));
    }
    if (f.sends.length === 4) break;
  }
  expect(f.sends.map(row => row.receipt.playerId)).toEqual(['a', 'b', 'c', 'd']);
  expect(f.sends.at(-1)?.receipt.seq).toBe(101);
  if (order === 'late') f.spoke.mockImplementationOnce(async (_, __, call) => ({ ...call, update: {}, answer: { silent: true } }));
  const questionSeq = order === 'fresh' ? 102 : 99;
  f.emit(f.event('3号请解释', 'human', undefined, questionSeq));
  await f.at(endedAt + 1199);
  expect(f.scheduled).toHaveLength(4);
  await f.at(endedAt + 1200);
  expect(f.scheduled.at(-1)).toMatchObject({ playerId: 'b', opportunityId: JSON.stringify(['public', questionSeq]) });
  if (order === 'fresh') {
    await f.at(endedAt + 3550); await f.at(endedAt + 3551);
    expect(f.scheduled.at(-1)).toMatchObject({ playerId: 'c', opportunityId: JSON.stringify(['public', 103]) });
  } else {
    await f.at(endedAt + 6499);
    expect(f.scheduled).toHaveLength(5);
    await f.at(endedAt + 6500);
    expect(f.scheduled.at(-1)).toMatchObject({ playerId: 'a', opportunityId: JSON.stringify(['public', 101]) });
  }
  await f.delivery.dispose();
});

it.each(['immediate', 'late', 'late after phase change'] as const)('routes the final seq once with a fresh wake deadline for %s tail metadata', async mode => {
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
    deadlineAt: 5192 + fixtureTiming.optionalTurnDeadlineMs,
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
  expect(f.scheduled[1]).toMatchObject({ opportunityId: JSON.stringify(['public', 22]), deadlineAt: 5192 + fixtureTiming.optionalTurnDeadlineMs, playerId: 'b' });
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
    const staleAt = 5200 + fixtureTiming.wakeStaleMs;
    const restoredAt = recovery === 'expired' ? staleAt : recovery === 'just before expiry' ? staleAt - 1 : 5300;
    await f.at(restoredAt);
    f.setStage('nominations');
    await f.at(restoredAt + 1);

    if (recovery === 'same phase' || recovery === 'just before expiry') {
      expect(f.scheduled.filter(row => row.opportunityId === JSON.stringify(['public', 22]))).toMatchObject([{
        deadlineAt: restoredAt + fixtureTiming.optionalTurnDeadlineMs, playerId: 'b',
      }]);
    } else expect(f.scheduled.filter(row => row.opportunityId === JSON.stringify(['public', 22]))).toEqual([]);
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

it('lets a human mention a seat that already spoke twice in the window', async () => {
  const f = fixture('nominations');
  f.setAfterAppend(async () => {});
  for (const [i, t] of [0, 5000, 10000].entries()) {
    f.emit(f.event('2号请再说说', 'human', undefined, 10 * (i + 1)));
    await f.at(t + 1750); await f.at(t + 3550);
    if (i < 2) await f.at(t + 5000);
  }
  expect(f.sends.map(row => row.receipt.playerId)).toEqual(['a', 'a', 'a']);
  await f.delivery.dispose();
});

it('allows a return role anchor after one turn and drops it without a cold substitute after two', async () => {
  const f = fixture('nominations', undefined, [...defaultMembers, member('c', 4, true)]);
  const a = f.seats.get('a')!;
  const facts = a.facts();
  vi.spyOn(a, 'facts').mockReturnValue({ ...facts, self: { ...facts.self, role: 'empath' } });
  f.spoke.mockImplementation(async (_, __, call) => ({ ...call, update: {},
    answer: call.playerId === 'a' ? { say: ['问三号'], mentions: [3] } : { say: ['共情者怎么看？'] } }));
  f.emit(f.event('开始', 'a', undefined, 20));
  for (let t = 0; t <= 10_000; t += 100) await f.at(t);
  expect(f.sends.map(row => row.receipt.playerId)).toEqual(['b', 'a', 'b']);
  expect(f.scheduled.map(row => row.playerId)).toEqual(['b', 'a', 'b']);
  await f.delivery.dispose();
});

it('inserts a delayed group receipt before a newer AI speaker and deduplicates its metadata', async () => {
  const f = fixture('nominations');
  const a = f.seats.get('a')!;
  const facts = a.facts();
  vi.spyOn(a, 'facts').mockReturnValue({ ...facts, self: { ...facts.self, role: 'empath' } });
  let published!: ChatEvent, acknowledge!: () => void;
  f.setAfterAppend(row => new Promise(resolve => { published = row; acknowledge = resolve; }));
  f.spoke.mockImplementationOnce(async (_, __, call) => ({ ...call, answer: { say: ['问真人'], mentions: [1] }, update: {} }));
  f.emit(f.event('2号', 'human', undefined, 20));
  await f.at(1750); await f.at(3550);
  expect(f.completed).toHaveLength(0);
  f.emit(f.event('共情者怎么看？', 'b', undefined, 22));
  f.emit(published); f.emit(published);
  acknowledge();
  await f.at(3551);
  expect(f.scheduled.map(row => row.playerId)).toEqual(['a', 'a']);
  await f.delivery.dispose();
});

it('chooses a zero-count cold listener even when an earlier seat has never generated a draft', async () => {
  const f = fixture('nominations', undefined, [...defaultMembers, member('c', 4, true)]);
  f.emit({ ...f.event('我听到了', 'a', undefined, 10), recipients: ['a'] });
  f.emit(f.event('还有吗', 'c', undefined, 11));
  await f.at(0);
  expect(f.scheduled.map(row => row.playerId)).toEqual(['b']);
  await f.delivery.dispose();
});

it.each([false, true])('counts ordered, distinct human lines even during a snapshot outage (new line=%s)', async newLine => {
  const f = fixture('nominations');
  const a = f.seats.get('a')!;
  const facts = a.facts();
  vi.spyOn(a, 'facts').mockReturnValue({ ...facts, self: { ...facts.self, role: 'empath' } });
  for (const seq of [10, 11]) f.emit({ ...f.event('发言', 'a', undefined, seq), recipients: ['a'] });
  const missing = [...f.seats.values()].map(seat => vi.spyOn(seat, 'snapshot').mockReturnValue(undefined));
  for (const seq of newLine ? [14, 12, 13, 13] : [12, 12, 12]) f.emit(f.event('记下了', 'human', undefined, seq));
  missing.forEach(cache => cache.mockRestore());
  f.emit(f.event('共情者怎么看', 'b', undefined, 15));
  await f.at(0);
  expect(f.scheduled.filter(row => row.opportunityId === JSON.stringify(['public', 15])).map(row => row.playerId))
    .toEqual(newLine ? ['a'] : []);
  await f.delivery.dispose();
});

it('rotates ambient speech to a seat outside the recent window before applying its normal tie-break', async () => {
  const f = fixture('chat', undefined, [...defaultMembers, member('c', 4, true)], { timing: ambientOnlyTiming });
  f.nextDay();
  for (const [i, id] of ['a', 'b'].entries()) f.emit({ ...f.event('发言', id, undefined, 10 + i), recipients: [id] });
  await f.at(0);
  expect(f.scheduled.map(row => row.playerId)).toEqual(['c']);
  await f.delivery.dispose();
});

it('starts a debounced wake at the cap even when the human just added another short line', async () => {
  const f = fixture('nominations');
  f.emit(f.event('2号', 'human', undefined, 1));
  for (const [index, t] of [1000, 2000, 2900].entries()) {
    await f.at(t);
    f.emit(f.event('继续', 'human', undefined, index + 2));
  }
  await f.at(2999);
  expect(f.spoke).not.toHaveBeenCalled();
  await f.at(3000);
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
  f.setWindowFlags({ executionResolved: true });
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

it('limits prosecution to one bubble without trailing into the vote window', async () => {
  const f = fixture('debate');
  f.setNomination(3, 2);
  f.spoke.mockImplementationOnce(async (_, __, call) => ({ ...call, answer: { say: ['理由一', '理由二'] }, update: {} }));
  await f.at(0); await f.at(1000);
  f.setStage('vote');
  await f.at(2435);
  expect(f.sends.map(row => row.body)).toEqual(['理由一']);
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

it('caps autonomous speech at eighteen accepted groups per day and reopens on the next day', async () => {
  const f = fixture();
  for (let t = 0; t <= 250_000; t += 500) await f.at(t);
  expect(f.sends).toHaveLength(2 + 18);
  expect(f.completed.filter(row => row.task.trigger === 'proactive' && row.kind === 'speech-ready')).toHaveLength(18);
  f.nextDay();
  for (let t = 251_000; t <= 254_000; t += 500) await f.at(t);
  expect(f.sends).toHaveLength(2 + 19);
  await f.delivery.dispose();
});

it.each(['prosecute', 'defense'] as const)('consumes a human court question answered by %s, then honors a later follow-up', async trigger => {
  const f = fixture('debate');
  if (trigger === 'defense') f.setNomination(2, 1);
  else f.setNomination(1, 2);
  f.emit(f.event('2号，能解释一下刚才的读数吗？', 'human', undefined, 7));
  for (const t of [0, 1000, 1200, 4000]) await f.at(t);
  expect(f.scheduled.map(row => row.task.trigger)).toEqual([trigger]);
  expect(f.sends.map(row => row.receipt.playerId)).toEqual(['a']);
  f.emit(f.event('2号，接下来你准备查谁？', 'human', undefined, 10));
  await f.at(5200); await f.at(7100);
  expect(f.scheduled.map(row => row.task.trigger)).toEqual([trigger, 'reply']);
  expect(f.sends).toHaveLength(2);
  await f.delivery.dispose();
});

it('answers a new human seat mention after the two court beats have finished', async () => {
  const f = fixture('debate');
  f.setNomination(3, 2);
  for (const t of [0, 1000, 1001, 4200]) await f.at(t);
  f.emit(f.event('2号能再讲一句吗？', 'human', undefined, 10));
  await f.at(5950); await f.at(7750);
  expect(f.scheduled.map(row => [row.task.trigger, row.playerId])).toEqual([
    ['prosecute', 'a'], ['defense', 'b'], ['reply', 'a'],
  ]);
  await f.delivery.dispose();
});

it('uses structured nomination for defense after waiting at most 8s for a human accusation', async () => {
  const f = fixture('debate');
  f.setNomination(3);
  await f.at(0); await f.at(7999);
  expect(f.scheduled).toEqual([]);
  await f.at(8000); await f.at(9000);
  expect(f.scheduled.map(({ seat, task }) => [seat, task.trigger])).toEqual([[3, 'defense']]);
  expect(f.sends).toHaveLength(1);
  f.delivery.dispose();
});

describe.each([
  ['busy', { busy: true }],
  ['declaration', { pendingDeclaration: { actor: 1, ability: 'slayer', target: 2, intentId: 'intent' } }],
  ['review', { pendingDeclarationReview: { id: 'review', actor: 1, day: 1, claim: { type: 'slayer', target: 2, intentId: 'intent' } } }],
  ['resolved', { executionResolved: true }],
  ['executed', { executedToday: true }],
] as const)('AI relay while nominations are %s', (_, flags) => {
  it.each(['schedule', 'generation', 'append'] as const)('checks the optional discussion window at %s', async boundary => {
    const f = fixture('nominations');
    let finish!: () => void;
    f.spoke.mockImplementationOnce((_, __, call) => new Promise(resolve => {
      finish = () => resolve({ ...call, update: {}, answer: { say: ['回应'] } });
    }));
    if (boundary === 'schedule') f.setWindowFlags(flags);
    f.emit(f.event('大家怎么看', 'b', undefined, 20));
    await f.at(0);
    if (boundary === 'schedule') {
      expect(f.scheduled).toEqual([]);
      expect(f.spoke).not.toHaveBeenCalled();
    } else {
      expect(f.scheduled).toMatchObject([{ playerId: 'a', opportunityId: JSON.stringify(['public', 20]) }]);
      expect(f.spoke).toHaveBeenCalledTimes(1);
      if (boundary === 'generation') f.setWindowFlags(flags);
      else f.setAppendFlags(flags);
      finish();
      await f.at(1800);
      expect(f.completed).toMatchObject([{ kind: boundary === 'append' ? 'failed' : 'cancelled', playerId: 'a' }]);
    }
    expect(f.sends).toEqual([]);
    await f.delivery.dispose();
  });
});

it('keeps a human-directed reply available during nomination review', async () => {
  const f = fixture('nominations');
  f.setWindowFlags({ busy: true });
  f.emit(f.event('2号怎么看', 'human', undefined, 20));
  await f.at(1750); await f.at(3550);
  expect(f.sends.map(row => row.receipt.playerId)).toEqual(['a']);
  await f.delivery.dispose();
});

it('opens nominations for public discussion only while awaiting a nomination and before execution', async () => {
  const f = fixture('nominations', createRoomAiBudget());
  for (const [i, flags] of [{ executedToday: true }, { executionResolved: true }, { busy: true }].entries()) {
    f.setWindowFlags(flags);
    await f.at(i);
  }
  f.setWindowFlags({});
  f.setNomination(3);
  await f.at(3);
  expect(f.scheduled).toEqual([]);
  f.finishNomination();
  await f.at(4);
  await f.at(4003);
  expect(f.scheduled).toEqual([]);
  await f.at(4004);
  expect(f.scheduled.map(row => row.task.channel)).toEqual(['public']);
  f.setAppendFlags({ executionResolved: true });
  await f.at(6000);
  expect(f.sends).toEqual([]);
  await f.delivery.dispose();
});

it('continues ambient opportunities during continuous public typing', async () => {
  const f = fixture('chat', undefined, defaultMembers, { timing: ambientOnlyTiming });
  f.nextDay();
  f.delivery.noteHumanTyping('human');
  await f.at(0);
  f.delivery.noteHumanTyping('human');
  await f.at(1500);
  expect(f.scheduled).toMatchObject([{ seat: 2, task: { trigger: 'opening' }, deadlineAt: fixtureTiming.optionalTurnDeadlineMs }]);
  expect(f.sends).toHaveLength(1);
  f.delivery.dispose();
});

it('keeps rotating ambient opportunities when every candidate stays silent', async () => {
  const f = fixture('chat', undefined, defaultMembers, { timing: ambientOnlyTiming });
  f.nextDay();
  f.spoke.mockImplementation(async (_, __, call) => ({ ...call, answer: { silent: true }, update: {} }));
  for (let t = 0; t < 18; t++) {
    await f.at(t * 2000);
    await f.at(t * 2000 + 1999);
  }
  expect(f.scheduled.map(row => row.seat)).toEqual(Array.from({ length: 19 }, (_, i) => i % 2 ? 3 : 2));
  expect(new Set(f.scheduled.map(row => row.requestId)).size).toBe(19);
  expect(f.scheduled.some(row => row.task.prompt?.includes('安静一阵'))).toBe(true);
  expect(f.completed.every(row => row.kind === 'silent')).toBe(true);
  await f.delivery.dispose();
});

it.each(['silent', 'failed'] as const)('lets a healthy seat speak again after the other seats attempt and remain %s', async outcome => {
  const f = fixture('chat', undefined, [...defaultMembers, member('c', 4, true)], { timing: ambientOnlyTiming });
  f.nextDay();
  // Drive ambient selection without introducing wakes from the completed group.
  f.setAfterAppend(async () => {});
  f.spoke.mockImplementation(async (_, __, call) => {
    if (call.playerId === 'a' && outcome === 'failed') throw Error('offline');
    return { ...call, answer: call.playerId === 'b' ? { say: ['公开结论。'] } : { silent: true }, update: {} };
  });
  const [gap] = fixtureTiming.ambientGapMs;
  const retry = fixtureTiming.retryAmbientGapMs[0];
  const returnAt = retry + 1800 + gap;
  for (const t of [0, retry - 1, retry, retry + 1800, returnAt, returnAt + retry, returnAt + 2 * retry,
    returnAt + 2 * retry + 1800]) await f.at(t);
  expect(f.scheduled.map(row => row.playerId)).toEqual(['a', 'b', 'c', 'a', 'b']);
  expect(f.completed.map(row => [row.playerId, row.kind])).toEqual([
    ['a', outcome], ['b', 'speech-ready'], ['c', 'silent'], ['a', outcome], ['b', 'speech-ready'],
  ]);
  expect(f.sends.map(row => row.receipt.playerId)).toEqual(['b', 'b']);
  await f.delivery.dispose();
});

it('continues public discussion when two seats fail throughout the day-one opening and ambient rotation', async () => {
  const members = Array.from({ length: 8 }, (_, index) => member('ai-' + (index + 1), index + 1, true));
  const f = fixture('chat', undefined, [...members, member('story', null)], { random: () => 0.5 });
  f.setAfterAppend(async () => {});
  f.spoke.mockImplementation(async (_, __, call) => {
    if (call.playerId === 'ai-4' || call.playerId === 'ai-7') throw Error('invalid model output');
    return { ...call, update: {}, answer: { say: ['继续对账。'] } };
  });
  for (let at = 0; at <= 180_000; at += 500) await f.at(at);
  const ambient = f.completed.filter(row => row.task.trigger === 'proactive');
  expect(ambient.some(row => row.kind === 'speech-ready')).toBe(true);
  expect(f.sends.length).toBeGreaterThan(8);
  expect(new Set(ambient.filter(row => row.kind === 'speech-ready').map(row => row.playerId)).size).toBeGreaterThan(1);
  await f.delivery.dispose();
});

it('uses attempt order for a cold AI relay instead of repeatedly waking a failed seat', async () => {
  const f = fixture('chat', undefined, [...defaultMembers, member('c', 4, true)], { timing: ambientOnlyTiming });
  f.nextDay();
  f.spoke.mockImplementation(async (_, __, call) => {
    if (call.playerId === 'a') throw Error('invalid model output');
    return { ...call, update: {}, answer: { say: ['继续核对。'] } };
  });
  for (let at = 0; at <= 60_000; at += 200) await f.at(at);
  const relays = f.completed.filter(row => JSON.parse(row.opportunityId)[0] === 'public');
  expect(relays.some(row => row.kind === 'speech-ready')).toBe(true);
  expect(f.sends.filter(row => row.receipt.playerId === 'b').length).toBeGreaterThan(1);
  expect(f.sends.filter(row => row.receipt.playerId === 'c').length).toBeGreaterThan(1);
  await f.delivery.dispose();
});

it('clears the spoken seats on the next day while keeping the public attempt order', async () => {
  const f = fixture('chat', undefined, defaultMembers, { timing: ambientOnlyTiming });
  f.nextDay();
  f.setAfterAppend(async () => {});
  f.spoke.mockImplementationOnce(async (_, __, call) => ({ ...call, answer: { silent: true }, update: {} }));
  f.spoke.mockImplementationOnce(async (_, __, call) => ({ ...call, answer: { say: ['公开结论。'] }, update: {} }));
  f.spoke.mockImplementationOnce(async (_, __, call) => ({ ...call, answer: { silent: true }, update: {} }));
  const [gap] = fixtureTiming.ambientGapMs;
  for (const t of [0, 2000, 3800, 3800 + gap]) await f.at(t);
  expect(f.completed.map(row => [row.playerId, row.kind])).toEqual([
    ['a', 'silent'], ['b', 'speech-ready'], ['a', 'silent'],
  ]);
  f.nextDay();
  await f.at(3801 + gap);
  expect(f.scheduled.map(row => row.playerId)).toEqual(['a', 'b', 'a', 'b']);
  await f.delivery.dispose();
});

it('keeps a seat eligible on the next day after its old public write completes late', async () => {
  const f = fixture('chat', undefined, defaultMembers, { timing: ambientOnlyTiming });
  f.nextDay();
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
  await f.at(1501 + fixtureTiming.ambientGapMs[0]);
  expect(f.scheduled.map(row => row.playerId)).toEqual(['a', 'b', 'a']);
  await f.delivery.dispose();
});

it.each(['direct', 'evil'] as const)('keeps a %s reply speaker eligible for the public opener', async channel => {
  const f = fixture('nominations');
  f.nextDay();
  f.setWindowFlags({ executionResolved: true });
  if (channel === 'direct') f.emit(f.event('私下说。', 'human', 'a'));
  else {
    f.setWindowFlags({ executionResolved: true, evilChat: { members: [{ accountId: 'human', displayName: 'human' }, { accountId: 'a', displayName: 'a' }] } });
    const event = f.event('群内计划。');
    f.emit({ ...event, channel: 'evil', recipients: ['human', 'a', 'story'], entry: { ...event.entry, group: 'evil' } });
  }
  await f.at(2000);
  await f.at(4000);
  expect(f.completed).toMatchObject([{ playerId: 'a', kind: 'speech-ready', task: { channel } }]);
  f.setStage('chat');
  await f.at(4001);
  expect(f.scheduled.filter(row => row.task.channel === 'public').map(row => [row.playerId, row.task.trigger]))
    .toEqual([['a', 'opening'], ['b', 'opening']]);
  await f.delivery.dispose();
});

it.each([
  { channel: 'public', source: 'refreshed snapshot', flags: { busy: true } },
  { channel: 'public', source: 'append snapshot', flags: { pendingDeclaration: { actor: 1, ability: 'slayer', target: 2, intentId: 'intent' } } },
  { channel: 'direct', source: 'refreshed snapshot', flags: { pendingDeclarationReview: { id: 'review', actor: 1, day: 1, claim: { type: 'slayer', target: 2, intentId: 'intent' } } } },
  { channel: 'direct', source: 'append snapshot', flags: { busy: true } },
] as const)('does not append a prepared optional $channel turn when its $source closes the window', async ({ channel, source, flags }) => {
  const timing = channel === 'direct' ? { ...ambientOnlyTiming, ambientTurnsPerDay: 0, directStartDelayMs: 0 } : ambientOnlyTiming;
  const f = fixture('chat', channel === 'direct' ? createRoomAiBudget(timing) : undefined, defaultMembers, { timing });
  f.nextDay();
  if (channel === 'direct') privateRole(f, 'a', 'empath');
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

it('publishes a prepared write when only journalHead advances while the authoritative append is suspended', async () => {
  const f = fixture();
  let resume!: () => void;
  f.setBeforeAppend(() => new Promise(resolve => { resume = resolve; }));
  await f.at(0);
  await f.at(3000);
  f.setAppendFlags({ journalHead: 7 });
  resume();
  await flush();
  expect(f.sends).toHaveLength(1);
  expect(f.seats.get('a')!.turns.read().revision).toBe(1);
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
  const f = fixture('chat', undefined, defaultMembers, { timing: ambientOnlyTiming });
  f.nextDay();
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
  f.setWindowFlags({ executionResolved: true });
  f.emit(f.event('B 是好人吗？', sender, 'a'));
  await f.at(0); await f.at(2000);
  expect(f.scheduled).toHaveLength(1);
  expect(f.scheduled[0]).toMatchObject({ seat: 2, requestTask: 'human-private-chat',
    task: { channel: 'direct', trigger: 'reply', to: sender === 'human' ? 1 : { kind: sender === 'story' ? 'storyteller' : 'spectator', id: sender, name: sender } } });
  expect(f.sends[0]?.receipt).toMatchObject({ playerId: 'a', channel: 'direct', peerAccountId: sender });
  f.delivery.dispose();
});

it.each(['current', 'expired', 'left', 'not addressed'] as const)('rechecks a whisper sent before the seat refreshes at dawn (%s)', async state => {
  const f = fixture('nominations');
  f.setWindowFlags({ executionResolved: true });
  f.setSnapshotDay('a', 1);
  f.nextDay();
  const whisper = f.event('刚天亮。', 'human', 'a');
  f.emit(state === 'not addressed' ? { ...whisper, recipients: ['human'] } : whisper);
  if (state === 'expired') f.nextDay();
  if (state === 'left') f.leave('human');
  f.setSnapshotDay('a', state === 'expired' ? 3 : 2);
  await f.at(0);
  await f.at(2000);
  expect(f.scheduled.filter(item => item.task.channel === 'direct').map(item => item.playerId))
    .toEqual(state === 'current' ? ['a'] : []);
  await f.delivery.dispose();
});

it('replaces an unsent reply to the same private conversation when a newer message arrives', async () => {
  const f = fixture('nominations');
  f.setWindowFlags({ executionResolved: true });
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

describe('AI whisper initiation', () => {
  const whisperTiming = { ...fixtureTiming, ambientTurnsPerDay: 0, laterDayOpeningSeats: 0, directConversationsPerDay: 3 };
  const whispers = (f: ReturnType<typeof fixture>) => f.scheduled.filter(row => row.requestTask === 'ai-private-chat');

  it('keeps human invitations at least 75s apart after publication, at most twice daily, and yields to typing', async () => {
    const budget = createRoomAiBudget(whisperTiming);
    const f = fixture('chat', budget, [...defaultMembers, member('c', 4, true)], { timing: whisperTiming });
    f.nextDay();
    for (const id of ['a', 'b', 'c']) await planWhisper(f, id, 1);
    const invitations = () => f.sends.filter(row => row.receipt.peerAccountId === 'human');
    await f.at(0);
    f.setClock(22_000);
    f.delivery.noteHumanTyping('human');
    await f.at(25_000); await f.at(29_999);
    expect(f.scheduled).toHaveLength(0);
    await f.at(30_000);
    expect(f.scheduled[0]).toMatchObject({ requestTask: 'human-private-chat', task: { to: 1, channel: 'direct' } });
    f.setClock(31_000);
    f.delivery.noteHumanTyping('human');
    await f.at(38_999);
    expect(invitations()).toEqual([]);
    await f.at(39_000);
    await f.at(113_999);
    expect(f.scheduled).toHaveLength(1);
    await f.at(114_000); await f.at(115_800);
    await f.at(190_800); await f.at(200_000);
    expect(invitations().map(row => row.receipt.playerId)).toEqual(['a', 'b']);
    expect(f.scheduled).toHaveLength(2);
    await f.delivery.dispose();
  });

  it('does not invent a purpose and allows only one early information lead', async () => {
    const f = fixture('chat', createRoomAiBudget(whisperTiming), defaultMembers, { timing: whisperTiming });
    f.nextDay();
    await f.at(0);
    await f.at(25_000);
    expect(f.scheduled).toHaveLength(0);
    privateRole(f, 'a', 'empath');
    privateRole(f, 'b', 'empath');
    await f.at(26_000);
    expect(f.scheduled[0]?.task).toMatchObject({ to: 3, prompt: expect.stringContaining('相邻存活玩家') });
    await f.at(28_000); await f.at(58_000); await f.at(90_000);
    f.nextDay();
    await f.at(100_000); await f.at(130_000);
    expect(f.scheduled.filter(row => row.task.trigger === 'proactive' && row.task.channel === 'direct')).toHaveLength(1);
    await f.delivery.dispose();
  });

  it('does not send to a dead target or restart a conversation that the human has already opened', async () => {
    const f = fixture('chat', createRoomAiBudget(whisperTiming), defaultMembers, { timing: whisperTiming });
    f.nextDay();
    await planWhisper(f, 'a', 1);
    await planWhisper(f, 'b', 2);
    f.emit(f.event('我先问你件事。', 'human', 'a'));
    await f.at(0); await f.at(2100); await f.at(5000);
    f.markDead('a');
    await f.at(25_000);
    expect(f.scheduled.map(row => row.task.trigger)).toEqual(['reply']);
    await f.delivery.dispose();
  });

  it('waits 25 seconds from chat entry and 15 seconds between distinct intents across stage changes', async () => {
    const f = fixture('nominations', createRoomAiBudget(whisperTiming), defaultMembers, { timing: whisperTiming });
    f.nextDay();
    await planWhisper(f, 'a', 3);
    await planWhisper(f, 'b', 1);
    f.spoke.mockImplementation(async (_, __, call) => ({ ...call, update: {}, answer: { silent: true } }));
    await f.at(0);
    f.setStage('chat');
    await f.at(5000);
    await f.at(29_999);
    expect(whispers(f)).toEqual([]);
    await f.at(30_000);
    expect(whispers(f)).toHaveLength(1);
    expect(whispers(f)[0]?.task.prompt).toContain('核对首夜读数');

    f.setStage('nominations');
    await f.at(35_000);
    f.setStage('chat');
    await f.at(44_999);
    const direct = () => f.scheduled.filter(row => row.task.channel === 'direct');
    expect(direct()).toHaveLength(1);
    await f.at(45_000);
    expect(direct()).toHaveLength(2);

    f.nextDay();
    f.setStage('nominations');
    await f.at(140_000);
    f.setStage('chat');
    await f.at(145_000);
    await f.at(169_999);
    expect(direct()).toHaveLength(2);
    await f.at(170_000);
    expect(direct()).toHaveLength(2);
    await planWhisper(f, 'a', 3);
    await f.at(170_001);
    expect(direct()).toHaveLength(3);
    await f.delivery.dispose();
  });

  it.each(['wake', 'ambient'] as const)('schedules a public %s before an eligible whisper', async source => {
    const timing = { ...whisperTiming, directStartDelayMs: 0, ambientTurnsPerDay: source === 'ambient' ? 1 : 0 };
    const f = fixture('chat', createRoomAiBudget(timing), defaultMembers, { timing });
    f.nextDay();
    await planWhisper(f, 'a', 3);
    if (source === 'wake') f.emit(f.event('2号请先说。'));
    await f.at(0);
    if (source === 'wake') await f.at(1750);
    expect(f.scheduled.map(row => row.task.channel)).toEqual(['public']);
    await f.at(5500);
    await f.at(5501);
    expect(f.scheduled.map(row => row.task.channel)).toEqual(['public', 'direct']);
    await f.delivery.dispose();
  });

  it('keeps one optional slot for public speech while a whisper is in flight', async () => {
    const timing = { ...whisperTiming, directStartDelayMs: 0, optionalConcurrentRequests: 2, ambientTurnsPerDay: 2 };
    const budget = createRoomAiBudget(timing);
    const f = fixture('chat', budget, [...defaultMembers, member('c', 4, true)], { timing });
    f.nextDay();
    await planWhisper(f, 'a', 3);
    const finish = new Map<string, () => void>();
    f.spoke.mockImplementation(async (_, __, call) => {
      const release = await budget.admit(call.playerId, 2, call.requestTask, call.requestId,
        { estimatedInputTokens: 100, maxOutputTokens: 100 }, call.signal ?? new AbortController().signal);
      if (!release) throw Error('budget denied');
      try {
        await new Promise<void>(resolve => { finish.set(call.requestTask, resolve); });
        return { ...call, answer: { silent: true }, update: {} };
      } finally {
        finish.delete(call.requestTask);
        release();
      }
    });

    await f.at(0);
    await f.at(1);
    expect(f.scheduled.map(row => row.requestTask)).toEqual(['public-chat']);
    expect(budget.availableOptionalSlots()).toBe(1);
    finish.get('public-chat')!();
    await flush();

    await f.at(2);
    expect(f.scheduled.map(row => row.requestTask)).toEqual(['public-chat', 'ai-private-chat']);
    expect(budget.availableOptionalSlots()).toBe(1);
    f.emit(f.event('3号请说。', 'c', undefined, 20));
    await f.at(3);
    expect([...finish.keys()]).toEqual(['ai-private-chat', 'public-chat']);
    expect(f.scheduled.at(-1)).toMatchObject({ playerId: 'b', opportunityId: JSON.stringify(['public', 20]) });
    expect(budget.availableOptionalSlots()).toBe(0);
    expect(budget.statistics()).toMatchObject({ admitted: 3, denied: 0, aiWhisperAttempts: 1 });

    for (const release of finish.values()) release();
    await f.delivery.dispose();
  });

  it('keeps the conversation quota available until public concurrency can be reserved', async () => {
    const timing = { ...whisperTiming, directStartDelayMs: 0, optionalConcurrentRequests: 2, directConversationsPerDay: 1 };
    const budget = createRoomAiBudget(timing);
    const release = budget.reserve('a', 2, 'public-chat', 'held', { estimatedInputTokens: 100, maxOutputTokens: 100 });
    if (!release) throw Error('public budget denied');
    const f = fixture('chat', budget, defaultMembers, { timing });
    f.nextDay();
    await planWhisper(f, 'a', 3);
    await f.at(0);
    expect(whispers(f)).toEqual([]);
    expect(budget.canOpenWhisper(2)).toBe(true);
    release();
    await f.at(1);
    expect(whispers(f)).toHaveLength(1);
    expect(budget.canOpenWhisper(2)).toBe(false);
    await f.delivery.dispose();
  });

  it('keeps the conversation quota available when the chat deadline has passed', async () => {
    const timing = { ...whisperTiming, directStartDelayMs: 0, directConversationsPerDay: 1 };
    const budget = createRoomAiBudget(timing);
    const f = fixture('chat', budget, defaultMembers, { timing });
    f.nextDay();
    await planWhisper(f, 'a', 3);
    await f.at(800_000);
    expect(whispers(f)).toEqual([]);
    expect(budget.canOpenWhisper(2)).toBe(true);
    await f.delivery.dispose();
  });
});

describe('authorized evil huddle', () => {
  const timing = { ...ambientOnlyTiming, ambientTurnsPerDay: 0, directConversationsPerDay: 0 };
  const members = [...defaultMembers, member('p4', 4), member('p5', 5), member('p6', 6), member('p7', 7)];
  const evilChat = { members: ['a', 'b'].map(accountId => ({ accountId, displayName: accountId })) };
  const start = (roster = members) => {
    const f = fixture('chat', createRoomAiBudget(timing), roster, { timing });
    privateRole(f, 'a', 'poisoner', 'evil');
    privateRole(f, 'b', 'imp', 'evil');
    return f;
  };
  const huddles = (f: ReturnType<typeof fixture>) => f.scheduled.filter(row => row.task.channel === 'evil');
  const throughOpening = async (f: ReturnType<typeof fixture>) => {
    for (const at of [0, 3000, 6000, 9000, 19_999]) await f.at(at);
    expect(huddles(f)).toEqual([]);
  };

  it('lets the demon assign three bluffs and one teammate confirm after publication', async () => {
    const f = start();
    f.setWindowFlags({ evilChat });
    await throughOpening(f);
    await f.at(20_000); await f.at(21_799);
    expect(huddles(f)).toMatchObject([{ playerId: 'b', requestTask: 'ai-private-chat',
      task: { trigger: 'proactive', prompt: expect.stringContaining('三个不在场伪装') } }]);
    for (const at of [21_800, 21_801, 24_000, 28_000, 45_000, 80_000]) await f.at(at);
    expect(huddles(f).map(row => row.playerId)).toEqual(['b', 'a']);
    expect(f.sends.filter(row => row.receipt.channel === 'evil').map(row => row.receipt.playerId)).toEqual(['b', 'a']);
    await f.delivery.dispose();
  });

  it.each([5, 6, 7])('requires a seven-seat table and a current authorized roster (%i seats)', async n => {
    const f = start(members.filter(row => row.seat === null || row.seat <= n));
    if (n < 7) f.setWindowFlags({ evilChat });
    await throughOpening(f);
    await f.at(25_000); await f.at(35_000);
    expect(huddles(f)).toEqual([]);
    await f.delivery.dispose();
  });

  it('drops an unreleased draft when authorization is withdrawn, without waking a reply', async () => {
    const f = start();
    f.setWindowFlags({ evilChat });
    await throughOpening(f);
    await f.at(20_000);
    f.setWindowFlags({});
    await f.at(25_000); await f.at(35_000);
    expect(huddles(f)).toHaveLength(1);
    expect(f.sends.filter(row => row.receipt.channel === 'evil')).toEqual([]);
    await f.delivery.dispose();
  });

  it('reopens only on a later endgame or an allied dawn death, with an alive minion taking over', async () => {
    const f = start();
    f.setWindowFlags({ evilChat });
    f.nextDay();
    await f.at(0); await f.at(30_000);
    expect(huddles(f)).toEqual([]);
    f.nextDay();
    f.markDead('b');
    f.setWindowFlags({ evilChat, dawn: { day: 3, deaths: [3] } });
    await f.at(40_000); await f.at(60_000); await f.at(64_000);
    expect(huddles(f).map(row => row.playerId)).toEqual(['a']);
    f.nextDay();
    f.markDead('p7');
    f.setWindowFlags({ evilChat });
    await f.at(70_000); await f.at(90_000);
    expect(huddles(f).map(row => row.playerId)).toEqual(['a', 'a']);
    await f.delivery.dispose();
  });
});

it('consumes the intended AI pair once per day and classifies the reply by actual participants', async () => {
  const budget = createRoomAiBudget({ ...fixtureTiming, directConversationsPerDay: 1 });
  const f = fixture('chat', budget, defaultMembers, { timing: { ...fixtureTiming, ambientTurnsPerDay: 0 } });
  const direct = () => f.scheduled.filter(row => row.task.channel === 'direct');
  await planWhisper(f, 'a', 3);
  for (const at of [0, 1500, 3300, 24_999]) await f.at(at);
  expect(direct()).toEqual([]);
  for (const at of [25_000, 26_800, 26_801, 28_801]) await f.at(at);
  expect(direct().map(({ playerId, task, requestTask }) => [playerId, task.trigger, requestTask])).toEqual([
    ['a', 'proactive', 'ai-private-chat'], ['b', 'reply', 'ai-private-chat'],
  ]);
  f.nextDay();
  await planWhisper(f, 'b', 2);
  for (const at of [60_000, 61_500, 63_300, 105_000]) await f.at(at);
  expect(direct().at(-1)).toMatchObject({ playerId: 'b', task: { trigger: 'proactive', channel: 'direct', to: 2 } });
  f.delivery.dispose();
});

it('completes all four day-one opening slots under real optional concurrency budget without whisper starvation', async () => {
  const fiveAi = [...defaultMembers, member('c', 4, true), member('d', 5, true), member('e', 6, true)];
  const budget = createRoomAiBudget({ ...fixtureTiming, directConversationsPerDay: 3, optionalConcurrentRequests: 2 });
  const f = fixture('chat', budget, fiveAi, { timing: { ...fixtureTiming, directConversationsPerDay: 3, optionalConcurrentRequests: 2, ambientTurnsPerDay: 0 } });
  const pending = new Map<string, () => void>();
  f.spoke.mockImplementation(async (_, task, call) => {
    const release = await budget.admit(call.playerId, 1, call.requestTask, call.requestId,
      { estimatedInputTokens: 15_000, maxOutputTokens: 4096 }, call.signal ?? new AbortController().signal);
    if (!release) throw new Error('budget denied');
    try {
      await new Promise<void>(resolve => { pending.set(call.requestId, resolve); });
      return { ...call, update: {}, answer: { say: [`${call.playerId}-${task.trigger}`] } };
    } finally {
      pending.delete(call.requestId);
      release();
    }
  });
  for (let t = 0; t <= 20_000; t += 200) {
    await f.at(t);
    for (const [id, finish] of [...pending]) {
      pending.delete(id);
      finish();
    }
    await flush();
  }
  const publicOpenings = f.sends.filter(row => row.receipt.channel === 'public').map(row => row.receipt.playerId);
  expect(publicOpenings).toEqual(['a', 'b', 'c', 'd']);
  expect(budget.statistics().denied).toBe(0);
  await f.delivery.dispose();
});

it('reserves three AI private conversations and two physical attempts per conversation', async () => {
  const budget = createRoomAiBudget({ ...fixtureTiming, directConversationsPerDay: 3 });
  expect(budget.openWhisper(1, 'a', 'b', 'first')).toBe(true);
  expect(budget.openWhisper(1, 'b', 'c', 'other')).toBe(true);
  expect(budget.openWhisper(1, 'c', 'a', 'third')).toBe(true);
  expect(budget.openWhisper(1, 'a', 'c', 'fourth')).toBe(false);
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
  const budget = createRoomAiBudget(fixtureTiming);
  const first = budget.reserve('a', 1, 'public-chat', 'first', weight);
  const second = budget.reserve('b', 1, 'public-chat', 'second', weight);
  expect(typeof first).toBe('function'); expect(typeof second).toBe('function');
  expect(budget.reserve('b', 1, 'public-chat', 'defense:fake', weight)).toBe(false);
  expect(typeof budget.reserve('a', 1, 'vote', 'vote', weight)).toBe('function');
  if (first) { first(); first(); }
  if (second) second();
  for (let i = 2; i < 50; i++) {
    const release = budget.reserve('a', 1, 'public-chat', String(i), weight);
    expect(typeof release).toBe('function');
    if (release) release();
  }
  expect(budget.reserve('a', 1, 'public-chat', '51', weight)).toBe(false);
  budget.registerRequiredPublic('a', 1, 'defense');
  expect(typeof budget.reserve('a', 1, 'public-chat', 'defense', weight)).toBe('function');
  expect(budget.reserve('a', 2, 'public-chat', 'heavy', { ...weight, estimatedInputTokens: fixtureTiming.optionalTokensPerDay })).toBe(false);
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

it.each(['first', 'tail'] as const)('releases a stuck opening %s write and reconciles exactly once across a newer channel owner', async stuck => {
  const f = fixture('chat', undefined, [...defaultMembers, member('c', 4, true)], {
    timing: { ...fixtureTiming, receiptUnknownTimeoutMs: 4000, ambientTurnsPerDay: 0 },
  });
  f.disableLookup();
  const pending: ChatEvent[] = [];
  f.spoke.mockImplementation(async (_, __, call) => ({ ...call, update: { strategy: { note: call.playerId } },
    answer: { say: call.playerId === 'a' ? ['一', '二'] : ['继续'] } }));
  f.setAfterAppend(async event => {
    if (event.receipt!.playerId === 'c' || (stuck === 'tail' && event.entry.body === '一')) return f.emit(event);
    pending.push(event);
    await new Promise<void>(() => {});
  });
  await f.at(0); await f.at(1500);
  if (stuck === 'tail') await f.at(2845);
  const started = stuck === 'tail' ? 2845 : 1500;
  const original = pending[0]!;
  const id = original.receipt!.operationId;
  for (const offset of [1, 2000, 3999]) {
    await f.at(started + offset);
    expect(await f.delivery.reconcile(id)).toBe('unknown');
  }
  expect(pending).toHaveLength(1);
  expect(f.onFailure).not.toHaveBeenCalled();
  await f.at(started + 4000); await f.at(started + 4001);
  expect(f.onFailure).toHaveBeenCalledTimes(1);
  expect(pending.map(row => row.receipt!.playerId)).toEqual(['a', 'b']);
  expect(f.seats.get('a')!.turns.read().revision).toBe(0);
  expect(f.completed).toEqual([]);
  if (stuck === 'tail') {
    f.enableLookup();
    expect(await f.delivery.reconcile(id)).toBe('accepted');
  } else {
    f.emit(original);
  }
  f.emit(original);
  await f.at(started + 7000);
  expect(f.sends.map(row => row.body)).toEqual(stuck === 'tail' ? ['一', '二', '继续'] : ['一', '继续']);
  expect(f.delivery.pendingReceipts()).toEqual([pending[1]!.receipt!.operationId]);
  expect(f.seats.get('a')!.turns.read().revision).toBe(1);
  const drain = f.delivery.dispose();
  f.emit(pending[1]!);
  await drain;
  expect(f.completed.map(row => [row.playerId, row.kind])).toEqual([['a', 'speech-ready'], ['b', 'speech-ready'], ['c', 'cancelled']]);
  expect(f.onFailure).toHaveBeenCalledTimes(1);
});

it.each([['brisk', 1000], ['balanced', 1400], ['relaxed', 1800]] as const)(
  'uses the %s first bubble delay and a custom ambient interval for a lone AI under continuous typing', async (preset, first) => {
    const timing = resolveRoomPlayerTiming(baseTiming, { preset, ambientGap: { minSeconds: 9, maxSeconds: 9 } }, 1);
    const f = fixture('nominations', undefined, [member('human', 1), member('a', 2, true)], { timing });
    f.setAfterAppend(async () => {});
    for (const t of [0, first - 1]) { f.delivery.noteHumanTyping('human'); await f.at(t); }
    expect(f.sends).toEqual([]);
    await f.at(first);
    expect(f.sends.map(row => row.receipt.playerId)).toEqual(['a']);
    await f.at(first + 8999);
    expect(f.scheduled).toHaveLength(1);
    await f.at(first + 9000);
    expect(f.scheduled.map(row => row.task.trigger)).toEqual(['opening', 'proactive']);
    await f.delivery.dispose();
  });

it.each([6, 10])('sustains a long discussion with %i AI seats inside the per-game physical and speech budgets', async count => {
  const timing = resolveRoomPlayerTiming(baseTiming, { preset: 'balanced' }, count);
  const budget = createRoomAiBudget(timing);
  const roster = [member('human', 1), ...Array.from({ length: count }, (_, i) => member('bot' + i, i + 2, true))];
  const f = fixture('nominations', budget, roster, { timing });
  let groups = 0;
  f.spoke.mockImplementation(async (_, __, call) => {
    for (let attempt = 0; attempt < 2; attempt++) {
      const release = await budget.admit(call.playerId, 1, call.requestTask, call.requestId,
        { estimatedInputTokens: 1000, maxOutputTokens: 500 }, call.signal ?? new AbortController().signal);
      if (!release) throw Error('budget denied');
      release();
    }
    groups++;
    return { ...call, update: {}, answer: groups % 5 === 0 ? { silent: true } : { say: ['继续讨论'] } };
  });
  for (let time = 0; time <= 400000; time += 500) {
    f.delivery.noteHumanTyping('human'); await f.at(time);
  }
  expect(f.sends).toHaveLength(timing.ambientTurnsPerDay);
  expect(f.sends.length).toBeGreaterThan(18);
  // Every fifth model turn is legally silent; a ten-seat rotation can keep the
  // same seats at that position. Fairness guarantees attempts, not forced speech.
  expect(new Set(f.scheduled.filter(row => row.task.channel === 'public').map(row => row.playerId)).size).toBe(count);
  const stats = budget.statistics();
  expect(stats.admitted).toBe(count === 6 ? 74 : 124);
  expect(stats.admitted).toBeGreaterThan(50);
  expect(stats.admitted).toBeLessThan(timing.optionalRequestsPerDay);
  expect(stats.denied).toBe(0);
  expect(stats.estimatedInputTokens + stats.maxOutputTokens).toBeLessThan(timing.optionalTokensPerDay);
  await f.delivery.dispose();
});

it('uses the opening transition gap when a human-woken group finishes the last opening seat', async () => {
  const f = fixture('chat', undefined, [member('human', 1), member('a', 2, true)]);
  await f.at(0);
  f.emit(f.event('2号先说'));
  await f.at(1200);
  await f.at(3000);
  expect(f.sends.map(row => row.receipt.playerId)).toEqual(['a']);
  expect(f.completed.filter(row => row.kind === 'speech-ready').map(row => row.task.trigger)).toEqual(['reply']);
  await f.at(5499);
  expect(f.scheduled.filter(row => row.opportunityId.startsWith('["ambient"'))).toHaveLength(0);
  await f.at(5500);
  expect(f.scheduled.at(-1)?.opportunityId).toBe(JSON.stringify(['ambient', 1, 0]));
  await f.delivery.dispose();
});

it('reserves the last possible accepted group while a released autonomous write is still unknown', async () => {
  const f = fixture('nominations', undefined, defaultMembers, { timing: {
    ...fixtureTiming, ambientTurnsPerDay: 2, receiptUnknownTimeoutMs: 1000,
  } });
  f.disableLookup();
  let first!: ChatEvent;
  f.setAfterAppend(async event => {
    if (event.receipt!.playerId === 'a') { first = event; throw Error('lost acknowledgement'); }
  });
  await f.at(0); await f.at(1500); await f.at(2500); await f.at(2501); await f.at(4301);
  expect(f.sends.map(row => row.receipt.playerId)).toEqual(['a', 'b']);
  await f.at(13000);
  expect(f.scheduled).toHaveLength(2);
  f.emit(first);
  await f.at(20000);
  expect(f.completed.map(row => row.playerId)).toEqual(['b', 'a']);
  expect(f.scheduled).toHaveLength(2);
  await f.delivery.dispose();
});

it('samples the room custom public gap between two human-woken groups', async () => {
  const timing = resolveRoomPlayerTiming(baseTiming, { preset: 'balanced', publicGap: { minSeconds: 7, maxSeconds: 9 } }, 2);
  const f = fixture('nominations', undefined, defaultMembers, { timing, random: () => 0.5 });
  f.emit(f.event('2号、3号，请依次说。'));
  await f.at(1200); await f.at(3450); await f.at(3451);
  expect(f.sends.map(row => row.receipt.playerId)).toEqual(['a']);
  await f.at(11449);
  expect(f.sends).toHaveLength(1);
  await f.at(11450);
  expect(f.sends.map(row => row.receipt.playerId)).toEqual(['a', 'b']);
  await f.delivery.dispose();
});
