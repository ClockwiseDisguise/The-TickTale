import { expect, it } from 'vitest';
import { gameInformationSchema, journalEntrySchema, recordGameEvent, journalEntriesFor, revealJournal, type JournalState } from '../src/journal/index.js';
it('keeps actual and prepared Spy rows outside every durable information path', () => {
  const rows = { type: 'grimoire', text: 'secrets', players: [{ seat: 1, role: 'imp', roleName: '小恶魔', team: 'demon', alignment: 'evil', alive: true, drunk: false, poisoned: false }] };
  expect(gameInformationSchema.safeParse(rows).success).toBe(false);
  for (const event of [{ type: 'information.received', recipientSeat: 1, channel: 'ability', actualMessage: rows }, { type: 'ruling.made', role: 'spy', abilityKey: 'grimoire', rule: 'freeform', answer: rows }, { type: 'action.resolved', role: 'spy', abilityKey: 'grimoire', outcome: 'effective', referenceMessage: rows }]) {
    expect(journalEntrySchema.safeParse({ id: 'j1', seq: 1, day: 0, phase: 'night', category: event.type === 'ruling.made' ? 'ruling' : 'ability', audience: event.type === 'information.received' ? { kind: 'seat', seat: 1 } : { kind: 'truth' }, event }).success).toBe(false);
  }
});
it('records Spy lifecycle without rows and limits it to the recipient until reveal', () => {
  const state: JournalState = { gameId: 'test', dayNumber: 0, phase: 'night', journal: { entries: [], revealed: false } };
  const input = { audience: { kind: 'seat', seat: 1 }, event: { type: 'grimoire.display', recipientSeat: 1, state: 'opened' } } as const;
  recordGameEvent(state, input as never);
  expect(journalEntriesFor(state.journal, { kind: 'player', seat: 1 })[0]?.event).toEqual(input.event);
  expect(journalEntriesFor(state.journal, { kind: 'player', seat: 2 })).toEqual([]);
  expect(() => recordGameEvent(state, { ...input, event: { ...input.event, players: [] } } as never)).toThrow();
  expect(() => recordGameEvent(state, { ...input, audience: { kind: 'seat', seat: 2 } } as never)).toThrow();
  revealJournal(state.journal);
  expect(journalEntriesFor(state.journal, { kind: 'spectator', fullTruth: false })[0]?.event).toEqual(input.event);
});
it('records explicit public Slayer claims and outcomes without true role or impairment', () => {
  const state: JournalState = { gameId: 'test', dayNumber: 1, phase: 'day', journal: { entries: [], revealed: false } };
  recordGameEvent(state, { audience: { kind: 'public' }, event: { type: 'public.claim', seat: 1, claim: { type: 'slayer', target: 2, intentId: 'one' } } } as never);
  recordGameEvent(state, { audience: { kind: 'public' }, event: { type: 'declaration.resolved', actor: 1, ability: 'slayer', target: 2, intentId: 'one', died: false } } as never);
  expect(journalEntriesFor(state.journal, { kind: 'spectator', fullTruth: false })).toHaveLength(2);
});
