import {recordGameEvent} from '../journal/index.js';
import { applyExternalRegistration, externalOption } from './external-registration.js';
import { findPlayer } from '../domain/game-state.js';
import type { GameState } from '../domain/game-state.js';
import type { Player } from '../domain/player.js';
import type { PlayerRef } from '../domain/player-ref.js';
import { statusOf } from '../domain/status.js';
import type { IdentityReading, RegisteredIdentity, RegistrationQuery } from './registration-context.js';
import { activeAbilityBindings } from '../plugin/ability-presence.js';
import type { GrantedAbility } from '../plugin/granted-ability.js';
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
  readonly buildGrantedContext?: (grant: GrantedAbility) => PluginContext | Promise<PluginContext>;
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
  const linked = new Map<string, Promise<boolean>>();
  const authorityKey = () => JSON.stringify([
    deps.cacheRevision?.() ?? 0, state.phase, state.dayNumber, state.demonHolderSeat,
    state.players.map(present => [
      present.seat, present.role, present.alignment, present.alive,
      present.status.ability?.incarnation ?? 1, statusOf(present),
    ]),
  ]);

  return async (target, reading, askerSeat = null, query) => {
    // Capture the originating action before awaiting a responder or follow-up.
    const actionId = query?.actionId ?? deps.getActionId?.();
    const player = findOccupied(state, target);
    const truth = registeredTruthOf(player, deps.registry, state);

    const responders = activeAbilityBindings(state, deps.registry, deps, { seat: player.seat, allowDead: true })
      .filter(entry => !!entry.plugin.hooks.onIdentityRegistration);
    const hasExternal = state.players.some(owner => deps.registry.get(owner.role)?.hooks.passive?.externalIdentityRegistration)
      || state.grantedAbilities?.some(grant => deps.registry.get(grant.role)?.hooks.passive?.externalIdentityRegistration);
    const option = await externalOption(state, deps, target);
    if (!responders.length && !hasExternal && !option) return truth;

    // Materialize the target's host context before taking the authority snapshot,
    // since legacy state restoration may initialize its ability identity on first build.
    const responderContexts = await Promise.all(
      responders.map(async entry => ({ respond: entry.plugin.hooks.onIdentityRegistration!, context: await entry.buildContext() })),
    );

    // Transactions revise private memory/effects; public truth may also change
    // through death or role settlement between queries on the same context.
    const authority = authorityKey();
    const key = JSON.stringify([askerSeat, player.seat, reading, actionId, query, authority]);
    const cached = answers.get(key);
    if (cached) {
      return cached;
    }

    const runChain = async (): Promise<RegisteredIdentity> => {
      if (option) {
        const shared = JSON.stringify([actionId, askerSeat, player.seat, authority, option.identity]);
        const answer = (actionId && linked.get(shared)) || option.accept();
        if (actionId) linked.set(shared, answer);
        if (await answer) return validateAnswer(player, option.identity, deps.registry);
      }
      let current = truth;
      for (const item of responderContexts) {
        current = await askResponder(player, current, item.respond, reading, askerSeat, deps, query, item.context);
      }
      return validateAnswer(player, await applyExternalRegistration(state, deps, target,
        { askerSeat, reading, truth, ...(query ? { query } : {}) }, current), deps.registry);
    };

    const pending = runChain().then(answer => {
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

export function registeredTruthOf(player: Player, registry: CharacterRegistry, state: GameState): RegisteredIdentity {
  const role = registry.get(player.role);
  if (!role) {
    throw new IdentityRegistrationError(
      `role ${player.role} of seat ${player.seat} is not registered`,
    );
  }
  return {
    seat: player.seat,
    role: player.role,
    team: state.demonHolderSeat === player.seat ? 'demon' : role.team,
    alignment: player.alignment,
  };
}

/** Role readings may vary category only through an explicit declaration or token. */
export function validRegisteredRoleTeam(answer: RegisteredIdentity, player: Player, registry: CharacterRegistry, state: GameState): boolean {
  const role = registry.get(answer.role);
  return role?.team === answer.team || role?.registrationTeams?.includes(answer.team) === true
    || (state.demonHolderSeat === player.seat && answer.role === player.role && answer.team === 'demon');
}
