import type { NightInformation } from '../night/types';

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
