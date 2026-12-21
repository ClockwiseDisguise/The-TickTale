import type { Alignment } from '../domain/alignment.js';
import { findPlayer, type GameState } from '../domain/game-state.js';
import type { Player } from '../domain/player.js';
import type { RoleId } from '../domain/role.js';
import { prepareGameEvents, type JournalInput } from '../journal/index.js';
import type { RoleChangePolicyContext } from '../interactions/types.js';
import type { PluginContext } from '../plugin/plugin-context.js';
import type { CharacterRegistry } from '../plugin/plugin-registry.js';
import { abilityIdentityFor, advanceAbilityInstance } from '../status/effect-runtime.js';
import type { AbilityIdentity } from '../status/status-effects.js';

export class RoleChangeError extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'RoleChangeError';
  }
}

export interface RoleMutation {
  readonly seat: number;
  readonly nextRole: RoleId;
  /** An exchange can carry a spent one-use ability with the role. */
  readonly carryUsesFrom?: number;
  /** By default the seat keeps its alignment. */
  readonly alignment?: Alignment;
}

export interface RoleBatchOptions {
  /** Hold the new identity through the originating effect, or until nightfall during the day. */
  readonly deferIdentity?: true;
  /** Limit assignments to the role's declared capacity, subject to interaction exceptions. */
  readonly enforceRoleLimits?: boolean;
}

export interface RoleChangeDeps {
  readonly registry: CharacterRegistry;
  readonly buildContext: (player: Player) => PluginContext | Promise<PluginContext>;
}

export interface RoleChangeOptions {
  readonly getActionId?: () => string | undefined;
  readonly onRoleChanged?: (seat: number, previousRole: RoleId, nextRole: RoleId) => void;
}

export interface PlannedMutation extends RoleMutation {
  readonly player: Player;
  readonly before: RoleId;
  readonly beforeAlignment: Alignment;
  readonly previousAbility: AbilityIdentity;
}

export function planRoleChanges(state: GameState, mutations: readonly RoleMutation[]): PlannedMutation[] {
  const seen = new Set<number>();
  return mutations.map(mutation => {
    const player = findPlayer(state, mutation.seat);
    if (!player) throw new RoleChangeError(`no player occupies seat ${mutation.seat}`);
    if (seen.has(player.seat)) throw new RoleChangeError(`duplicate role change for seat ${player.seat}`);
    if (mutation.alignment !== undefined && mutation.alignment !== 'good' && mutation.alignment !== 'evil') {
      throw new RoleChangeError('invalid alignment');
    }
    seen.add(player.seat);
    return { ...mutation, player, before: player.role, beforeAlignment: player.alignment, previousAbility: abilityIdentityFor({ ...player, status:{ ...player.status } }) };
  });
}

/** Run the mechanical cleanup in production order on an isolated state before replacing any roles. */
export function projectRoleState(
  state: GameState, registry: CharacterRegistry, plan: readonly PlannedMutation[], release: (source: AbilityIdentity) => void,
  finishRoleCleanup: (change: PlannedMutation) => void,
): void {
  for (const change of plan) {
    if (!registry.has(change.nextRole)) throw new RoleChangeError(`role ${change.nextRole} is not registered`);
  }
  const grants = state.grantedAbilities ?? [];
  function revoke(grant: (typeof grants)[number]): void {
    grants.splice(grants.indexOf(grant),1);
    for (const child of grants.filter(item => item.granter?.instanceId === grant.id)) revoke(child);
    release({instanceId:grant.id,seat:grant.seat,role:grant.role});
    state.silencedAbilities = state.silencedAbilities?.filter(item => item.permanent || item.sourceInstance !== grant.id);
  }
  for (const change of plan) {
    if (change.before === change.nextRole) continue;
    const root = change.previousAbility.instanceId;
    for (const grant of grants.filter(item => item.granter?.instanceId === root)) revoke(grant);
    release(change.previousAbility);
    finishRoleCleanup(change);
  }
  for (const change of plan) {
    const player = findPlayer(state,change.seat)!;
    if (change.before !== change.nextRole) {
      player.role = change.nextRole;
      advanceAbilityInstance(player);
    }
    if (change.alignment) player.alignment = change.alignment;
  }
}

export function validateRoleChanges(
  projected: RoleChangePolicyContext, registry: CharacterRegistry, plan: readonly PlannedMutation[], options: RoleBatchOptions,
): void {
  const players = projected.players;
  const rules = registry.interactions?.all() ?? [];
  for (const change of plan) {
    const target = players.find(p => p.seat === change.seat)!;
    const collective = (id:string) => registry.get(id)?.setup?.rules?.includes('replace-good-with-self');
    if (collective(change.nextRole) && (target.alignment !== 'good' || change.beforeAlignment !== 'good' || registry.get(change.before)?.team === 'traveler'))
      throw new RoleChangeError('this role is only available to good non-travelers');
    if (collective(change.before) && change.nextRole !== change.before && players.some(p => p.role === change.before))
      throw new RoleChangeError('a single member of this group cannot change role');
    if (rules.some(rule => rule.hooks.allowsRoleChange?.(projected,target,change.nextRole) === false)) {
      throw new RoleChangeError('role change is forbidden by an interaction');
    }
    if (change.alignment && change.alignment !== change.beforeAlignment &&
        rules.some(rule => rule.hooks.allowsAlignmentChange?.(projected,target,change.alignment!) === false)) {
      throw new RoleChangeError('alignment change is forbidden by an interaction');
    }
    if (options.enforceRoleLimits && change.before !== change.nextRole) {
      const count = players.filter(p => p.role === change.nextRole).length;
      const limit = registry.get(change.nextRole)!.setup?.maxInstances ?? 1;
      if (count > limit && !rules.some(rule => rule.hooks.allowsDuplicateRole?.(projected,{target,role:change.nextRole}))) {
        throw new RoleChangeError(`role ${change.nextRole} exceeds its capacity`);
      }
    }
  }
}

/** No callbacks or awaits inside the table commit. Hooks always see a complete table. */
export async function applyRoleChanges(
  state: GameState, deps: RoleChangeDeps, plan: readonly PlannedMutation[], options: RoleChangeOptions,
  cleanup?: (change: PlannedMutation) => Promise<void>, initialized: (change: PlannedMutation) => boolean = () => true,
): Promise<void> {
  const changed = plan.filter(change => change.before !== change.nextRole);
  const actionId = options.getActionId?.();
  const truth = { ...(actionId ? {actionId} : {}), audience: {kind:'truth' as const} };
  const events: JournalInput[] = [];
  for (const { seat, before, beforeAlignment, nextRole, alignment } of plan) {
    if (before !== nextRole) events.push({ ...truth, event:{type:'identity.changed',seat,before,after:nextRole} });
    if (alignment !== undefined && alignment !== beforeAlignment) {
      events.push({ ...truth, event:{type:'alignment.changed',seat,before:beforeAlignment,after:alignment} });
    }
  }
  const journalLength = state.journal.entries.length;
  let entries = prepareGameEvents(state,events);
  for (const change of changed) {
    const lost = deps.registry.get(change.before)?.hooks.onAbilityLost;
    if (lost && initialized(change)) await lost(await deps.buildContext(change.player), { reason: 'roleChange' });
    if (cleanup) await cleanup(change);
  }
  // Loss hooks can write their own entries. Preserve their chronological order.
  if (state.journal.entries.length !== journalLength) entries = prepareGameEvents(state,events);
  for (const {player,before,nextRole,alignment} of plan) {
    if (before !== nextRole) {
      player.role = nextRole;
      advanceAbilityInstance(player);
    }
    if (alignment !== undefined) player.alignment = alignment;
  }
  state.journal.entries.push(...entries);
  for (const change of changed) options.onRoleChanged?.(change.seat, change.before, change.nextRole);
}

/** Low-level host entry point retained for existing dispatchers. */
export async function changePlayerRole(
  state: GameState, deps: RoleChangeDeps, seat: number, nextRole: RoleId, options: RoleChangeOptions = {},
): Promise<void> {
  await applyRoleChanges(state, deps, planRoleChanges(state, [{seat,nextRole}]), options);
}
