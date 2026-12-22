import type { ActionPresentationRef } from '../../action/presentation.js';
import { findPlayer, type GameState } from '../../domain/game-state.js';
import type { DecisionId } from '../../domain/ids.js';
import type { JsonValue } from '../../domain/json.js';
import type { NightControl } from '../../night/night-control.js';
import { activeAbilityBindings, isAbilitySilenced, type AbilityContextBuilders } from '../../plugin/ability-presence.js';
import { assertPluginState } from '../../plugin/contract.js';
import { STORYTELLER_SEAT } from '../../plugin/granted-ability.js';
import type { PluginContext } from '../../plugin/plugin-context.js';
import type { CharacterRegistry } from '../../plugin/plugin-registry.js';
import { readonlySnapshot, type PluginState } from '../../plugin/plugin-state.js';
import { createEffectRuntime, frozenEffect, type EffectRuntime } from '../../status/effect-runtime.js';
import type { AbilityIdentity, AbilityInstanceId, EffectIntent } from '../../status/status-effects.js';
import type { ContextOptions } from '../context.js';
import type { NotificationRuntime } from './delivery.js';

/** 引擎接线的上下文工厂自身的错误：座位/角色/插件状态对不上，或选择答案形状不对。 */
export class EngineContextError extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'EngineContextError';
  }
}

export interface InternalContextOptions extends ContextOptions {
  /** Incarnations whose initialization is waiting for this callback to return. */
  readonly setupDependencies?: ReadonlySet<AbilityInstanceId>;
}

export const NO_NIGHT: NightControl = {
  insert: () => {},
  suppress: () => {},
  suppressWake: () => {},
  awaken: () => {},
};

export type ContextBuilders = Required<AbilityContextBuilders<PluginContext>>;

export type ActiveAction = { id: string; key: string; groupId: string; parentActionId?: string; nextStep: number };

export interface ContextRuntime {
  nextDecisionId(): DecisionId;
  nextInformationQueryId(): string;
  nextDeclarationQueryId(): string;
  nextGrantId(): AbilityInstanceId;
  nextPlayerChoiceId(seat: number): DecisionId;
  nextActionId(): string;
  nextSystemActionId(): string;
  readonly storytellerPluginState: PluginState | undefined;
  pluginStateFor(seat: number): PluginState;
  get activeAction(): ActiveAction | undefined;
  set activeAction(action: ActiveAction | undefined);
  registerAction(action: ActiveAction): void;
  findAction(id: string): ActiveAction | undefined;
  allocatePresentation(action: ActiveAction): ActionPresentationRef;
  getActionId(): string | undefined;
}

export function createContextRuntime(
  state: GameState,
  pluginStates: ReadonlyMap<number, PluginState>,
): ContextRuntime {
  let decisionSeq = 0;
  let registrationPlanSeq = 0;
  let grantSeq = state.grantedAbilities?.length ?? 0;
  let storytellerPluginState: PluginState | undefined;
  const pluginStateFor = (seat: number): PluginState => {
    const existing = pluginStates.get(seat);
    if (existing) return existing;
    if (seat === STORYTELLER_SEAT) return storytellerPluginState ??= {};
    throw new EngineContextError(`no plugin state for seat ${seat}`);
  };
  let actionSeq = state.journal.entries.length;
  let activeAction: ActiveAction | undefined;
  const actions = new Map<string, ActiveAction>();
  const allocatePresentation = (action: ActiveAction): ActionPresentationRef => Object.freeze({
    actionId: action.id, groupId: action.groupId, stepIndex: action.nextStep++,
    ...(action.parentActionId ? { parentActionId: action.parentActionId } : {}),
  });
  const playerChoiceSeq = new Map<number, number>();
  return {
    nextDecisionId: (): DecisionId => `${state.gameId}:d${++decisionSeq}` as DecisionId,
    nextInformationQueryId: () => `${state.gameId}:information-query:${++registrationPlanSeq}`,
    nextDeclarationQueryId: () => `${state.gameId}:declaration-query:${++registrationPlanSeq}`,
    nextGrantId: () => `${state.gameId}:grant:${++grantSeq}` as AbilityInstanceId,
    nextPlayerChoiceId: (seat: number): DecisionId => {
      const sequence = (playerChoiceSeq.get(seat) ?? 0) + 1;
      playerChoiceSeq.set(seat, sequence);
      return `${state.gameId}:choice:${seat}:${sequence}` as DecisionId;
    },
    nextActionId: () => `${state.gameId}:a${++actionSeq}`,
    nextSystemActionId: () => `${state.gameId}:system:${++actionSeq}`,
    get storytellerPluginState() { return storytellerPluginState; },
    pluginStateFor,
    get activeAction() { return activeAction; },
    set activeAction(action) { activeAction = action; },
    registerAction: action => { actions.set(action.id, action); },
    findAction: id => actions.get(id),
    allocatePresentation,
    getActionId: () => activeAction?.id,
  };
}

/** The same immunity predicate protects dry runs and committed transactions. */
export function createContextEffects(site: {
  readonly state: GameState;
  readonly registry: CharacterRegistry;
  readonly defaults: ContextBuilders;
  readonly notifyStatus: NotificationRuntime['notifyStatus'];
  readonly getActionId: ContextRuntime['getActionId'];
}) {
  const { state, registry, defaults, notifyStatus, getActionId } = site;
  function effectImmune(intent: EffectIntent): boolean {
    for (const entry of activeAbilityBindings(state, registry, defaults)) {
      const predicate = entry.plugin.hooks.passive?.effectImmunity;
      if (!predicate) continue;
      const result = predicate(entry.buildContext(), intent);
      if (typeof result !== 'boolean') throw new EngineContextError('effect immunity must return a synchronous boolean');
      if (result) return true;
    }
    return false;
  }

  const effects = createEffectRuntime(state, notifyStatus, getActionId, {
    tagsFor: source => registry.get(source.role)?.team === 'demon' ? ['demon-ability'] : [],
    scopeFor: (source, target) => state.grantedAbilities?.find(grant => grant.id === source.instanceId
      && grant.seat === target && grant.impairmentMode === 'granter')?.id,
    silenced: source => isAbilitySilenced(state, registry, source.seat, source.role),
    immune: effectImmune,
    beforeStatus: async intent => {
      for (const binding of activeAbilityBindings(state, registry, defaults, { seat: intent.target.seat })) {
        const hook = binding.plugin.hooks.onBeforeStatus;
        if (hook && await hook(binding.buildContext(), intent)) return true;
      }
      return false;
    },
  });
  return { effects, effectImmune };
}

/** Read a bound memory path without creating it; only transaction drafts use create. */
function nestedState(root: PluginState, path: readonly string[], create = false): PluginState {
  let current = root;
  for (const key of path) {
    const value = current[key];
    if (value === undefined) {
      const created: PluginState = {};
      if (create) current[key] = created;
      current = created;
    } else if (value !== null && typeof value === 'object' && !Array.isArray(value)) {
      current = value as PluginState;
    } else {
      throw new EngineContextError(`simulated state path ${path.join('.')} must contain objects`);
    }
  }
  return current;
}

interface PluginStateSite {
  readonly state: GameState;
  readonly pluginState: PluginState;
  readonly statePath: readonly string[];
  readonly identity: AbilityIdentity;
  readonly effects: Pick<EffectRuntime, 'get' | 'update'>;
  readonly getActionId: ContextRuntime['getActionId'];
  readonly reactionOptions: InternalContextOptions;
  readonly scopedStatus: NotificationRuntime['scopedStatus'];
}

/** Reads never create a path. Only the shared effect transaction can commit its nested draft. */
export function bindPluginState(site: PluginStateSite) {
  const { state, pluginState, statePath, identity, effects, getActionId, reactionOptions, scopedStatus } = site;

  const update: PluginContext['update'] = edit => {
    const originActionId = getActionId();
    return effects.update({
      ...identity,
      ...(originActionId ? { originActionId } : {}),
    }, pluginState, draft => {
      const boundState = nestedState(draft.state, statePath, true);
      const result = edit({ state: boundState, effects: draft.effects });
      assertPluginState(boundState);
      return result;
    }, scopedStatus(reactionOptions));
  };

  const gameFlags: PluginContext['gameFlags'] = {
    get: key => readonlySnapshot(state.ruleState?.[key] as unknown) as JsonValue | undefined,
    set: async (key, value) => {
      if (!key || ['__proto__', 'constructor', 'prototype'].includes(key)) throw new EngineContextError('invalid game flag');
      state.ruleState ??= Object.create(null);
      state.ruleState![key] = structuredClone(value);
    },
  };

  const effectsFor: PluginContext['effectsFor'] = target =>
    Object.freeze((findPlayer(state, target.seat)?.status.effects ?? []).map(frozenEffect));
  return {
    read: () => readonlySnapshot(nestedState(pluginState, statePath)),
    update, gameFlags, effectsFor, effects: Object.freeze({ get: effects.get }),
  };
}

export function restoreUses(value: unknown): void {
  if (!value || typeof value !== 'object') return;
  const object = value as Record<string, unknown>;
  delete object.usesRemaining;
  for (const nested of Object.values(object)) restoreUses(nested);
}
