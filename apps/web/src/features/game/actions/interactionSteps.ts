import type { NightInformation } from '../night/types';
import type { NightAction } from '../model';

/** A slot can contain several independent actions. An answer belongs to the
 * same invocation, and only to the person who made the original choice. */
export function sameInvocation(a: NightAction, b: NightAction) {
  return !!a.actionId && a.actionId === b.actionId && a.groupId === b.groupId
    && a.actorId === b.actorId && a.roleId === b.roleId;
}

export function sameTargets(before: readonly string[], after: readonly string[]) {
  return before.length === after.length && before.every(id => after.includes(id));
}

/** These messages answer the actor's own preceding player choice. Notifications do not. */
export const choiceResults: Readonly<Record<string, NightInformation['messageType']>> = {
  Fortuneteller: 'demonAmongTwo',
  Chambermaid: 'wokeCount',
  Ravenkeeper: 'playerRole',
  Dreamer: 'dreamerRoles',
  Seamstress: 'sameAlignment',
  Villageidiot: 'villageIdiotAlignment',
};

/** Consecutive choices form a pair only inside the same action and actor. */
export const targetThenRole: ReadonlySet<string> = new Set(['Gambler', 'Cerenovus', 'Pithag', 'Summoner']);
