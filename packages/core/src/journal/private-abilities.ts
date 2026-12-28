import type { JournalEntry } from './index.js';

/** Even a revealed journal or a grimoire must not publish a private ruling.
 * Follow the action and its effects, not substrings of role names in free text. */
export function disclosedJournal(entries: readonly JournalEntry[]): readonly JournalEntry[] {
  const actions = new Set<string>();
  const roles = new Map<number, Set<string>>();
  for (const entry of entries) {
    const { event, actorSeat, actionId } = entry;
    if (!entry.privateAbility) continue;
    if (actionId) actions.add(actionId);
    if (actorSeat && 'role' in event && typeof event.role === 'string') {
      const bound = roles.get(actorSeat) ?? new Set<string>();
      bound.add(event.role);
      if (event.type === 'ruling.made' && event.rule === 'chooseRole' && typeof event.answer === 'string')
        bound.add(event.answer);
      roles.set(actorSeat, bound);
    }
  }
  if (!actions.size && !roles.size) return entries;
  return entries.filter(({ privateAbility, audience, event, actorSeat, actionId }) => {
    if (audience.kind !== 'truth') return true;
    if (privateAbility || actionId && actions.has(actionId)) return false;
    if ('originActionId' in event && event.originActionId && actions.has(event.originActionId)) return false;
    if (event.type === 'effect.changed' && event.sourceSeat && roles.get(event.sourceSeat)?.has(event.role)) return false;
    if (event.type === 'death.resolved' && [...event.preventedBy ?? [], ...event.bypassedPreventions ?? []]
      .some(by => by.seat && roles.get(by.seat)?.has(by.role))) return false;
    return !(actorSeat && 'role' in event && typeof event.role === 'string' && roles.get(actorSeat)?.has(event.role));
  });
}
