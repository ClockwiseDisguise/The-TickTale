import type { DayAbilityKnowledgeContext, JournalEntry, PluginContext, DayAbilityActualStatus } from '@ticktale/core';

/** A projection receives authorized knowledge only; retain the boundary even in direct consumers. */
export function knowledgeWindow(view: Pick<DayAbilityKnowledgeContext, 'seat' | 'role' | 'entries' | 'origin' | 'identityOrigin'>) {
  const entries = view.entries.filter(entry => entry.audience.kind === 'public'
    || entry.audience.kind === 'seat' && entry.audience.seat === view.seat);
  const receipt = entries.findLast(entry => entry.event.type === 'information.received'
    && entry.event.recipientSeat === view.seat && entry.event.actualMessage.type === 'identity');
  // An authorized identity change need not create a journal receipt. Its sequence
  // is an inclusive boundary; a subsequent actual receipt remains authoritative.
  const identityOrigin = view.identityOrigin && (!receipt || view.identityOrigin.seq >= receipt.seq) ? view.identityOrigin : receipt;
  const identity = identityOrigin ? entries.findLastIndex(entry => entry.seq <= identityOrigin.seq) : -1;
  const revival = entries.findLastIndex(entry => entry.event.type === 'life.announced' && entry.event.seat === view.seat && entry.event.alive);
  const revived = entries[revival];
  const lifecycleOrigin = revived && (!identityOrigin || revived.seq > identityOrigin.seq) ? revived : identityOrigin;
  const origin = view.origin ?? lifecycleOrigin;
  const start = origin ? entries.findLastIndex(entry => entry.seq <= origin.seq) : -1;
  return { entries, identity, revival, start, origin, since: entries.slice(start + 1),
    epoch: origin?.id ?? `${view.seat}:${view.role}:initial` };
}

export function publiclyAliveAt(entries: readonly JournalEntry[], seat: number, before: JournalEntry): boolean {
  const index = entries.indexOf(before);
  const life = entries.slice(0, index).findLast(entry => entry.event.type === 'life.announced' && entry.event.seat === seat)?.event;
  return life?.type !== 'life.announced' || life.alive;
}

export function actualDayUse(ctx: PluginContext, remaining: number): DayAbilityActualStatus {
  return { remaining, eligible: ctx.self.alive && ctx.ability.active && remaining > 0 };
}

export const privateVisitStages = ['chat', 'nominations', 'execution', 'complete'] as const;
export const publicDeclarationStages = ['chat', 'nominations'] as const;
export const deathDeclarationStages = ['chat', 'nominations', 'execution', 'complete'] as const;
