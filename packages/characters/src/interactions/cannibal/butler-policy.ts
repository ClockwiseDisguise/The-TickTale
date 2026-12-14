import type { DayAbilityKnowledgeContext, GrantedAbility, JournalEntry, KnownDayAbilityProjection } from '@ticktale/core';
import { knowledgeWindow } from '../../ability/day-knowledge.js';

/** The private grant and subsequent choices must disclose the same ability. */
export function disclosesButler(role: string, mode: GrantedAbility['mode']): boolean {
  return role === 'butler' && mode === 'actual';
}

/** The same public death boundary applies to the role card and voting, including after reconnect. */
export function currentCannibalButlerGrant(entries: readonly JournalEntry[], seat: number, afterSeq = -1) {
  const latest = entries.findLast(({ event, seq, audience }) => {
    if (seq <= afterSeq) return false;
    if (event.type === 'execution.resolved') return audience.kind === 'public' && event.died;
    return audience.kind === 'seat' && audience.seat === seat
      && event.type === 'information.received' && event.recipientSeat === seat
      && event.actualMessage.type === 'abilityGrant' && event.actualMessage.direction === 'received'
      && event.actualMessage.role === 'butler';
  });
  return latest?.event.type === 'information.received' ? latest : undefined;
}

export function projectCannibalButler(view: DayAbilityKnowledgeContext): KnownDayAbilityProjection {
  const { entries, identity, start } = knowledgeWindow(view);
  const latest = currentCannibalButlerGrant(entries, view.seat, entries[view.origin ? start : identity]?.seq);
  if (!latest) return { abilities: [] };
  return view.project({ role: 'butler', entries, origin: latest });
}
