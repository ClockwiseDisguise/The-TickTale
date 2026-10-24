import type { Alignment, Team } from '../domain/alignment.js';
import type { PlayerId } from '../domain/ids.js';
import type { RoleId } from '../domain/role.js';

/** Truth-free reference handed to plugins and day events. */
export interface PlayerRef {
  readonly id: PlayerId;
  readonly seat: number;
  readonly alive: boolean;
}

/**
 * Registration result seen by an ability. Role, team and alignment may all
 * differ from the truth (Recluse, Spy, red herring, ...).
 */
export interface PerceivedPlayer {
  readonly id: PlayerId;
  readonly role: RoleId;
  readonly team: Team;
  readonly alignment: Alignment;
}
