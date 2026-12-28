import type { GameDto } from '@ticktale/protocol';
import type { RoomSnapshot } from '../model';
import type { JournalEntry } from '@ticktale/core';
import { currentCannibalVoteGrant, isFormulaOnly, isMaskedForm } from '@ticktale/characters/reference';

/** Derive known abilities only from this identity's authorized receipts and choices. */
export function knownExtraAbilities(entries: readonly JournalEntry[], seat: number | undefined, role: string): string[] {
  const own = entries.filter(entry => entry.audience.kind === 'seat' && entry.audience.seat === seat);
  const identity = own.findLastIndex(entry => entry.event.type === 'information.received'
    && entry.event.recipientSeat === seat && entry.event.actualMessage.type === 'identity');
  const since = own.slice(identity + 1);
  const infos = since.flatMap(entry => entry.event.type === 'information.received' ? [entry.event] : []);
  const roles = infos.flatMap(event => event.actualMessage.type === 'abilityGrant' && event.actualMessage.direction === 'received'
    ? [event.actualMessage.role] : []);
  if (role === 'philosopher' || roles.includes('philosopher')) {
    const revival = entries.findLast(entry => entry.event.type === 'life.announced' && entry.event.seat === seat && entry.event.alive)?.seq ?? -1;
    const chosen = since.find(entry => entry.seq > revival && entry.event.type === 'choice.made'
      && entry.event.chooserSeat === seat && entry.event.displayRole === 'philosopher'
      && entry.event.choiceKind === 'role' && 'role' in entry.event.selection);
    if (chosen?.event.type === 'choice.made' && 'role' in chosen.event.selection) roles.push(chosen.event.selection.role);
  }
  if (role === 'alchemist' || roles.includes('alchemist')) {
    const formula = infos.findLast(event => event.displayRole === 'alchemist' && event.actualMessage.type === 'roleInPlay');
    if (formula?.actualMessage.type === 'roleInPlay' && !isFormulaOnly(formula.actualMessage.role)) roles.push(formula.actualMessage.role);
  }
  const extra = new Set(roles.filter(id => id !== role));
  if (seat !== undefined && (role === 'cannibal' || extra.has('cannibal'))) {
    for (const voteRole of ['butler', 'zealot']) {
      if (extra.has(voteRole) && !currentCannibalVoteGrant(entries, seat, own[identity]?.seq, voteRole)) extra.delete(voteRole);
    }
  }
  return [...extra];
}

export function knownSeatRole(self: NonNullable<GameDto['self']>, entries: readonly JournalEntry[],
  uiRole: (id: string) => string, inherited: string[]): RoomSnapshot['myRole'] {
  if (!self.role) return;
  const roleId = uiRole(self.role);
  const extras = [...new Set([
    ...(self.dayAbilities ?? []).filter(item => !isMaskedForm(item.role) && item.role !== item.guessRole && item.role !== 'xiziDeath').map(item => uiRole(item.role)),
    ...knownExtraAbilities(entries, self.seat, self.role).map(uiRole),
    ...inherited,
  ].filter(id => id && id !== roleId))];
  return {
    remaining: self.remaining, roleId,
    ...(extras.length ? { abilityRoleId: extras[0], abilityRoleIds: extras } : {}),
    faction: self.alignment ?? 'good',
  };
}
