import type { GameState } from '../domain/game-state.js';
import { findPlayer } from '../domain/game-state.js';
import type { Player } from '../domain/player.js';
import type { RoleId } from '../domain/role.js';
import type { CharacterRegistry } from '../plugin/plugin-registry.js';
import type { NightContext } from './night-context.js';
import type { NightControl } from './night-control.js';
import type { NightScheduler } from './night-scheduler.js';
import { createNightScheduler } from './night-scheduler.js';

/**
 * What the host passes to the context builder for one scheduled entry. The
 * builder turns it into the `NightContext` the action runs with; the full
 * PluginContext surface (choose / query / storyteller / ...) is assembled by
 * the engine, so the scheduler and pipeline stay context-agnostic.
 */
export interface NightContextRequest {
  /** Authoritative record of the acting seat, read fresh from the state. */
  readonly owner: Player;
  /**
   * Role the context is built for: the entry's own role, which scopes plugin
   * state and `ctx.self`. An inserted action keeps the inserting plugin's
   * role even if that player's role changed after the insert.
   */
  readonly role: RoleId;
  /** 1-based night ordinal, derived from the authoritative clock. */
  readonly nightNumber: number;
  /** Host-side handle to expose as `ctx.night`. */
  readonly night: NightControl;
}

/**
 * Builds the context one scheduled entry runs with. This is also where the
 * status layer hooks in (Architecture.md §7): for a drunk or poisoned owner
 * the engine wraps the returned context so `learn` lies and `kill` /
 * `protect` silently fail, while the action code stays oblivious.
 */
export type NightContextBuilder = (
  request: NightContextRequest,
) => NightContext | Promise<NightContext>;

export interface NightPipelineDeps {
  readonly registry: CharacterRegistry;
  readonly buildContext: NightContextBuilder;
}

/**
 * Runs one night: rebuilds the schedule from the players' current roles, then
 * executes its entries in slot order, rebuilding the table live as plugins
 * insert and suppress through `ctx.night`. Resolves when the table is drained
 * and the schedule is closed; plugin errors propagate to the caller, which
 * also closes the schedule so stashed controls cannot outlive the night.
 *
 * Whether a player who died earlier in the night still acts tonight is a
 * host policy that lives with the night controller; the pipeline runs every
 * scheduled entry as-is (Architecture.md §4 leaves drunk/poisoned owners in,
 * and deaths resolving mid-night are a death-pipeline concern, §6).
 */
export async function runNight(
  state: GameState,
  deps: NightPipelineDeps,
): Promise<void> {
  const scheduler: NightScheduler = createNightScheduler(state, deps.registry);
  const nightNumber = state.dayNumber + 1;

  try {
    let entry = scheduler.takeNext();
    while (entry) {
      // The authoritative record is read fresh: alive and role may have
      // changed since the entry was scheduled. The entry's role still scopes
      // the context — pending role entries are kept in sync with the player's
      // current role by the scheduler, and inserted entries intentionally
      // keep the inserting plugin's role.
      const player = findPlayer(state, entry.owner.seat);
      if (player) {
        // Seats are fixed for the game, so the record is always found; the
        // branch only keeps the defensive path from skipping the cursor.
        const control = scheduler.controlFor(player.seat, entry.role);
        const context = await deps.buildContext({
          owner: player,
          role: entry.role,
          nightNumber,
          night: control,
        });
        await entry.run(context);
      }
      entry = scheduler.takeNext();
    }
  } finally {
    scheduler.close();
  }
}
