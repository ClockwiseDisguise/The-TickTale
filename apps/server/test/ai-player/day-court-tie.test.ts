import { describe, expect, it, vi } from 'vitest';
import type { AuthorizedSeatEvent, AuthorizedSeatHistory, SeatBinding } from '@ticktale/communication';
import type { JournalPageDto } from '@ticktale/protocol';
import { createSeatFactsStore } from '../../src/application/ai-player/runtime/room-ai-context.js';

type JournalEvent = JournalPageDto['entries'][number]['event'];

function journal(
  publishOrder: number,
  seq: number,
  day: number,
  event: JournalEvent,
): Extract<AuthorizedSeatEvent, { kind: 'journal' }> {
  return {
    kind: 'journal',
    publishOrder,
    entry: { id: `j-${seq}`, seq, day, phase: 'day', category: 'publicAction', audience: { kind: 'public' }, event },
  };
}

function publicChat(
  publishOrder: number,
  seq: number,
  day: number,
  from: number,
  body: string,
): Extract<AuthorizedSeatEvent, { kind: 'chat' }> {
  return {
    kind: 'chat',
    id: `c-${seq}`,
    publishOrder,
    day,
    phase: 'day',
    from,
    entry: { seq, at: publishOrder * 1000, body, sender: { accountId: `p${from}`, displayName: `${from}号` } },
  };
}

function makeBinding(history: AuthorizedSeatHistory, seat = 1): SeatBinding {
  return {
    seat,
    read: vi.fn(async () => history),
    subscribe: vi.fn(() => () => {}),
  };
}

describe('M1 golden replay: DayCourtView tie-safe threshold & court speeches (06 D5)', () => {
  it('keeps highestVotesToBeat=4 and votesNeededToLead=5 after a 4-4 tie clears pendingExecution', async () => {
    const events: AuthorizedSeatEvent[] = [
      // Round 1: seat 2 nominates seat 4 -> 4 votes (passes, onBlock = 4)
      journal(1, 1, 5, { type: 'nomination.made', nominator: 2, nominee: 4 }),
      journal(2, 2, 5, {
        type: 'vote.cast',
        nominee: 4,
        casts: [
          { voter: 2, inFavor: true, deadVoteConsumed: false },
          { voter: 3, inFavor: true, deadVoteConsumed: false },
          { voter: 5, inFavor: true, deadVoteConsumed: false },
          { voter: 6, inFavor: true, deadVoteConsumed: true },
          { voter: 1, inFavor: false, deadVoteConsumed: false },
        ],
      }),
      journal(3, 3, 5, { type: 'vote.settled', nominator: 2, nominee: 4, votes: 4, threshold: 4, result: 'passed', tied: false, invalidated: false }),
      // Round 2: seat 4 nominates seat 7 -> 4 votes (tie! pendingExecution cleared to null)
      journal(4, 4, 5, { type: 'nomination.made', nominator: 4, nominee: 7 }),
      journal(5, 5, 5, {
        type: 'vote.cast',
        nominee: 7,
        casts: [
          { voter: 4, inFavor: true, deadVoteConsumed: false },
          { voter: 1, inFavor: true, deadVoteConsumed: false },
          { voter: 8, inFavor: true, deadVoteConsumed: false },
          { voter: 9, inFavor: true, deadVoteConsumed: false },
        ],
      }),
      journal(6, 6, 5, { type: 'vote.settled', nominator: 4, nominee: 7, votes: 4, threshold: 4, result: 'rejected', tied: true, invalidated: false }),
      // Round 3 starts: seat 1 nominates seat 3, prosecution & defense occur
      journal(7, 7, 5, { type: 'nomination.made', nominator: 1, nominee: 3 }),
      publicChat(8, 1, 5, 1, '3号逻辑全崩，请大家投出第5票打破平局。'),
      publicChat(9, 2, 5, 3, '我是真送葬者，昨晚看到处决的是爪牙。'),
    ];

    const history: AuthorizedSeatHistory = {
      game: {
        phase: 'day',
        dayNumber: 5,
        dayStage: 'vote',
        players: [1, 2, 3, 4, 5, 6, 7, 8, 9].map(s => ({ seat: s, alive: s <= 7, deadVoteAvailable: s !== 6 })),
        self: { seat: 1, role: 'empath', alignment: 'good' },
        nominations: [
          { nominator: 2, nominee: 4, votes: 4, result: 'passed' },
          { nominator: 4, nominee: 7, votes: 4, result: 'rejected' },
        ],
        pendingExecution: null,
        voting: {
          nominator: 1,
          nominee: 3,
          threshold: 4,
          order: [4, 5, 6, 7, 8, 9, 1, 2, 3],
          cursor: 0,
          ballots: [],
        },
      },
      names: [1, 2, 3, 4, 5, 6, 7, 8, 9].map(s => ({ seat: s, name: `${s}号` })),
      head: events.length,
      events,
    };

    const store = createSeatFactsStore(makeBinding(history, 1));
    await store.initialize();
    const facts = store.read();

    expect(facts.dayCourt).toBeDefined();
    expect(facts.dayCourt?.onBlock).toBeNull();
    // Critical regression check: tie must NOT reset highestVotesToBeat to null or votesNeededToLead to 4!
    expect(facts.dayCourt?.highestVotesToBeat).toBe(4);
    expect(facts.dayCourt?.votesNeededToLead).toBe(5);
    expect(facts.dayCourt?.rounds).toEqual([
      { index: 1, nominator: 2, nominee: 4, votes: 4, threshold: 4, yesVoters: [2, 3, 5, 6], outcome: 'on_block' },
      { index: 2, nominator: 4, nominee: 7, votes: 4, threshold: 4, yesVoters: [4, 1, 8, 9], outcome: 'tied' },
    ]);
    // Board accurately tracks seat 6's consumed dead vote and today's nomination flags
    expect(facts.board.find(b => b.seat === 6)?.deadVoteUsed).toBe(true);
    expect(facts.board.find(b => b.seat === 2)?.nominatedToday).toBe(true);
    expect(facts.board.find(b => b.seat === 4)?.wasNominatedToday).toBe(true);
    // Current court speeches isolated for vote context
    expect(facts.currentCourtSpeeches?.map(c => [c.from, c.text])).toEqual([
      [1, '3号逻辑全崩，请大家投出第5票打破平局。'],
      [3, '我是真送葬者，昨晚看到处决的是爪牙。'],
    ]);
    // Public chat contains ZERO renderJournalEntry vote prose ("处决X号：举手赞成")
    expect(JSON.stringify(facts.publicChat)).not.toContain('处决4号');
    expect(JSON.stringify(facts.publicChat)).not.toContain('举手赞成');
    store.dispose();
  });

  it('exposes dayCourt during speech/nominations stage too, not only during vote', async () => {
    const events: AuthorizedSeatEvent[] = [
      journal(1, 1, 2, { type: 'vote.settled', nominator: 2, nominee: 5, votes: 3, threshold: 3, result: 'passed', tied: false, invalidated: false }),
    ];
    const history: AuthorizedSeatHistory = {
      game: {
        phase: 'day',
        dayNumber: 2,
        dayStage: 'nominations',
        players: [1, 2, 3, 4, 5].map(s => ({ seat: s, alive: true })),
        self: { seat: 1, role: 'chef', alignment: 'good' },
        nominations: [{ nominator: 2, nominee: 5, votes: 3, result: 'passed' }],
        voting: null,
        pendingExecution: 5,
      },
      names: [1, 2, 3, 4, 5].map(s => ({ seat: s, name: `${s}号` })),
      head: events.length,
      events,
    };
    const store = createSeatFactsStore(makeBinding(history, 1));
    await store.initialize();
    const facts = store.read();
    expect(facts.dayCourt).toMatchObject({
      day: 2,
      stage: 'nominations',
      onBlock: 5,
      highestVotesToBeat: 3,
      votesNeededToLead: 4,
    });
    store.dispose();
  });

  it('records an immediate execution of the nominator even when the engine stores no ballot', async () => {
    const events = [
      journal(1, 1, 1, { type: 'nomination.made', nominator: 2, nominee: 3 }),
      journal(2, 2, 1, { type: 'execution.resolved', seat: 2, died: true }),
      journal(3, 3, 1, { type: 'life.announced', seat: 2, alive: false, atDawn: false }),
    ];
    const store = createSeatFactsStore(makeBinding({
      head: events.length, names: [], events,
      game: { phase: 'day', dayNumber: 1, dayStage: 'complete', nominations: [], voting: null,
        self: { seat: 1, role: 'chef', alignment: 'good' },
        players: [1, 2, 3, 4, 5].map(seat => ({ seat, alive: seat !== 2 })) },
    }));
    await store.initialize();
    const facts = store.read();
    expect(facts.dayCourt).toMatchObject({ executedToday: 2, highestVotesToBeat: null,
      rounds: [{ nominator: 2, nominee: 3, outcome: 'immediate_execution' }] });
    expect(facts.board[1]).toMatchObject({ nominatedToday: true, diedOn: { cause: 'execution' } });
    expect(facts.board[2]).toMatchObject({ wasNominatedToday: true, publicFlags: ['immediate_execution_on_nomination'] });
    expect(facts.publicLedger.days[0]?.executed).toEqual({ seat: 2, died: true, via: 'ability' });
    store.dispose();
  });

  it('does not turn concealed totals into zero-vote failures or leak partial blind counts', async () => {
    const events = [
      journal(1, 1, 1, { type: 'nomination.made', nominator: 2, nominee: 3 }),
      journal(2, 2, 1, { type: 'vote.completed', nominator: 2, nominee: 3, visibility: 'blind' }),
    ];
    const store = createSeatFactsStore(makeBinding({
      head: events.length, names: [], events,
      game: { phase: 'day', dayNumber: 1, dayStage: 'vote', tallyConcealed: true,
        self: { seat: 1, role: 'chef', alignment: 'good' },
        players: [1, 2, 3, 4, 5].map(seat => ({ seat, alive: true })),
        nominations: [{ nominator: 2, nominee: 3, visibility: 'blind', tallyConcealed: true }],
        voting: { nominator: 1, nominee: 4, threshold: 3, visibility: 'blind',
          ballots: [{ seat: 1, raised: true, counted: true }] } },
    }));
    await store.initialize();
    const facts = store.read();
    expect(facts.dayCourt?.rounds).toEqual([]);
    expect(facts.dayCourt?.active).not.toHaveProperty('confirmedYesVotes');
    expect(facts.dayCourt?.active).not.toHaveProperty('yesVotersSoFar');
    expect(facts.publicLedger.days[0]?.publicEvents).toEqual(['2号提名3号，计票结果保密']);
    store.dispose();
  });
});
