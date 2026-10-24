import type { GameState } from '../domain/game-state.js';
import { alivePlayers, findPlayer, isFirstNight } from '../domain/game-state.js';
import type { RoleId } from '../domain/role.js';
import type { PlayerRef } from '../perception/player-ref.js';
import type { CharacterRegistry } from '../plugin/plugin-registry.js';
import type { NightAction } from '../plugin/hooks.js';
import type { NightControl, NightInsertOptions } from './night-control.js';
import type { ScheduledAction } from './night-schedule.js';

/**
 * The host refused a night request that the running night cannot honor:
 * inserting into a slot that has already passed, mutating a schedule that has
 * been closed, or an ill-formed action. Plugin code may catch this; the room
 * layer reports it like any other command error.
 */
export class NightScheduleError extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'NightScheduleError';
  }
}

/**
 * The live schedule for one night, rebuilt from the players' current true
 * roles (Architecture.md §4). Owns everything the host-side `NightControl`
 * needs: the pending action table and the night cursor that decides whether
 * an `order` slot has passed.
 *
 * The executor pops entries with `takeNext` and runs them; entries inserted
 * or removed while one is running take effect against the remaining table.
 * Nothing here survives into the next night, which the host rebuilds from
 * scratch.
 */
export interface NightScheduler {
  /** True once the night is over and no further mutations are accepted. */
  readonly closed: boolean;

  /**
   * Removes and returns the next entry to run: ascending `order`, ties in
   * insertion order. The night cursor advances to the returned entry's slot,
   * which is what later `insert` calls are validated against. `undefined`
   * when the table is drained.
   */
  takeNext(): ScheduledAction | undefined;

  /** Snapshot of the entries still to run tonight, in execution order. */
  pending(): readonly ScheduledAction[];

  /**
   * Builds the plugin-facing `NightControl` bound to one identity: the player
   * whose context the actions will run with and the role that context is
   * built for. `insert` records that identity on the new entry, so a borrowed
   * action can never run with another player's `ctx.self`; `suppress` splices
   * the target's pending role entry out of the table — one-shot, nothing
   * binds the player afterwards.
   */
  controlFor(seat: number, role: RoleId): NightControl;

  /**
   * Host hook for a mid-night role change (Architecture.md §4): drops the
   * player's stale pending role entry — the table must reflect their current
   * role — and re-inserts the new role's action if its slot has not arrived
   * yet tonight. Passes silently when the new slot is already gone: the
   * player simply starts acting as the new role from the next night.
   *
   * The caller mutates `Player.role` first; this reads the fresh truth. The
   * future role-change host API (rules/role-change.ts) wraps exactly this.
   */
  rescheduleAfterRoleChange(seat: number): void;

  /** Seals the schedule; after this `insert` throws and `suppress` no-ops. */
  close(): void;
}

interface PendingEntry {
  readonly action: ScheduledAction;
  /** Insertion sequence; tie-breaker for entries sharing a slot. */
  readonly seq: number;
}

/**
 * Builds the night scheduler from the authoritative state and registers its
 * base table: every alive player's current role, ordered by the night's
 * action-value column (`firstNightOrder` on the first night, `order` after).
 * Roles without a slot tonight, players without a hook for tonight and roles
 * missing from the registry are skipped — dead players act through `onDeath`
 * hooks, not the pipeline (Architecture.md §4).
 */
export function createNightScheduler(
  state: GameState,
  registry: CharacterRegistry,
): NightScheduler {
  const firstNight = isFirstNight(state);
  const queue: PendingEntry[] = [];
  let nextSeq = 0;
  let cursor = Number.NEGATIVE_INFINITY;
  let closed = false;

  const enqueue = (action: ScheduledAction): void => {
    queue.push({ action, seq: nextSeq++ });
    queue.sort((a, b) => a.action.order - b.action.order || a.seq - b.seq);
  };

  const removeRoleEntries = (seat: number): void => {
    for (let i = queue.length - 1; i >= 0; i -= 1) {
      const entry = queue[i];
      if (entry && entry.action.kind === 'role' && entry.action.owner.seat === seat) {
        queue.splice(i, 1);
      }
    }
  };

  for (const player of alivePlayers(state)) {
    const plugin = registry.get(player.role);
    if (!plugin) continue;
    const order = firstNight ? plugin.firstNightOrder : plugin.order;
    const run = firstNight ? plugin.hooks.onFirstNight : plugin.hooks.onNight;
    if (order === undefined || !run) continue;
    enqueue({
      kind: 'role',
      order,
      owner: { seat: player.seat, alive: player.alive },
      role: player.role,
      run,
    });
  }

  const controlFor = (seat: number, role: RoleId): NightControl => ({
    insert(action: NightAction, options: NightInsertOptions): void {
      if (closed) {
        throw new NightScheduleError(
          'tonight is over: insert must happen while the night is running',
        );
      }
      if (typeof action !== 'function') {
        throw new NightScheduleError('insert expects a night action function');
      }
      if (!Number.isFinite(options.order)) {
        throw new NightScheduleError(`insert order must be a finite number, got ${options.order}`);
      }
      if (options.order < cursor) {
        throw new NightScheduleError(
          `night slot ${options.order} has already passed (cursor at ${cursor})`,
        );
      }
      const player = findPlayer(state, seat);
      if (!player) {
        throw new NightScheduleError(`unknown seat ${seat} cannot insert an action`);
      }
      enqueue({
        kind: 'inserted',
        order: options.order,
        owner: { seat: player.seat, alive: player.alive },
        role,
        run: action,
      });
    },

    suppress(target: PlayerRef): void {
      if (closed) return;
      // One-shot splice, no lasting binding: drop whatever role entry the
      // target still has pending — a seat holds at most one (the table is
      // rebuilt from current roles and role changes splice the stale entry
      // out), so there is nothing to disambiguate. Anything else — already
      // acted, no entry — is a no-op, so a later role change re-inserts
      // normally (the chosen player can be woken again by other abilities).
      const i = queue.findIndex(
        (entry) => entry.action.kind === 'role' && entry.action.owner.seat === target.seat,
      );
      if (i !== -1) queue.splice(i, 1);
    },
  });

  const rescheduleAfterRoleChange = (seat: number): void => {
    if (closed) return;
    // The old role's pending entry no longer reflects the truth, whether or
    // not the new one can act tonight.
    removeRoleEntries(seat);
    const player = findPlayer(state, seat);
    if (!player) return;
    const plugin = registry.get(player.role);
    if (!plugin) return;
    const order = firstNight ? plugin.firstNightOrder : plugin.order;
    // Strictly future slots only: the new action value must not have arrived
    // yet, so a player swapped out of the slot currently running does not act
    // again in the swapped-in role.
    if (order === undefined || order <= cursor) return;
    const run = firstNight ? plugin.hooks.onFirstNight : plugin.hooks.onNight;
    if (!run) return;
    enqueue({
      kind: 'role',
      order,
      owner: { seat: player.seat, alive: player.alive },
      role: player.role,
      run,
    });
  };

  return {
    get closed() {
      return closed;
    },

    takeNext(): ScheduledAction | undefined {
      const next = queue.shift();
      if (next) {
        cursor = next.action.order;
        return next.action;
      }
      return undefined;
    },

    pending(): readonly ScheduledAction[] {
      return queue.map((entry) => entry.action);
    },

    controlFor,

    rescheduleAfterRoleChange,

    close(): void {
      closed = true;
    },
  };
}
