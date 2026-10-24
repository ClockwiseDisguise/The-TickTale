import { findPlayer } from '../domain/game-state.js';
import type { GameState } from '../domain/game-state.js';
import type { Player } from '../domain/player.js';
import { statusOf } from '../domain/status.js';
import type { PlayerStatus } from '../domain/status.js';
import type { PlayerRef } from '../perception/player-ref.js';
import type { PluginContext } from '../plugin/plugin-context.js';
import type { CharacterRegistry } from '../plugin/plugin-registry.js';

/** Raised for status queries against a seat no player occupies. */
export class StatusQueryError extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'StatusQueryError';
  }
}

export interface StatusResolverDeps {
  readonly registry: CharacterRegistry;
  /**
   * Builds the asked player's own context for its `onStatusQuery` responder —
   * the full PluginContext surface is assembled by the engine, so the resolver
   * stays context-agnostic. Only invoked when the plugin declares a responder.
   */
  readonly buildContext: (player: Player) => PluginContext | Promise<PluginContext>;
}

/**
 * Resolves one status query: the runtime behind `ctx.query.status`
 * (Architecture.md §7/§8). The host computes the authoritative condition from
 * the state, then hands it to the asked player's character plugin — its
 * `onStatusQuery` return value, not the truth, is the answer, so characters
 * like a "might register as alive" demon can lie. Without a responder the
 * truth passes through unchanged.
 *
 * This is the target-side registration only; whether a drunk or poisoned
 * *asker* sees a distorted answer on top is the status wrapper's job, which
 * wraps the asker's whole context before the action runs.
 */
export type StatusResolver = (
  target: PlayerRef,
  askerSeat?: number | null,
) => Promise<PlayerStatus>;

export function createStatusResolver(
  state: GameState,
  deps: StatusResolverDeps,
): StatusResolver {
  return async (target, askerSeat = null) => {
    const player = findOccupied(state, target);
    const truth = statusOf(player);
    const respond = deps.registry.get(player.role)?.hooks.onStatusQuery;
    if (!respond) {
      return truth;
    }

    const context = await deps.buildContext(player);
    return respond(context, { askerSeat, truth });
  };
}

function findOccupied(state: GameState, target: PlayerRef): Player {
  const player = findPlayer(state, target.seat);
  if (!player) {
    throw new StatusQueryError(`no player occupies seat ${target.seat}`);
  }
  return player;
}

/**
 * The truth channel behind `ctx.query.trueStatus`: the authoritative
 * condition with no registration rules applied — the status counterpart of
 * `truePerceive`, read from the same place the storyteller view projects
 * (`statusOf`). No responder runs on this path, so a plugin that answers
 * `status` with lies cannot move it. Whether a drunk or poisoned asker sees
 * a distorted answer on top is the status wrapper's job (Architecture.md §7).
 *
 * Self truth is deliberately not offered as a channel: `ctx.self` carries no
 * malady status, and `query.status(ctx.self)` is the registered view through
 * the owner's own responder, never a privileged truth.
 */
export type TrueStatusResolver = (target: PlayerRef) => Promise<PlayerStatus>;

export function createTrueStatusResolver(state: GameState): TrueStatusResolver {
  return async (target) => statusOf(findOccupied(state, target));
}
