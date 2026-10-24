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
   * Removes the target's pending role action from tonight's schedule — a
   * one-shot splice; nothing binds the player afterwards, so a mid-night
   * role change re-inserts their new role's action normally (the chosen
   * player can be woken again by other abilities). Actions added via
   * `insert` are exempt. The request is validated against the remaining
   * table at call time: with no pending role entry (the target has already
   * acted or the entry is gone) the call is a no-op.
   *
   * No role is named because none is needed: a seat never holds more than
   * one pending role entry tonight — the table is rebuilt from current
   * roles, and a mid-night role change splices the stale entry out before
   * re-inserting. Character-text conditions ("if demon") are judged by the
   * calling plugin itself, against the truth it reads via
   * `query.truePerceive`; once the judgment passes, suppress whatever entry
   * is pending.
   */
  suppress(target: PlayerRef): void;
}
