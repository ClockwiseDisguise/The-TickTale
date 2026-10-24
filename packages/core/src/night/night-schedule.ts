import type { RoleId } from '../domain/role.js';
import type { PlayerRef } from '../perception/player-ref.js';
import type { NightAction } from '../plugin/hooks.js';

/**
 * One entry in a single night's schedule. The host rebuilds the schedule from
 * the players' current roles every night, merges in entries added via
 * `NightControl.insert`, and skips players suppressed via
 * `NightControl.suppress`. Entries run in ascending `order`; ties run in
 * insertion order.
 */
export interface ScheduledAction {
  /** `role` for an entry derived from a character's own hook, `inserted` for one added via `NightControl.insert`. */
  readonly kind: 'role' | 'inserted';
  /** Night slot this entry runs at (action value, ascending). */
  readonly order: number;
  /** Player whose context the action runs with. */
  readonly owner: PlayerRef;
  /** Role the action belongs to; the host scopes plugin state by (owner, role). */
  readonly role: RoleId;
  /** The hook invocation for this entry. */
  readonly run: NightAction;
}
