import { journalCategory, journalEntrySchema, type JournalEntry, type JournalEvent } from '@ticktale/core';

export function journalEntry(seq: number, event: JournalEvent, patch: Partial<JournalEntry> = {}): JournalEntry {
  const recipient = (event.type === 'information.received' || event.type === 'grimoire.display') ? event.recipientSeat : event.type === 'choice.made' || event.type === 'choice.passed' ? event.chooserSeat : undefined;
  const publicEvent = ['declaration.resolved', 'game.started', 'game.ended', 'phase.changed', 'public.claim', 'nomination.made', 'vote.cast', 'vote.settled', 'execution.resolved', 'life.announced'].includes(event.type);
  return journalEntrySchema.parse({ id: `j${seq}`, seq, day: 0, phase: 'night', category: journalCategory(event), audience: recipient ? { kind: 'seat', seat: recipient } : { kind: publicEvent ? 'public' : 'truth' }, event, ...patch });
}
