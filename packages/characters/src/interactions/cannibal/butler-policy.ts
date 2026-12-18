import type { DayAbilityKnowledgeContext, GrantedAbility, JournalEntry, KnownDayAbilityProjection } from '@ticktale/core';
import { knowledgeWindow } from '../../ability/day-knowledge.js';

/** The private grant and subsequent choices must disclose the same ability. */
export function disclosesVoteAbility(role: string, mode: GrantedAbility['mode']): boolean {
  return (role === 'butler' || role === 'zealot') && mode === 'actual';
}

/** The same public death boundary applies to the role card and voting, including after reconnect. */
export function currentCannibalVoteGrant(entries: readonly JournalEntry[], seat: number, afterSeq = -1, role = 'butler') {
  const latest = entries.findLast(({ event, seq, audience }) => {
    if (seq <= afterSeq) return false;
    if (event.type === 'execution.resolved') return audience.kind === 'public' && event.died;
    return audience.kind === 'seat' && audience.seat === seat
      && event.type === 'information.received' && event.recipientSeat === seat
      && event.actualMessage.type === 'abilityGrant' && event.actualMessage.direction === 'received'
      && disclosesVoteAbility(event.actualMessage.role, 'actual');
  });
  return latest?.event.type === 'information.received' && latest.event.actualMessage.type === 'abilityGrant'
    && latest.event.actualMessage.role === role ? latest : undefined;
}

export function projectCannibalButler(view: DayAbilityKnowledgeContext): KnownDayAbilityProjection {
  const { entries, identity, start } = knowledgeWindow(view);
  const latest = currentCannibalVoteGrant(entries, view.seat, entries[view.origin ? start : identity]?.seq);
  if (!latest) return { abilities: [] };
  return view.project({ role: 'butler', entries, origin: latest });
}
