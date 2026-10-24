import type { Alignment, Team } from '../domain/alignment.js';
import type { RoleId } from '../domain/role.js';

/**
 * Truth-free reference handed to plugins and day events. The seat number is
 * the in-game identity: it is frozen at game start and never renumbers
 * (ProjectStructure.md §15 constraint 9), so references stay valid for the
 * game's lifetime. Who the human behind a seat is lives in the room layer's
 * account↔seat binding and never enters core.
 */
export interface PlayerRef {
  readonly seat: number;
  readonly alive: boolean;
}

/**
 * Registration result seen by an ability. Role, team and alignment may all
 * differ from the truth (Recluse, Spy, red herring, ...).
 */
export interface PerceivedPlayer {
  readonly seat: number;
  readonly role: RoleId;
  readonly team: Team;
  readonly alignment: Alignment;
}
