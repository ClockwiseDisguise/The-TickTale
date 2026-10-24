import type { Alignment } from './alignment.js';
import type { RoleId } from './role.js';
import type { StatusState } from './status.js';

/**
 * Authoritative record of one seat. Only the server holds the true role and
 * alignment: plugins receive truth-free `PlayerRef`s and views are projected
 * per viewer, so neither field may leak through the contract layer.
 *
 * The seat number is the player's identity for the whole game — unique, fixed
 * at game start, never renumbered (ProjectStructure.md §15 constraint 9).
 * Mid-game personnel changes are account↔seat rebindings in the room layer;
 * this record never learns about accounts.
 *
 * Deliberately not declared `extends PlayerRef` — this record is mutable
 * state, and every field here is structurally assignable to that interface.
 */
export interface Player {
  /** Seat number, 1-based; the in-game identity. See the interface doc. */
  readonly seat: number;

  /**
   * Current true role. Role-change abilities (Snake Charmer, Pit-Hag, ...)
   * swap this mid-game; Architecture.md §4 has the host re-schedule the
   * player's night action when the new slot has not passed yet.
   */
  role: RoleId;

  /**
   * Current true alignment. Stored explicitly, never derived from the role:
   * traveler alignments are per character, and role changes can flip it
   * (the Snake Charmer swap exchanges alignments with the demon).
   */
  alignment: Alignment;

  /** Cleared when the death pipeline applies the death; dead players stay in the roster. */
  alive: boolean;

  /**
   * Malady layers currently held (drunk / poisoned, Architecture.md §7).
   * Only layers are stored — the drunk/poisoned verdict derives through
   * `hasMalady` / `statusOf`, and status queries from abilities go through
   * the asked player's plugin (hooks.onStatusQuery), never through this
   * record directly.
   */
  status: StatusState;
}
