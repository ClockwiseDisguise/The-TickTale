import { describe, expect, it } from 'vitest';
import { journalEntrySchema, gameInformationSchema, journalCategory, recordGameEvent, journalEntriesFor, revealJournal, type GameInformation } from '../src/journal/index.js';
import { testState } from './night-test-kit.js';

const state = () => ({ gameId: 'test', dayNumber: 1, phase: 'night' as const, journal: { entries: [], revealed: false } });
describe('canonical journal', () => {
  it('rejects unknown events and extra secret keys without appending', () => {
    const game = state();
    expect(() => recordGameEvent(game, { audience: { kind: 'public' }, event: { type: 'anything', secret: true } } as never)).toThrow();
    expect(() => recordGameEvent(game, { audience: { kind: 'public' }, event: { type: 'life.announced', seat: 2, alive: false, secret: true } } as never)).toThrow();
    expect(game.journal.entries).toEqual([]);
  });
  it('copies and deeply freezes facts while stamping deterministic identity', () => {
    const game = state();
    const input = { audience: { kind: 'seat' as const, seat: 2 }, event: { type: 'information.received' as const, recipientSeat: 2, displayRole: 'chef', channel: 'ability' as const, actualMessage: { type: 'evilNeighborPairs' as const, count: 1 } } };
    const entry = recordGameEvent(game, input);
    input.event.actualMessage.count = 9;
    expect(entry.event).toMatchObject({ actualMessage: { count: 1 } });
    expect(entry).toMatchObject({ id: 'test:j1', seq: 1, category: 'ability' });
    expect(Object.isFrozen(entry.event)).toBe(true);
    expect(journalEntrySchema.parse(entry)).toEqual(entry);
  });
  it('keeps truth and others information out of player views until revealed', () => {
    const game = state();
    recordGameEvent(game, { audience: { kind: 'truth' }, event: { type: 'action.resolved', abilityKey: 'kill', role: 'imp', outcome: 'ineffective', reason: 'simulated' } });
    recordGameEvent(game, { audience: { kind: 'seat', seat: 2 }, event: { type: 'information.received', recipientSeat: 2, displayRole: 'chef', channel: 'ability', actualMessage: { type: 'evilNeighborPairs', count: 0 } } });
    const own = journalEntriesFor(game.journal, { kind: 'player', seat: 2 });
    expect(own.some(e => e.event.type === 'action.resolved')).toBe(false);
    expect(own[0]?.event).toMatchObject({ recipientSeat: 2 });
    expect(JSON.stringify(own)).not.toContain('simulated');
    expect(journalEntriesFor(game.journal, { kind: 'player', seat: 1 })).toEqual([]);
    revealJournal(game.journal);
    expect(journalEntriesFor(game.journal, { kind: 'player', seat: 1 })).toHaveLength(2);
  });
  it('rejects truth events addressed publicly and mismatched recipients', () => {
    const game = state();
    expect(() => recordGameEvent(game, { audience: { kind: 'public' }, event: { type: 'action.resolved', abilityKey: 'kill', role: 'imp', outcome: 'effective' } })).toThrow();
    expect(() => recordGameEvent(game, { audience: { kind: 'seat', seat: 1 }, event: { type: 'information.received', recipientSeat: 2, channel: 'ability', actualMessage: { type: 'noOutsiders' } } })).toThrow();
    expect(gameInformationSchema.safeParse({ type: 'playerRole', player: { seat: 1, role: 'imp' }, role: 'chef' }).success).toBe(false);
  });
  it.each([
    { message: { type: 'kingRole', role: 'chef' } as GameInformation, secret: { player: { seat: 2 } } },
    { message: { type: 'alignmentPlayers', alignment: 'good', players: [{ seat: 1 }, { seat: 3 }] } as GameInformation, secret: { role: 'secret-source' } },
  ])('accepts a private $message.type receipt but rejects hidden identity fields before appending', ({ message, secret }) => {
    const game = state();
    const receipt = { audience: { kind: 'seat' as const, seat: 1 }, event: {
      type: 'information.received' as const, recipientSeat: 1, channel: 'ability' as const, actualMessage: message,
    } };
    recordGameEvent(game, receipt);
    expect(() => recordGameEvent(game, { ...receipt, event: { ...receipt.event,
      actualMessage: { ...message, ...secret },
    } } as never)).toThrow();
    expect(journalEntriesFor(game.journal, { kind: 'player', seat: 1 })[0]?.event).toMatchObject({ actualMessage: message });
    expect(journalEntriesFor(game.journal, { kind: 'player', seat: 2 })).toEqual([]);
    expect(game.journal.entries).toHaveLength(1);
  });
  it('rejects oversized and nonfinite facts before any append',()=>{
    const game=state();
    for(const count of [Infinity,NaN]) expect(()=>recordGameEvent(game,{audience:{kind:'seat',seat:1},event:{type:'information.received',recipientSeat:1,channel:'ability',actualMessage:{type:'evilNeighborCount',count}}})).toThrow();
    expect(()=>recordGameEvent(game,{audience:{kind:'public'},event:{type:'public.claim',seat:1,claim:{type:'statement',text:'x'.repeat(4097)}}})).toThrow();
    expect(()=>recordGameEvent(game,{audience:{kind:'seat',seat:1},event:{type:'information.received',recipientSeat:1,channel:'ability',actualMessage:{type:'demonBluffs',bluffs:Array.from({length:1000},()=> 'x'.repeat(100))}}})).toThrow();
    expect(game.journal.entries).toEqual([]);
  });

});

it('classifies every event family without extension fallbacks', () => {
  expect(journalCategory({ type: 'game.started' })).toBe('process');
  expect(journalCategory({ type: 'nomination.made', nominator: 1, nominee: 2 })).toBe('publicAction');
  expect(journalCategory({ type: 'life.announced', seat: 1, alive: false })).toBe('state');
  expect(journalCategory({ type: 'information.received', recipientSeat: 1, channel: 'ability', actualMessage: { type: 'noMinions' } })).toBe('ability');
  expect(journalCategory({ type: 'setup.applied', role: 'drunk', abilityKey: 'disguise', rule: 'disguise', selectedRole: 'chef' })).toBe('ruling');
});

describe('journal stamps', () => {
  it('keeps sequential identity and historical phase/day snapshots', () => {
    const state = testState('day', 1);
    const first = recordGameEvent(state, { audience: { kind: 'public' }, event: { type: 'game.started' } });
    state.phase = 'night';
    const second = recordGameEvent(state, { audience: { kind: 'public' }, event: { type: 'phase.changed', phase: 'night' } });
    state.dayNumber = 2;
    state.phase = 'day';
    const third = recordGameEvent(state, { audience: { kind: 'public' }, event: { type: 'phase.changed', phase: 'day' } });
    expect([first, second, third].map(entry => [entry.seq, entry.day, entry.phase])).toEqual([[1, 1, 'day'], [2, 1, 'night'], [3, 2, 'day']]);
  });

  it('reveals the existing journal without replacing or changing facts', () => {
    const state = testState('night', 0);
    const journal = state.journal;
    const entry = recordGameEvent(state, { audience: { kind: 'public' }, event: { type: 'game.started' } });
    revealJournal(journal);
    expect(journal.revealed).toBe(true);
    expect(journal.entries).toEqual([entry]);
    expect(state.journal).toBe(journal);
  });
});
