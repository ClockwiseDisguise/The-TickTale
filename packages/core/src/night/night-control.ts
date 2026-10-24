import type { PlayerRef } from '../perception/player-ref.js';
import type { NightAction } from '../plugin/hooks.js';

export interface NightInsertOptions {
  /** Night slot to run the inserted action at. */
  readonly order: number;
}

/**
 * Plugin-facing handle on tonight's schedule. Both operations affect only the
 * current night; nothing carries over to the next one.
 */
export interface NightControl {
  /**
   * Schedules an extra action to run later tonight. The action runs with the
   * context of the plugin that inserted it — running it with another player's
   * context would leak that player's true role through `ctx.self`.
   *
   * The host rejects an `order` whose slot has already passed tonight.
   */
  insert(action: NightAction, options: NightInsertOptions): void;

  /**
   * Prevents the target's own role action from running for the rest of
   * tonight, including a role-change re-insertion; explicitly inserted
   * actions still run. The request binds to the player, not the role, so a
   * mid-night transformation does not lift it. Suppressing a player who has
   * already acted is a no-op.
   *
   * As with `kill`, "if ..." conditions from the character text (e.g. the
   * Exorcist's "if demon") are resolved by the host against the truth; a
   * failed condition silently voids the request.
   */
  suppress(target: PlayerRef): void;
}
