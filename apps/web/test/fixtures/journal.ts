import { journalCategory, journalEntrySchema, type JournalEntry, type JournalEvent } from '@ticktale/core';

export function journalEntry(seq: number, event: JournalEvent, patch: Partial<JournalEntry> = {}): JournalEntry {
  const recipient = event.type === 'group-choice.resolved' && event.visibility === 'sealed' ? event.seat : (event.type === 'information.received' || event.type === 'grimoire.display') ? event.recipientSeat : event.type === 'choice.made' || event.type === 'choice.passed' ? event.chooserSeat : undefined;
  const publicEvent = event.type === 'group-choice.resolved' && event.visibility === 'public' || ['ability.announced', 'declaration.resolved', 'game.started', 'game.ended', 'phase.changed', 'public.claim', 'nomination.made', 'vote.cast', 'vote.handsShown', 'vote.completed', 'vote.settled', 'execution.resolved', 'life.announced'].includes(event.type);
  return journalEntrySchema.parse({ id: `j${seq}`, seq, day: 0, phase: 'night', category: journalCategory(event), audience: recipient ? { kind: 'seat', seat: recipient } : { kind: publicEvent ? 'public' : 'truth' }, event, ...patch });
}

/** Read the visible sentence independently of inline emphasis markup. */
export function journalSummaryTexts(container: ParentNode = document): string[] {
  return [...container.querySelectorAll('.journal-summary')].map(row => row.textContent ?? '');
}
