export { afterSeat, isTraveler, activeTableRole, allowsTableNomination, type TableSetup, type TableUpdate } from './table/participants.js';
export { tableRole, tableRoles, MAX_TRAVELERS } from './table/catalog.js';
export { tableClaims, tableClaim, isTableClaim, tableFactSeats, tableBookVisibility, travelerDeparture, demonNotice, type TableClaimKind } from './table/records.js';
export type { TravelerView, TableExtras, TableAction } from './table/types.js';
export type { AccountId, Brand, DecisionId, GameId, RoomId } from './domain/ids.js';
export { ASSET_ID_PATTERN, ASSET_INT4_MAX, MAX_ASSET_NAME_LENGTH } from './domain/asset.js';
export { AVATAR_FRAME_ID_PATTERN, MAX_AVATAR_FRAME_NAME_LENGTH } from './domain/avatar-frame.js';
export { BUBBLE_THEME_ID_PATTERN, BUBBLE_THEME_INT4_MAX, MAX_BUBBLE_THEME_NAME_LENGTH } from './domain/bubble-theme.js';
export { CARD_BACK_ID_PATTERN, CARD_BACK_INT4_MAX, MAX_CARD_BACK_NAME_LENGTH } from './domain/card-back.js';
export { DEFAULT_LOADING_ANIMATION, LOADING_ANIMATIONS, type LoadingAnimation } from './domain/loading-animation.js';
export {
  CHAT_MESSAGE_MAX_CODE_POINTS,
  VISIBLE_TEXT_PATTERN,
  isVisibleText,
  ROOM_CODE_LENGTH,
  ROOM_CODE_PATTERN,
  ROOM_CODE_SOURCE,
  ROOM_KEY_MAX_LENGTH,
  ROOM_KEY_MIN_LENGTH,
  ROOM_KEY_PATTERN,
  ROOM_KEY_SOURCE,
  ROOM_TITLE_MAX_CODE_POINTS,
  isGeneratedRoomCode,
  isRoomCode,
  isRoomKey,
  normalizeRoomTitle,
} from './domain/room.js';
export {
  AI_ENTRY_ID_PATTERN,
  AI_PRESET_ID_PATTERN,
  AI_THINKING_MODES,
  AI_REASONING_EFFORTS,
  MAX_AI_OUTPUT_TOKENS,
  DEFAULT_AI_MODEL_CAPABILITIES,
  MAX_AI_API_KEY_LENGTH,
  MAX_AI_BASE_URL_LENGTH,
  MAX_AI_DOCS_URL_LENGTH,
  MAX_AI_MODEL_ENTRIES,
  MAX_AI_MODEL_LENGTH,
  MAX_AI_PRESET_NAME_LENGTH,
  MAX_AI_PRESETS,
} from './domain/ai-settings.js';
export type { AiThinkingMode, AiReasoningEffort, AiModelCapabilities } from './domain/ai-settings.js';
export { feasibleSetupRoles, randomSetupPresets } from './rules/random-setup.js';
export type { SetupPreset } from './rules/random-setup.js';
export type { Alignment, Team } from './domain/alignment.js';
export type { Phase } from './domain/phase.js';
export type { Role, RoleId } from './domain/role.js';
export type { Player } from './domain/player.js';
export { isAliveForRules, UNLIMITED_VOTES } from './domain/player.js';
export {
  abilityPresent,
  activeAbilityBindings,
  activeGrantedAbilities,
  grantedAbilityPresent,
  isGrantedAbilityImpaired,
} from './plugin/ability-presence.js';
export type {
  AbilityBinding,
  AbilityContextBuilders,
  ActiveAbilityFilter,
} from './plugin/ability-presence.js';
export { STORYTELLER_SEAT } from './plugin/granted-ability.js';
export type {
  AbilityGranter,
  GrantAbilityInput,
  GrantedAbility,
  ImpairmentPolicy,
} from './plugin/granted-ability.js';
export type {
  DayState,
  GameSetup,
  GameState,
  GameStatus,
  NominationRecord,
} from './domain/game-state.js';
export { alivePlayers, findPlayer, isFirstNight } from './domain/game-state.js';
export type { JsonObject, JsonValue } from './domain/json.js';
export type {
  GameViewFields,
  PublicDayView,
  PublicNomination,
  PublicGameView,
  PublicPlayerView,
} from './view/public-view.js';
export type {
  PlayerGameView,
  PlayerKnownIdentity,
  PlayerSelfView,
} from './view/player-view.js';
export type {
  StorytellerGameView,
  StorytellerPlayerView,
} from './view/storyteller-view.js';
export type { GameProjectionOptions, GameView, GameViewer } from './view/projector.js';
export {
  GameProjectionError, projectGameView,
} from './view/projector.js';
export type { Malady, PlayerStatus, StatusState } from './domain/status.js';
export { hasAnyMalady, hasMalady, statusOf } from './domain/status.js';
export type { PlayerRef } from './domain/player-ref.js';
export type { IdentityReading, RegisteredIdentity, RegistrationContext, RegistrationOption, CandidateFilter, RegistrationPurpose, RegistrationQuery } from './registration/registration-context.js';
export { createIdentityRegistrationResolver, IdentityRegistrationError } from './registration/identity-registration.js';
export type { IdentityRegistrationResolver, IdentityRegistrationResolverDeps } from './registration/identity-registration.js';

export type {
  ChooseAlignmentQuestion,
  ChoosePlayerQuestion,
  ChooseRoleQuestion,
  FreeformQuestion,
  PairInformationForm,
  BluffsForm,
  QuestionForm,
  InformationForm,
  DreamerInformationForm, SavantInformationForm, ArtistInformationForm, MadnessForm,
  ConfirmationForm,
  QuestionSource,
  PlayerCountRange,
  PlayerChoiceOrigin,
  QuestionSchema,
  RegisterPlayerQuestion,
  StorytellerAnswer,
  StorytellerDecider,
  StorytellerQuestion,
} from './storyteller/decision-point.js';
export { allowsPlayerCount, validPlayerCountRange } from './storyteller/decision-point.js';

export type {
  AbilityRef,
  DeathIntent,
  DeathTag,
} from './death/death-intent.js';
export type { DeathOutcome, PreventedDeath } from './death/death-outcome.js';
export { createDeathResolver, DeathPipelineError } from './death/death-resolver.js';
export type { DeathResolver, DeathResolverDeps } from './death/death-resolver.js';

export { createRevivalActions, RevivalError } from './revival/revival-actions.js';
export type {
  RevivalActionOptions,
  RevivalActions,
} from './revival/revival-actions.js';

export type {
  NightControl,
  NightInsertOptions,
} from './night/night-control.js';
export type { ScheduledAction } from './night/night-schedule.js';
export type { NightContext } from './night/night-context.js';
export { createNightScheduler, NightScheduleError } from './night/night-scheduler.js';
export type { NightProgress, NightScheduler } from './night/night-scheduler.js';
export { runNight } from './night/night-pipeline.js';
export type {
  NightContextBuilder,
  NightContextRequest,
  NightPipelineDeps,
} from './night/night-pipeline.js';

export type { DayEvent } from './day/day-bus.js';
export { projectPublicDayPolicy } from './day/policy.js';
export type { VoteVisibility, DayPolicy, ResolvedDayPolicy } from './day/policy.js';
export { createDayPolicies } from './day/policy.js';
export { createDayBus } from './day/day-bus.js';
export type { DayBus, DayBusDeps, DayEmitResult } from './day/day-bus.js';

export { assertCanNominate, nominate, NominationError } from './day/nomination.js';
export type {
  NominationDeps,
  InterruptedNomination,
  NominationOutcome,
  NominationRequest,
  NominationResolution,
} from './day/nomination.js';
export { publicVoteBalance, runVoting, VotingError } from './day/voting.js';
export type {
  VoteAnswer,
  VoteDecisionQuestion,
  VoteOutcome,
  VoteRequest,
  VotingDeps,
} from './day/voting.js';
export { ExecutionError, settleExecution } from './day/execution.js';
export type { ExecutionDeps, ExecutionSettlement } from './day/execution.js';
export { PublicClaimError, submitPublicClaim } from './day/public-claim.js';
export type { PublicClaimDeps, PublicClaimRequest } from './day/public-claim.js';

export { changePlayerRole, RoleChangeError } from './rules/role-change.js';
export type {
  RoleMutation,
  RoleBatchOptions,
  RoleChangeDeps,
  RoleChangeOptions,
} from './rules/role-change.js';

export {
  assertValidSetup,
  baseSetupComposition,
  canReserveMinion,
  expectedSetupComposition,
  expectedSetupCompositionForSeats,
  poolPlans,
  outsiderAdjustmentAlternatives,
  outsiderChoicesFromPresets,
  scriptFeasibility,
  scriptPlayerLimit,
  SETUP_TEAMS,
  SetupError,
  validateSetup,
} from './rules/setup.js';
export type {
  ScriptFeasibility,
  ScriptFeasibilityPlayerCount,
  ScriptRequirementGap,
  SetupChoices,
  SetupComposition,
  SetupDeps,
  SetupIssue,
  SetupIssueCode,
  SetupRequest,
  SetupScript,
  SetupSeat,
  SetupTeam,
  SetupValidation,
} from './rules/setup.js';

export { baseWinVerdict, evaluateWinCondition } from './rules/win-condition.js';
export type {
  WinConditionDeps,
  WinConditionOutcome,
  WinConditionRequest,
} from './rules/win-condition.js';

export {
  createStatusRegistrationResolver,
  StatusRegistrationError,
} from './registration/status-registration.js';
export type {
  StatusRegistrationResolver,
  StatusRegistrationResolverDeps,
} from './registration/status-registration.js';
export { advanceAbilityInstance, abilityIdentityFor, createEffectRuntime, EffectUpdateError } from './status/effect-runtime.js';
export type { EffectRuntime } from './status/effect-runtime.js';
export type {
  EffectId, AbilityInstanceId, AbilityIdentity, StatusEffect, EffectSuspension,
  CreateStatusEffect, SuspensionReason, EffectReader, EffectDraft, PluginUpdateDraft,
  EffectIntent, EffectTag,
} from './status/status-effects.js';

export type { IdGenerator } from './ports/id-generator.js';
export type { RandomSource } from './ports/random-source.js';
export type { Storyteller } from './ports/storyteller.js';
export type {
  DecisionGateway,
  DecisionGatewayDeps,
  DecisionRequest,
  PendingDecision,
} from './ports/decision-gateway.js';
export { createDecisionGateway, DecisionGatewayError, DecisionAbandonedError } from './ports/decision-gateway.js';

export type { DeepReadonly, PluginState } from './plugin/plugin-state.js';
export type {
  ChooseContext,
  ChoosePlayerOptions,
  ChoosePlayersOptions,
  ChooseRoleOptions,
  KillOptions,
  PluginContext,
  ActionContext,
  ActionResolution,
  ActionRule,
  PluginPlayer,
  PluginAbility,
  SelfPlayerRef,
} from './plugin/plugin-context.js';
export type {
  AbilityLostEvent,
  AbilityLostReason,
  AbilityLostTrigger,
  AbilityTriggeredEvent,
  RoleChangeEvent,
  CharacterHooks,
  DawnEvent,
  DayListener,
  DeathEvent,
  DeathListener,
  DeathTrigger,
  DuskEvent,
  ExecutionCommittedEvent,
  ExecutionEvent,
  NightAction,
  NightResolveEvent,
  NightResolveTrigger,
  StatusChangedEvent,
  StatusChangedTrigger,
  NightSchedulePlan,
  NightSchedulePlanner,
  NightScheduleView,
  NominationEvent,
  NominationResponse,
  PassiveModifier,
  IdentityRegistrationEvent,
  IdentityRegistrationResponder,
  PublicClaim,
  PublicClaimEvent,
  StatusRegistrationEvent,
  StatusRegistrationResponder,
  VoteBallot,
  VoteBallotView,
  WillDeathTrigger,
  VoteDraft,
  VoteDraft as VoteSettlementDraft,
  VoteResultEvent,
  PostVoteEvent,
  VoteTally,
  SetupTrigger,
  GameVerdict,
  PhraseTriggeredEvent,
  StorytellerActionEvent,
  WinCheckEvent,
  WinCheckTrigger,
  WinConditionEvaluator,
} from './plugin/hooks.js';
export type {
  CharacterPlugin,
  ProvidedAbilityView,
  SetupCandidateView,
  SetupModifier,
  SetupRequirement,
  SetupRule,
} from './plugin/character-plugin.js';
export { SETUP_RULES, setupRequirements } from './plugin/character-plugin.js';
export { assertGameSetup, GameSetupError, validateGameSetup } from './rules/setup.js';
export type {
  GameSetupInput,
  GameSetupIssue,
  GameSetupIssueCode,
  GameSetupValidation,
  SetupDistribution,
  SetupPlayer,
} from './rules/setup.js';
export {
  CharacterContractError,
  assertCharacterContract,
  assertCharacterContracts,
  assertPluginState,
  validateCharacterContract,
  validateCharacterContracts,
  validatePluginState,
  validateUsesRemaining,
} from './plugin/contract.js';
export type {
  CharacterContractIssue,
  CharacterContractIssueCode,
  CharacterContractResult,
} from './plugin/contract.js';
export type { CharacterRegistry } from './plugin/plugin-registry.js';

export { createContextFactory, EngineContextError } from './engine/context.js';
export type {
  ContextFactory,
  ContextFactoryDeps,
  ContextOptions,
} from './engine/context.js';
export { assertCommand, CommandError } from './engine/command.js';
export type {
  Command,
  CommandActor,
  CommandType,
  EndDayCommand,
  EndNominationsCommand,
  EnterDayCommand,
  EnterNightCommand,
  ExecuteCommand,
  ForceEndCommand,
  NominateCommand,
  PlayerActor,
  PublicClaimCommand,
  StorytellerActor,
  StorytellerKillCommand,
} from './engine/command.js';
export { initialAlignment } from './engine/game-options.js';
export type {
  GameOptions,
  StartGameRequest,
  StartGameSeat,
} from './engine/game-options.js';
export {
  assertCanEnterDay,
  assertCanEnterNight,
  assertPhaseInvariants,
  enterDayPhase,
  enterNightPhase,
  PhaseTransitionError,
  transitionPhase,
} from './engine/phase-machine.js';
export type {
  PhaseSnapshot,
  PhaseTransition,
} from './engine/phase-machine.js';
export { createGameLoop, GameLoopError } from './engine/game-loop.js';
export type {
  GameLoop,
  GameLoopDeps,
  GameLoopResult,
  NominationCommandResult,
  WinCheckpoint,
} from './engine/game-loop.js';
export { createGameEngine, GameEngineError } from './engine/game-engine.js';
export type {
  CommandJournalRange,
  CommandResult,
  GameEngine,
  GameEngineDeps,
} from './engine/game-engine.js';
export type { GrimoireForm, GrimoireSeat } from './storyteller/decision-point.js';
export type { PendingStorytellerInformation, StorytellerContextSnapshot } from './storyteller/context-snapshot.js';

export * from './journal/index.js';
export * from './interactions/types.js';
export { createInteractionRegistry, emptyInteractionRegistry } from './interactions/registry.js';
export * from './day/ability-types.js';
export { resolveDayDeclaration, resolveDayPrivateVisit, projectKnownDayAbilities, getActualDayAbility, declarationQuota, declarationCanInterrupt, declarationStages, isPubliclyAlive } from './day/abilities.js';
export * from './action/presentation.js';
export * from './action/group-choice.js';
export * from './death/death-preview.js';
export type { SubjectiveInformationForm, FishermanForm, RoleListInformationForm, InformationOption, InformationPlan, InformationPlanAnswer, InformationPlanForm, InformationPlanFilterForm } from './storyteller/decision-point.js';
export type { RegistrationRead, RegistrationScope, RegistrationPlan, RegistrationPlanQuery, RegistrationPlanChoice } from './registration/registration-context.js';

export { grimoireEntryAllowed, grimoireEventSeats, grimoireOutcomeReason } from './plugin/grimoire-log.js';
export { grimoirePerceptions, parseGrimoireAnswer } from './plugin/grimoire.js';
export type { GrimoireCapability, CharacterGrimoire } from './plugin/grimoire.js';

export type { SystemAbility, SystemContext, SystemNightPlan, SystemPlanView, InformationDelivery } from './system/system-ability.js';

export type { RecognitionPlan, CharacterRecognition, SystemRequest } from './system/recognition.js';
