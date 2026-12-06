import {recordGameEvent} from '../journal/index.js';
import { findPlayer } from '../domain/game-state.js';
import type { GameState } from '../domain/game-state.js';
import type { Player } from '../domain/player.js';
import type { PlayerRef } from '../domain/player-ref.js';
import { statusOf } from '../domain/status.js';
import type { IdentityReading, RegisteredIdentity, RegistrationQuery } from './registration-context.js';
import type { IdentityRegistrationResponder } from '../plugin/hooks.js';
import type { PluginContext } from '../plugin/plugin-context.js';
import type { CharacterRegistry } from '../plugin/plugin-registry.js';

/** 查一个没人坐的座位、座位角色没注册，或登记答案引用了不存在的角色时抛出。 */
export class IdentityRegistrationError extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'IdentityRegistrationError';
  }
}

export interface IdentityRegistrationResolverDeps {
  readonly getActionId?: () => string | undefined;
  readonly registry: CharacterRegistry;
  /** Private-memory transactions may change registration without changing status. */
  readonly cacheRevision?: () => number;
  /**
   * 为被查玩家建出他自己的上下文，交给 `onIdentityRegistration` 应答者用。
   * 完整的 PluginContext 由引擎拼，所以这里不依赖具体上下文长什么样。
   * 只在插件声明了应答者时调用；角色自己判断登记能力是否生效。
   */
  readonly buildContext: (player: Player) => PluginContext | Promise<PluginContext>;
}


export type IdentityRegistrationResolver = (
  target: PlayerRef,
  reading: IdentityReading,
  askerSeat?: number | null,
  query?: RegistrationQuery,
) => Promise<RegisteredIdentity>;

export function createIdentityRegistrationResolver(
  state: GameState,
  deps: IdentityRegistrationResolverDeps,
): IdentityRegistrationResolver {
  const answers = new Map<string, Promise<RegisteredIdentity>>();
  const authorityKey = () => JSON.stringify([
    deps.cacheRevision?.() ?? 0, state.phase, state.dayNumber,
    state.players.map(present => [
      present.seat, present.role, present.alignment, present.alive,
      present.status.ability?.incarnation ?? 1, statusOf(present),
    ]),
  ]);

  return async (target, reading, askerSeat = null, query) => {
    // Capture the originating action before awaiting a responder or follow-up.
    const actionId = query?.actionId ?? deps.getActionId?.();
    const player = findOccupied(state, target);
    const truth = truthOf(player, deps.registry);

    const respond = deps.registry.get(player.role)?.hooks.onIdentityRegistration;
    if (!respond) {
      return truth;
    }

    // Materialize the target's host context before taking the authority snapshot,
    // since legacy state restoration may initialize its ability identity on first build.
    const context = await deps.buildContext(player);

    // Transactions revise private memory/effects; public truth may also change
    // through death or role settlement between queries on the same context.
    const authority = authorityKey();
    const key = JSON.stringify([askerSeat, player.seat, reading, actionId, query, authority]);
    const cached = answers.get(key);
    if (cached) {
      return cached;
    }

    const pending = askResponder(player, truth, respond, reading, askerSeat, deps, query, context).then(answer => {
      // Interactive registration can wait just like an information plan. Never let
      // an answer authorized before a status/identity change drive later effects.
      if (authorityKey() !== authority) throw new IdentityRegistrationError('stale identity registration');
      recordGameEvent(state,{...(actionId ? {actionId} : {}),audience:{kind:'truth'},event:{type:'registration.resolved',seat:player.seat,askerSeat,reading,...(query ? {query} : {}),before:{role:truth.role,team:truth.team,alignment:truth.alignment},after:{role:answer.role,team:answer.team,alignment:answer.alignment}}});
      return answer;
    }).catch(
      (error: unknown) => {
        answers.delete(key);
        throw error;
      },
    );
    answers.set(key, pending);
    return pending;
  };
}

async function askResponder(
  player: Player,
  truth: RegisteredIdentity,
  respond: IdentityRegistrationResponder,
  reading: IdentityReading,
  askerSeat: number | null,
  deps: IdentityRegistrationResolverDeps,
  query: RegistrationQuery | undefined,
  context: PluginContext,
): Promise<RegisteredIdentity> {
  const answer = await respond(context, { askerSeat, reading, truth, ...(query ? {query} : {}) });
  return validateAnswer(player, answer, deps.registry);
}

function validateAnswer(
  player: Player,
  answer: RegisteredIdentity,
  registry: CharacterRegistry,
): RegisteredIdentity {
  if (answer.seat !== player.seat) {
    throw new IdentityRegistrationError(
      `identity registration responder for seat ${player.seat} returned seat ${answer.seat}`,
    );
  }
  if (!registry.has(answer.role)) {
    throw new IdentityRegistrationError(
      `identity registration responder for seat ${player.seat} returned unregistered role ${answer.role}`,
    );
  }
  return answer;
}

function findOccupied(state: GameState, target: PlayerRef): Player {
  const player = findPlayer(state, target.seat);
  if (!player) {
    throw new IdentityRegistrationError(`no player occupies seat ${target.seat}`);
  }
  return player;
}

function truthOf(player: Player, registry: CharacterRegistry): RegisteredIdentity {
  const role = registry.get(player.role);
  if (!role) {
    throw new IdentityRegistrationError(
      `role ${player.role} of seat ${player.seat} is not registered`,
    );
  }
  return {
    seat: player.seat,
    role: player.role,
    team: role.team,
    alignment: player.alignment,
  };
}
