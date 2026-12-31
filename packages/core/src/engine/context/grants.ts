import { findPlayer, type GameState } from '../../domain/game-state.js';
import type { Player } from '../../domain/player.js';
import type { RoleId } from '../../domain/role.js';
import { abilityPresent } from '../../plugin/ability-presence.js';
import {
  STORYTELLER_SEAT,
  type GrantAbilityInput,
  type GrantedAbility,
} from '../../plugin/granted-ability.js';
import type { AbilityLostReason, StatusChangedEvent } from '../../plugin/hooks.js';
import type { PluginContext, SelfPlayerRef } from '../../plugin/plugin-context.js';
import type { CharacterRegistry } from '../../plugin/plugin-registry.js';
import type { NightControl } from '../../night/night-control.js';
import { RoleChangeError } from '../../rules/role-change.js';
import { abilityIdentityFor, type EffectRuntime } from '../../status/effect-runtime.js';
import type { AbilityInstanceId } from '../../status/status-effects.js';
import type { BoundAbility } from './ability.js';
import {
  EngineContextError, NO_NIGHT, type ContextBuilders, type ContextRuntime, type InternalContextOptions,
} from './runtime.js';

export interface GrantRuntimeDeps {
  readonly state: GameState;
  readonly registry: CharacterRegistry;
  readonly runtime: ContextRuntime;
  readonly effects: Pick<EffectRuntime, 'release' | 'update'>;
  readonly scopedStatus: (options?: InternalContextOptions) => ((event: StatusChangedEvent) => Promise<void>) | undefined;
  readonly buildContext: (player: Player, options?: InternalContextOptions) => PluginContext;
  readonly buildGrantedContext: (grant: GrantedAbility, options?: InternalContextOptions) => PluginContext;
  readonly onAbilityRevoked?: (id: AbilityInstanceId) => void;
  readonly onAbilityGranted?: (grant: GrantedAbility) => void;
  readonly activeNightControl?: (seat: number, role: RoleId, grant?: GrantedAbility) => NightControl | undefined;
}

export interface GrantSite {
  readonly self: SelfPlayerRef;
  readonly bound: Pick<BoundAbility, 'current' | 'identity' | 'rootInstance' | 'pluginState' | 'ability'>;
  readonly granted: GrantedAbility | undefined;
  readonly night: NightControl;
  readonly reactionOptions: InternalContextOptions;
  readonly reactionContexts: ContextBuilders;
  readonly getContext: () => PluginContext;
}

export interface GrantSection {
  retainAbility: PluginContext['retainAbility'];
  releaseRetainedAbility: PluginContext['releaseRetainedAbility'];
  grantedAbilities(): readonly GrantedAbility[];
  silenceAbility: PluginContext['silenceAbility'];
  releaseSilencedAbilities: PluginContext['releaseSilencedAbilities'];
  grantAbility: NonNullable<PluginContext['grantAbility']>;
  revokeAbility: NonNullable<PluginContext['revokeAbility']>;
}

export interface GrantRuntime {
  revokeGrantedAbility: (id: AbilityInstanceId, reason?: AbilityLostReason, options?: InternalContextOptions) => Promise<void>;
  buildGrantSection(site: GrantSite): GrantSection;
}

export function createGrantRuntime(deps: GrantRuntimeDeps): GrantRuntime {
  const { state, registry, runtime, effects, scopedStatus, buildContext, buildGrantedContext } = deps;

  async function revokeGrantedAbility(id: AbilityInstanceId, reason: AbilityLostReason = 'roleChange', options?: InternalContextOptions): Promise<void> {
    const list = state.grantedAbilities;
    if (!list?.length) return;
    const index = list.findIndex(grant => grant.id === id);
    if (index < 0) return;
    const grant = list[index]!;
    // Remove the parent first so no queued reaction can continue to use its subtree.
    list.splice(index, 1);
    for (const child of [...list].filter(item => item.granter?.instanceId === id)) {
      if (reason === 'death' && child.persistAfterGranterDeath) {
        const { granter: _source, ...persisted } = child;
        const childIndex = list.findIndex(item => item.id === child.id);
        if (childIndex >= 0) list[childIndex] = Object.freeze(persisted);
      } else await revokeGrantedAbility(child.id, reason, options);
    }
    const lost = registry.get(grant.role)?.hooks.onAbilityLost;
    if (lost) {
      await lost(buildGrantedContext(grant, options), { reason });
    }
    const currentIndex = list.findIndex(item => item.id === id);
    if (currentIndex >= 0) list.splice(currentIndex, 1);
    await effects.release({ instanceId: id, seat: grant.seat, role: grant.role }, scopedStatus(options));
    state.silencedAbilities = state.silencedAbilities?.filter(record => record.permanent || record.sourceInstance !== id);
    deps.onAbilityRevoked?.(id);
  }

  function buildGrantSection(site: GrantSite): GrantSection {
    const { self, granted, night, reactionOptions, reactionContexts, getContext } = site;
    const { current, identity, rootInstance, pluginState, ability } = site.bound;
    const { seat, role } = identity;
    const { mode } = ability;
    const { setupDependencies } = reactionOptions;
    return {
      retainAbility: async (target, allowedTeams, retainedOptions) => {
        if (!current) throw new EngineContextError('storyteller cannot retain abilities directly');
        const player = findPlayer(state, target.seat);
        if (!player) throw new EngineContextError('unknown retained ability owner');
        const records = state.retainedAbilities ??= [];
        if (!records.some(record => record.sourceInstance === abilityIdentityFor(current).instanceId && record.target === target.seat)) records.push({
          source: self.seat, ...(retainedOptions?.untilDusk ? { untilDusk: true } : {}), sourceRole: current.role,
          sourceInstance: abilityIdentityFor(current).instanceId, target: target.seat,
          teams: [...(allowedTeams ?? [registry.get(player.role)!.team])],
          ...(retainedOptions?.persistAfterSourceDeath ? { persistAfterSourceDeath: true } : {}) });
      },
      releaseRetainedAbility: async target => {
        if (!state.retainedAbilities?.some(record => record.target === target.seat && record.source === self.seat)) return;
        state.retainedAbilities = state.retainedAbilities?.filter(record => record.target !== target.seat || record.source !== self.seat);
        const player = findPlayer(state, target.seat);
        if (player && !player.alive && !abilityPresent(state, registry, player))
          await registry.get(player.role)?.hooks.onAbilityLost?.(reactionContexts.buildContext(player), { reason: 'death' });
      },
      grantedAbilities: () => Object.freeze([...(state.grantedAbilities ?? [])]),
      silenceAbility: async (target, options) => {
        if (mode !== 'actual' || !ability.active) return;
        if (!findPlayer(state, target.seat)) throw new EngineContextError('unknown silence target');
        const records = state.silencedAbilities ??= [];
        if (!records.some(record => record.sourceInstance === identity.instanceId && record.targetSeat === target.seat)) {
          records.push({ sourceSeat: self.seat, sourceInstance: identity.instanceId, sourceRootInstance: rootInstance, sourceRole: role, targetSeat: target.seat,
            ...(options?.untilDeparture ? { untilDeparture: true } : {}), ...(options?.permanent ? { permanent: true } : {}),
            ...(options?.teams ? { teams: [...options.teams] } : {}) });
        }
        await effects.update(identity, pluginState, () => {}, scopedStatus(reactionOptions));
      },
      releaseSilencedAbilities: async () => {
        state.silencedAbilities = state.silencedAbilities?.filter(record => record.sourceInstance !== identity.instanceId);
        await effects.update(identity, pluginState, () => {}, scopedStatus(reactionOptions));
      },
      grantAbility: async (input: GrantAbilityInput): Promise<GrantedAbility> => {
        const targetSeat = input.seat ?? self.seat;
        const maskedBy = targetSeat === self.seat
          ? granted?.maskedBy ?? (registry.get(ability.role)?.maskGrants ? ability.role : undefined) : undefined;
        if (targetSeat !== STORYTELLER_SEAT && !findPlayer(state, targetSeat)) {
          throw new EngineContextError(`no player occupies seat ${targetSeat}`);
        }
        if (!registry.has(input.role)) {
          throw new EngineContextError(`role ${input.role} is not registered`);
        }
        const replacesDeal = registry.get(input.role)?.setup?.rules?.includes('replace-good-with-self');
        if (replacesDeal && !maskedBy && input.mode !== 'simulated') {
          const recipient = findPlayer(state, targetSeat);
          if (!recipient || recipient.alignment !== 'good' || registry.get(recipient.role)?.team === 'traveler'
            || !getContext().interactions.allowsRoleChange(recipient, input.role)) throw new RoleChangeError('ineligible collective role recipient');
        }
        if (getContext().interactions.informationPrerequisite('grantForbidden.' + input.role)) throw new RoleChangeError('forbidden ability grant');
        const id = runtime.nextGrantId();
        const path = input.statePath ?? ['__granted', id];
        if (path.some(segment => !segment || ['__proto__', 'constructor', 'prototype'].includes(segment))) {
          throw new EngineContextError('invalid granted ability state path');
        }
        const granter = input.granter === null
          ? undefined
          : input.granter ?? (granted ? { seat: granted.seat, role: granted.role, instanceId: granted.id }
            : current ? abilityIdentityFor(current) : { seat, role: ability.role, instanceId: identity.instanceId });
        let ancestor = granter;
        const ancestors = new Set<string>();
        while (ancestor) {
          if (ancestor.role === input.role || ancestors.has(ancestor.instanceId)) throw new EngineContextError('recursive ability grant');
          ancestors.add(ancestor.instanceId);
          ancestor = state.grantedAbilities?.find(item => item.id === ancestor!.instanceId)?.granter;
        }
        const grant: GrantedAbility = Object.freeze({
          id,
          ...(input.currentNight && state.dayNumber > 0 ? { firstNightCompleted: true } : {}),
          seat: targetSeat,
          role: input.role,
          sourceRole: ability.role,
          mode: input.mode ?? ability.mode,
          statePath: Object.freeze([...path]),
          impairmentMode: input.impairmentMode ?? (targetSeat === STORYTELLER_SEAT ? 'none' : 'owner'),
          ...(granter ? { granter: Object.freeze({ ...granter }) } : {}),
          ...(input.persistAfterGranterDeath ? { persistAfterGranterDeath: true } : {}),
          ...(input.persistAfterOwnerDeath ? { persistAfterOwnerDeath: true } : {}),
          ...(maskedBy ? { maskedBy } : {}),
          ...(input.hiddenFromOwner || maskedBy ? { hiddenFromOwner: true } : {}),
          ...(input.allowStorytellerOverrideChoice ? { allowStorytellerOverrideChoice: true } : {}),
        });
        (state.grantedAbilities ??= []).push(grant);
        const grantedPlugin = registry.get(grant.role);
        // The scheduler enqueues a newly granted first-night ability, even when its
        // usual order has already passed. Do not prompt inside the granter as well.
        const scheduled = state.phase === 'night' && deps.onAbilityGranted && grantedPlugin?.setup?.initialization === 'firstNight';
        // A private ability cannot replace the dealt identities.
        const setupIdentity = scheduled || (maskedBy && replacesDeal) ? undefined
          : await grantedPlugin?.hooks.onSetup?.(buildGrantedContext(grant, { setupDependencies }));
        if (!state.grantedAbilities?.some(g => g.id === grant.id)) return grant;
        if (setupIdentity && !grant.hiddenFromOwner && grant.seat !== STORYTELLER_SEAT) {
          const targetOwner = findPlayer(state, grant.seat);
          if (targetOwner) await buildContext(targetOwner).informPlayer({ seat: targetOwner.seat, alive: targetOwner.alive }, { type: 'identity', ...setupIdentity });
        }
        await buildGrantedContext(grant, { setupDependencies }).interactions.onAbilityAcquired();
        if (state.phase === 'night') {
          const planner = grantedPlugin?.hooks.onNightSchedule;
          const grantControl = deps.activeNightControl?.(grant.seat, grant.role, grant) ?? (night !== NO_NIGHT ? night : undefined);
          if (planner && grantControl) {
            const grantCtx = buildGrantedContext(grant);
            const plans = planner({
              character: grantCtx.character, self: grantCtx.self, players: grantCtx.players,
              state: grantCtx.state, ability: grantCtx.ability, nightNumber: state.dayNumber + 1,
            });
            const minOrder = (registry.get(ability.role)?.order ?? 0) + 0.1;
            for (const plan of plans ?? []) {
              grantControl.insert(plan.action, { ...plan, order: Math.max(minOrder, plan.order) });
            }
          }
        }
        deps.onAbilityGranted?.(grant);
        return grant;
      },
      revokeAbility: async (id, reason = 'roleChange') => revokeGrantedAbility(id, reason, reactionOptions),
    };
  }

  return { revokeGrantedAbility, buildGrantSection };
}
