import { expect, it, vi } from 'vitest';
import type { Application, SeatActionCommand } from '@ticktale/communication';
import { createInitialPlayerState, type LlmPlayer, type PublicChatEntry } from '@ticktale/llm/player';
import type { GameDto, SnapshotDto } from '@ticktale/protocol';
import { createRoomAiBudget } from '../../src/application/ai-player/runtime/room-ai-budget.js';
import { createRoomAiPlayers, type RoomActionSeat } from '../../src/application/ai-player/runtime/room-ai-players.js';
import type { AiTurnAuditEvent } from '../../src/application/ai-player/runtime/turn-audit.js';
import { createSeatTurns } from '../../src/application/ai-player/runtime/room-ai-turns.js';

const flush = () => new Promise<void>(resolve => setImmediate(resolve));

function table(nominator = 6) {
  let clock = 0;
  const now = () => clock;
  const players = [1, 2, 3, 4, 5, 6, 7].map(seat => ({ seat, alive: true }));
  const members = players.map(({ seat }) => ({ seat, ai: seat !== 6 && seat !== 7, accountId: String(seat) }));
  const court: PublicChatEntry[] = [];
  const commands: { seat: number; at: number; command: SeatActionCommand }[] = [];
  const nomination = { nominator, nominee: 7 };
  const shared = {
    id: 'g', lifecycle: 'running', phase: 'day', dayNumber: 2, dayStage: 'debate', players,
    phaseDeadline: 30_000, pendingNomination: nomination, nominations: [], decisions: [], journalHead: 1,
  } as unknown as GameDto;
  const roles = ['eviltwin', 'sage', 'imp'];
  const decide = vi.fn<LlmPlayer['decide']>(async (_, __, call) => ({
    ...call, update: { strategy: { note: '我支持本轮' } }, answer: { kind: 'vote', raised: true, useDeadVote: false },
  }));
  const seats = new Map<string, RoomActionSeat>();
  for (const { seat, accountId } of members.filter(member => member.ai)) {
    const initialState = createInitialPlayerState(players.map(p => p.seat).filter(s => s !== seat), { cardId: 'pink-elf' });
    const self = { seat, role: 'sage', alignment: 'good' as const, name: accountId, alive: true, deadVoteAvailable: true };
    const turns = createSeatTurns({ gameId: 'g', playerId: accountId, scope: {
      seats: players.map(p => p.seat), selfSeat: seat, roleIds: roles,
    }, now, initialState });
    seats.set(accountId, {
      seat, actor: { id: accountId, displayName: accountId }, turns, decide,
      speak: async (_, __, call) => ({ ...call, update: {}, answer: { silent: true } }),
      refresh: async () => {}, poll: async () => {}, revision: () => String(court.length),
      diedToday: () => false, publicCursor: () => court.at(-1)?.id,
      snapshot: () => ({
        game: { ...shared, self }, setup: { times: { vote: 5 }, script: { roles } },
        room: { status: 'playing', members, storyteller: { kind: 'ai' } },
      }) as unknown as SnapshotDto,
      facts: () => ({
        revision: String(court.length), day: 2, phase: 'day', self,
        board: players.map(p => ({ ...p, name: String(p.seat), deadVoteUsed: false, nominatedToday: false, wasNominatedToday: false })),
        dayCourt: { day: 2, stage: shared.dayStage!, aliveCount: 7, voteThreshold: 4, onBlock: null,
          highestVotesToBeat: null, votesNeededToLead: 4, executedToday: null, rounds: [],
          active: { ...nomination, mode: shared.voting ? 'vote' : 'debate' } },
        publicLedger: { days: [] }, information: [], actions: [], publicChat: court, currentCourtSpeeches: court, privateChat: [],
      }),
    });
  }
  const application: Pick<Application, 'bindSeatActions' | 'bindSeatChat' | 'subscribeChatEvents'> = {
    bindSeatActions: actor => ({
      execute(operationId, command, valid) {
        const game = seats.get(actor.id)!.snapshot()!.game!;
        if (!valid(game)) throw Error('invalid write');
        commands.push({ seat: Number(actor.id), at: clock, command });
        return { accepted: Promise.resolve({ gameId: 'g', playerId: actor.id, operationId, accepted: true }), completed: Promise.resolve() };
      },
      lookup: async () => 'unknown',
    }),
    bindSeatChat: () => { throw Error('unexpected speech'); }, subscribeChatEvents: () => () => {},
  };
  const audit: AiTurnAuditEvent[] = [];
  const controller = createRoomAiPlayers({ application, roomId: 'r', gameId: 'g', seats, budget: createRoomAiBudget(), now,
    onDecisionTrace(event) { audit.push(event); } });
  return {
    controller, seats, commands, decide, shared, audit,
    at: async (at: number) => { clock = at; await controller.tick(); await flush(); },
    speak(from: number, text: string) {
      court.push({ from, text, id: 'msg-' + court.length, day: 2, phase: 'day' });
    },
    vote() {
      Object.assign(shared, { dayStage: 'vote', pendingNomination: null, phaseDeadline: undefined,
        voting: { ...nomination, id: 'official', order: players.map(p => p.seat), cursor: 0,
          deadline: 35_000, threshold: 4, ballots: [] } });
    },
  };
}

it.each(['defense', 'clock'])('prefetches the next three seats on %s, then publishes only on the real vote tick', async trigger => {
  const f = table();
  try {
    await f.at(0);
    if (trigger === 'defense') f.speak(7, '我的读数和他的指控对不上。');
    else { await f.at(20_999); expect(f.decide).not.toHaveBeenCalled(); }
    await f.at(trigger === 'defense' ? 5_000 : 21_000);
    expect(f.decide.mock.calls.map(([context]) => context.self.seat)).toEqual([1, 2, 3]);
    for (const [context, task] of f.decide.mock.calls) {
      expect(task).toMatchObject({ kind: 'vote', prefetched: true, nominee: 7 });
      expect(context.dayCourt?.active?.mode).toBe('debate');
      if (trigger === 'defense') expect(context.currentCourtSpeeches?.[0]?.from).toBe(7);
    }
    await f.at(29_999);
    expect(f.commands).toEqual([]);
    expect(f.seats.get('1')!.turns.read().revision).toBe(0);
    f.vote(); await f.at(30_000);
    expect(f.decide).toHaveBeenCalledTimes(5);
    expect(f.commands).toHaveLength(5);
    expect(f.commands.find(c => c.seat === 1)).toEqual({
      seat: 1, at: 30_000, command: { type: 'vote.set', voteId: 'official', raised: true, useDeadVote: false },
    });
    expect(f.seats.get('1')!.turns.read().state.strategy.note).toBe('我支持本轮');
    expect(f.audit).toHaveLength(5);
    expect(f.audit.find(row => row.seat === 1)).toMatchObject({ modelOutcome: 'ok', acceptedOutcome: 'accepted',
      publishedOutcome: 'published', prefetched: true, route: 'model', stage: 'debate', finishedAt: 30_000, orderIndex: 0,
      modelMs: 0, raised: true, useDeadVote: false });
  } finally { await f.controller.dispose(); }
});

it('drops a superseded draft without voting or committing memory', async () => {
  const f = table();
  try {
    await f.at(22_000);
    f.shared.pendingNomination = { nominator: 7, nominee: 6 };
    f.shared.phaseDeadline = 55_000;
    await f.at(25_000);
    expect(f.commands).toEqual([]);
    expect(f.seats.get('1')!.turns.read().revision).toBe(0);
    expect(f.decide.mock.calls[0]![2].signal?.aborted).toBe(true);
  } finally { await f.controller.dispose(); }
});

it('uses a late defense for one review only when the seat has at least seven seconds left', async () => {
  const f = table();
  try {
    await f.at(21_000);
    f.speak(7, '我补充一个新线索。');
    f.vote(); await f.at(30_000); await f.at(30_001); await f.at(30_002);
    expect(f.commands.filter(c => c.seat === 1)).toHaveLength(1);
    expect(f.commands.filter(c => c.seat === 2)).toHaveLength(2);
    expect(f.commands.filter(c => c.seat === 3)).toHaveLength(2);
  } finally { await f.controller.dispose(); }
});

it('starts a visible twin risk assessment six seconds into the debate', async () => {
  const f = table();
  try {
    f.speak(6, '我和7号是镜像双子，7号才是邪恶双子。');
    await f.at(0); await f.at(5_999);
    expect(f.decide).not.toHaveBeenCalled();
    await f.at(6_000);
    expect(f.decide).toHaveBeenCalledTimes(3);
    expect(f.decide.mock.calls[0]![1]).toMatchObject({ riskAlerts: [expect.stringContaining('双子')] });
    expect(f.commands).toEqual([]);
  } finally { await f.controller.dispose(); }
});

it('rechecks a lethal claim even when the first voter was the nominator', async () => {
  const f = table(1);
  try {
    f.speak(7, '我和6号是镜像双子。');
    await f.at(21_000);
    expect(f.decide.mock.calls.find(([context]) => context.self.seat === 1)?.[1])
      .toMatchObject({ prefetched: true, riskAlerts: [expect.stringContaining('双子')] });
  } finally { await f.controller.dispose(); }
});

it('discards a prepared yes when the room locks the voter before the cursor opens', async () => {
  const f = table();
  try {
    await f.at(21_000);
    f.vote();
    f.shared.butlerVote = { master: 6, unlocked: false };
    await f.at(30_000);
    expect(f.commands.filter(c => c.seat === 1).map(c => c.command)).toEqual([
      { type: 'vote.set', voteId: 'official', raised: false, useDeadVote: false },
    ]);
    expect(f.seats.get('1')!.turns.read().revision).toBe(0);
  } finally { await f.controller.dispose(); }
});

it('replaces a fast draft when a new public twin claim requires deliberation', async () => {
  const f = table();
  try {
    await f.at(21_000);
    f.speak(7, '我是善良双子，6号是邪恶双子。');
    f.vote(); await f.at(30_000);
    const first = f.decide.mock.calls.filter(([context]) => context.self.seat === 1);
    expect(first).toHaveLength(2);
    expect(first[1]![1]).toMatchObject({ riskAlerts: [expect.stringContaining('双子')] });
    expect(f.audit.filter(event => event.seat === 1)).toMatchObject([
      { prefetched: true, modelOutcome: 'ok', acceptedOutcome: 'rejected', publishedOutcome: 'dropped',
        cancelReason: 'prefetch_superseded' },
      { prefetched: false, modelOutcome: 'ok', acceptedOutcome: 'accepted', publishedOutcome: 'published',
        riskAlerts: [expect.stringContaining('双子')] },
    ]);
    expect(f.commands.filter(c => c.seat === 1)).toHaveLength(1);
    expect(f.seats.get('1')!.turns.read().revision).toBe(1);
  } finally { await f.controller.dispose(); }
});
