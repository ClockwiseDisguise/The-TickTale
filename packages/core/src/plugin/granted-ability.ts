import type { RoleId } from '../domain/role.js';
import type { AbilityInstanceId } from '../status/status-effects.js';

/** Virtual seat id for abilities held directly by the storyteller (e.g. Plague Doctor). */
export const STORYTELLER_SEAT = 0;

/**
 * Controls whose drunkenness/poisoning impairs a granted ability instance:
 * - `owner`: the seat carrying the ability (default, e.g. Philosopher / Pixie / Hermit)
 * - `granter`: only the granter's status impairs it (e.g. Boffin — Demon's own malady does not impair the granted ability)
 * - `both`: either owner or granter being drunk/poisoned impairs it
 * - `none`: unaffected by drunkenness/poisoning (e.g. storyteller-held abilities)
 */
export type ImpairmentPolicy = 'owner' | 'granter' | 'both' | 'none';

export interface AbilityGranter {
  readonly seat: number;
  readonly role: RoleId;
  readonly instanceId: AbilityInstanceId;
}

/**
 * A first-class runtime ability instance decoupled from `Player.role`.
 *
 * Stored in `GameState.grantedAbilities` so it is serializable and replayable.
 * Carriers may be a real player seat (>= 1) or `STORYTELLER_SEAT` (0).
 */
export interface GrantedAbility {
  /** Also retained on same-seat descendants and through posthumous effects. */
  readonly maskedBy?: RoleId;
  /** Ability that created this grant. Older saved grants may omit this field. */
  readonly sourceRole?: RoleId;
  readonly firstNightCompleted?: boolean;
  /** Requires host approval or a fresh player choice; never authorizes host substitution. */
  readonly allowStorytellerOverrideChoice?: boolean;
  readonly id: AbilityInstanceId;
  /** Carrier seat (>= 1 for a real player, 0 for storyteller). */
  readonly seat: number;
  readonly role: RoleId;
  readonly mode: 'actual' | 'simulated';
  /** Nested namespace inside the carrier's PluginState container. */
  readonly statePath: readonly string[];
  readonly granter?: AbilityGranter;
  readonly impairmentMode: ImpairmentPolicy;
  readonly persistAfterGranterDeath?: boolean;
  readonly persistAfterOwnerDeath?: boolean;
  readonly hiddenFromOwner?: boolean;
}

export interface GrantAbilityInput {
  /** A duplicate of a current ability follows the existing night, without replaying its first night. */
  readonly currentNight?: boolean;
  readonly allowStorytellerOverrideChoice?: boolean;
  /** Carrier seat; defaults to the caller's own seat. Use `STORYTELLER_SEAT` (0) for storyteller-held abilities. */
  readonly seat?: number;
  readonly role: RoleId;
  readonly mode?: 'actual' | 'simulated';
  readonly statePath?: readonly string[];
  readonly impairmentMode?: ImpairmentPolicy;
  readonly persistAfterGranterDeath?: boolean;
  readonly persistAfterOwnerDeath?: boolean;
  readonly hiddenFromOwner?: boolean;
  /** Optional explicit granter; defaults to the calling ability's seat/role/instanceId. Pass `null` for an unlinked grant. */
  readonly granter?: AbilityGranter | null;
}
