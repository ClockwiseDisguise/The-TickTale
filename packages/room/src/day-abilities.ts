import type { JournalEntry } from '@ticktale/core';

export interface KnownDayAbility {
  readonly role: 'artist' | 'savant' | 'juggler' | 'klutz';
  readonly epoch: string;
  readonly remaining: number;
  readonly firstDay?: number;
  readonly usedToday?: boolean;
  readonly publiclyDead?: boolean;
}
/** Derive only what this seat already knows; never inspect true plugin memory. */
export function knownDayAbilities({ seat, role, day, entries }: { seat: number; role: string | undefined; day: number; entries: readonly JournalEntry[] }): readonly KnownDayAbility[] {
  const visible = entries.filter(entry => entry.audience.kind === 'public' || (entry.audience.kind === 'seat' && entry.audience.seat === seat));
  const identity = visible.findLastIndex(entry => entry.event.type === 'information.received' && entry.event.recipientSeat === seat && entry.event.actualMessage.type === 'identity');
  const revival = visible.findLastIndex(entry => entry.event.type === 'life.announced' && entry.event.seat === seat && entry.event.alive);
  let start = Math.max(identity, revival);
  if (role === 'philosopher') {
    // A revived Philosopher may choose again during the night, before the
    // revival is publicly announced at dawn. Its own new choice is already
    // authorized knowledge; discard only choices from before its last death.
    const previousDeath = revival > identity ? visible.findLastIndex((entry,index)=>index<revival && entry.event.type==='life.announced' && entry.event.seat===seat && !entry.event.alive) : -1;
    const acquisitionStart = revival > identity ? Math.max(identity, previousDeath >= 0 ? previousDeath : revival) : identity;
    const acquisition = visible.findLastIndex((entry, index) => index > acquisitionStart && entry.event.type === 'choice.made' && entry.event.chooserSeat === seat && entry.event.displayRole === 'philosopher' && entry.event.choiceKind === 'role' && 'role' in entry.event.selection);
    const event = visible[acquisition]?.event;
    if (event?.type !== 'choice.made' || !('role' in event.selection)) return [];
    role = event.selection.role; start = acquisition;
  }
  if (role !== 'artist' && role !== 'savant' && role !== 'juggler' && role !== 'klutz') return [];
  const origin = visible[start];
  const epoch = origin?.id ?? `${seat}:${role}:initial`;
  const since = visible.slice(start + 1);
  if (role === 'artist') return [{ role, epoch, remaining: since.some(entry => entry.event.type === 'information.received' && entry.event.recipientSeat === seat && entry.event.actualMessage.type === 'artistAnswer') ? 0 : 1 }];
  if (role === 'savant') {
    const usedToday = since.some(entry => entry.day === day && entry.event.type === 'information.received' && entry.event.recipientSeat === seat && entry.event.actualMessage.type === 'savantStatements');
    return [{ role, epoch, remaining: usedToday ? 0 : 1, usedToday }];
  }
  if (role === 'juggler') {
    const firstDay = origin ? origin.day + (origin.phase === 'night' ? 1 : 0) : 1;
    const used = since.reduce((count, entry) => entry.day === firstDay && entry.event.type === 'public.claim' && entry.event.seat === seat && entry.event.claim.type === 'roleGuess' ? count + entry.event.claim.guesses.length : count, 0);
    return [{ role, epoch, firstDay, remaining: day === firstDay ? Math.max(0, 5 - used) : 0 }];
  }
  const life = visible.findLast(entry => entry.event.type === 'life.announced' && entry.event.seat === seat)?.event;
  const publiclyDead = life?.type === 'life.announced' && !life.alive;
  const used = since.some(entry => entry.event.type === 'public.claim' && entry.event.seat === seat && entry.event.claim.type === 'custom' && entry.event.claim.tag === 'klutz');
  return [{ role, epoch, publiclyDead, remaining: publiclyDead && !used ? 1 : 0 }];
}
