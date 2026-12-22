import type { ActionPresentationRef } from '../../action/presentation.js';
import type { GameState } from '../../domain/game-state.js';
import type { DecisionId } from '../../domain/ids.js';
import { STORYTELLER_SEAT } from '../../plugin/granted-ability.js';
import type { PluginState } from '../../plugin/plugin-state.js';
import type { AbilityInstanceId } from '../../status/status-effects.js';
import { EngineContextError } from './errors.js';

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
