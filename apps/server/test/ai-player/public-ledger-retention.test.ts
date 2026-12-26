import { describe, expect, it, vi } from 'vitest';
import type { AuthorizedSeatEvent, AuthorizedSeatHistory, SeatBinding } from '@ticktale/communication';
import { applyStatePatch, createInitialPlayerState } from '@ticktale/llm/player';
import type { JournalPageDto } from '@ticktale/protocol';
import { createSeatFactsStore } from '../../src/application/ai-player/runtime/room-ai-context.js';

type JournalEvent = JournalPageDto['entries'][number]['event'];

function journal(
  publishOrder: number,
  seq: number,
  day: number,
  phase: 'night' | 'day',
  event: JournalEvent,
): Extract<AuthorizedSeatEvent, { kind: 'journal' }> {
  return {
    kind: 'journal',
    publishOrder,
    entry: { id: `j-${seq}`, seq, day, phase, category: 'publicAction', audience: { kind: 'public' }, event },
  };
}

describe('M1 golden replay: tiered PublicLedger retention & self-seat memory guard', () => {
  it('retains today in dayCourt, yesterday compact yesVoters summary, and older days only deaths/executions/claims', async () => {
    const events: AuthorizedSeatEvent[] = [
      // Day 1: failed nomination + execution of seat 5
      journal(1, 1, 1, 'day', { type: 'vote.cast', nominee: 2, casts: [{ voter: 3, inFavor: true, deadVoteConsumed: false }] }),
      journal(2, 2, 1, 'day', { type: 'vote.settled', nominator: 3, nominee: 2, votes: 1, threshold: 4, result: 'rejected', tied: false, invalidated: false }),
      journal(3, 3, 1, 'day', { type: 'execution.resolved', seat: 5, died: true }),
      // Day 2: night death seat 6 + public slayer claim + failed nomination (should be dropped by Day 4!)
      journal(4, 4, 2, 'day', { type: 'life.announced', seat: 6, alive: false, atDawn: true }),
      journal(5, 5, 2, 'day', { type: 'public.claim', seat: 4, claim: { type: 'slayer', target: 2, intentId: 'slayer-1' } }),
      journal(6, 6, 2, 'day', { type: 'vote.cast', nominee: 4, casts: [{ voter: 6, inFavor: true, deadVoteConsumed: true }] }),
      journal(7, 7, 2, 'day', { type: 'vote.settled', nominator: 2, nominee: 4, votes: 1, threshold: 3, result: 'rejected', tied: false, invalidated: false }),
      // Day 3 (yesterday when on Day 4): nomination with yesVoters (MUST be kept in yesterdayNominations!)
      journal(8, 8, 3, 'day', { type: 'vote.cast', nominee: 7, casts: [
        { voter: 1, inFavor: true, deadVoteConsumed: false },
        { voter: 3, inFavor: true, deadVoteConsumed: false },
        { voter: 4, inFavor: false, deadVoteConsumed: false },
      ] }),
      journal(9, 9, 3, 'day', { type: 'vote.settled', nominator: 1, nominee: 7, votes: 2, threshold: 3, result: 'rejected', tied: false, invalidated: false }),
      // Day 4 (today): revival of seat 6 + goblin claim by seat 3
      journal(10, 10, 4, 'day', { type: 'life.announced', seat: 6, alive: true, atDawn: true }),
      journal(11, 11, 4, 'day', { type: 'public.claim', seat: 3, claim: { type: 'custom', tag: 'goblin' } }),
    ];

    const history: AuthorizedSeatHistory = {
      game: {
        phase: 'day',
        dayNumber: 4,
        dayStage: 'chat',
        players: [1, 2, 3, 4, 5, 6, 7].map(s => ({ seat: s, alive: s !== 5 })),
        self: { seat: 1, role: 'flowergirl', alignment: 'good' },
        nominations: [],
        voting: null,
        pendingExecution: null,
      },
      names: [1, 2, 3, 4, 5, 6, 7].map(s => ({ seat: s, name: `${s}号` })),
      head: events.length,
      events,
    };

    const binding: SeatBinding = {
      seat: 1,
      read: vi.fn(async () => history),
      subscribe: vi.fn(() => () => {}),
    };

    const store = createSeatFactsStore(binding);
    await store.initialize();
    const facts = store.read();

    // Public chat has ZERO system journal prose
    expect(facts.publicChat).toEqual([]);
    // Yesterday (Day 3) keeps compact yes-voters summary only (no no-voters list!)
    expect(facts.publicLedger.yesterdayNominations).toEqual([
      { nominator: 1, nominee: 7, votes: 2, yesVoters: [1, 3], outcome: 'failed' },
    ]);
    // Older days (Day 1, Day 2) drop old failed nominations and retain only deaths/executions/revivals/claims
    expect(facts.publicLedger.days).toEqual([
      { day: 1, nightDeaths: [], executed: { seat: 5, died: true, via: 'vote' } },
      { day: 2, nightDeaths: [6], publicEvents: ['4号公开发动猎手能力，目标2号'] },
      { day: 4, nightDeaths: [], revivals: [6], publicEvents: ['3号公开宣称自己是哥布林'] },
    ]);
    // Board reflects revival of seat 6 and public flags for slayer & goblin
    expect(facts.board.find(b => b.seat === 6)).toMatchObject({ alive: true, revivedOnDay: 4, deadVoteUsed: false });
    expect(facts.board.find(b => b.seat === 4)?.publicFlags).toEqual(['used_slayer']);
    expect(facts.board.find(b => b.seat === 3)?.publicFlags).toEqual(['claimed_goblin']);

    // Self-seat guard prevents third-person self entries in memory.reads
    const state = createInitialPlayerState([2, 3, 4, 5, 6, 7], { cardId: 'pink-elf' });
    const scope = { seats: [1, 2, 3, 4, 5, 6, 7], selfSeat: 1, roleIds: ['flowergirl', 'imp'] };
    expect(() => applyStatePatch(state, { memory: { reads: { '1': { lean: 'good', note: '1号是好人' } } } }, scope))
      .toThrow(/自身座号/);
    store.dispose();
  });

  it('keeps the receipt but expires madness and a goblin declaration at dawn', async () => {
    const notice = journal(1, 1, 0, 'night', { type: 'information.received', recipientSeat: 1, channel: 'ability',
      actualMessage: { type: 'madness', source: 'cerenovus', role: 'chef', untilDawn: 2 } });
    const events: AuthorizedSeatEvent[] = [
      { ...notice, entry: { ...notice.entry, audience: { kind: 'seat', seat: 1 }, category: 'ability' } },
      journal(2, 2, 1, 'day', { type: 'public.claim', seat: 2, claim: { type: 'custom', tag: 'goblin' } }),
    ];
    let dayNumber = 1;
    const store = createSeatFactsStore({ seat: 1, subscribe: () => () => {}, read: async () => ({
      head: events.length, events, names: [],
      game: { phase: 'day', dayNumber, dayStage: 'chat', voting: null,
        self: { seat: 1, role: 'empath', alignment: 'good' },
        players: [1, 2, 3].map(seat => ({ seat, alive: true })) },
    }) });
    await store.initialize();
    expect(store.read().self.madnessConstraint).toContain('厨师');
    expect(store.read().board[1]?.publicFlags).toContain('claimed_goblin');
    dayNumber = 2;
    await store.poll();
    expect(store.read().self.madnessConstraint).toBeUndefined();
    expect(store.read().board[1]?.publicFlags).toBeUndefined();
    expect(store.read().information[0]?.text).toContain('厨师');
    expect(store.read().publicLedger.days[0]?.publicEvents).toEqual(['2号公开宣称自己是哥布林']);
    store.dispose();
  });
});
