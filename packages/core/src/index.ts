export type { AccountId, Brand, DecisionId, GameId, RoomId } from './domain/ids.js';
export {
  AI_ENTRY_ID_PATTERN,
  AI_PRESET_ID_PATTERN,
  MAX_AI_API_KEY_LENGTH,
  MAX_AI_BASE_URL_LENGTH,
  MAX_AI_MODEL_ENTRIES,
  MAX_AI_MODEL_LENGTH,
  MAX_AI_PRESET_NAME_LENGTH,
  MAX_AI_PRESETS,
} from './domain/ai-settings.js';
export { feasibleSetupRoles, randomSetupPresets } from './rules/random-setup.js';
export type { SetupPreset } from './rules/random-setup.js';
export type { Alignment, Team } from './domain/alignment.js';
export type { Phase } from './domain/phase.js';
export type { Role, RoleId } from './domain/role.js';
export type { Player } from './domain/player.js';
export type {
  DayState,
  GameSetup,
  GameState,
  GameStatus,
  NominationRecord,
} from './domain/game-state.js';
export { alivePlayers, findPlayer, isFirstNight } from './domain/game-state.js';
export type { JsonObject, JsonValue, LogData } from './domain/json.js';
export { LOG_TYPE_PATTERN } from './log/log-entry.js';
export type { GameLogEntry, LogSource, LogVisibility } from './log/log-entry.js';
export type { GameLog, LogEntryInput } from './log/game-log.js';
export { appendLogEntry, LogEntryError, sealLog } from './log/game-log.js';
export type { LogViewer, VisibleLogOptions } from './log/log-view.js';
export { visibleLogEntries } from './log/log-view.js';
export type {
  GameViewFields,
  PublicDayView,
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
  copyLogEntry, GameProjectionError, projectGameView, resolveLogViewer,
} from './view/projector.js';
export type {
  Malady,
  MaladyLayer,
  MaladyApplication,
  PlayerStatus,
  StatusState,
} from './domain/status.js';
export {
  applyMalady,
  clearMaladies,
  hasAnyMalady,
  hasMalady,
  maladyAlignment,
  maladyFor,
  removeMaladiesByApplier,
  removeMalady,
  statusOf,
} from './domain/status.js';

export type { PlayerRef, PerceivedPlayer, TruePlayer } from './perception/player-ref.js';
export type {
  CandidateFilter,
  PerceiveReading,
  QueryContext,
  RegistrationOption,
} from './perception/query-context.js';
export {
  createPerceiveResolver,
  createTruePerceiveResolver,
  PerceiveQueryError,
} from './perception/perceive-resolver.js';
export type {
  PerceiveResolver,
  PerceiveResolverDeps,
  TruePerceiveResolver,
} from './perception/perceive-resolver.js';

export type {
  ChooseAlignmentQuestion,
  ChoosePlayerQuestion,
  ChooseRoleQuestion,
  FreeformQuestion,
  PairInformationForm,
  BluffsForm,
  QuestionForm,
  QuestionSource,
  PlayerCountRange,
  QuestionSchema,
  RegisterPlayerQuestion,
  StorytellerAnswer,
  StorytellerDecider,
  StorytellerQuestion,
} from './storyteller/decision-point.js';
export { FakeInfoError, fakeStatusSchema, validateFakeInfo } from './storyteller/fake-info.js';
export { pairInformationSchema } from './storyteller/pair-information.js';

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
export type { NightScheduler } from './night/night-scheduler.js';
export { runNight } from './night/night-pipeline.js';
export type {
  NightContextBuilder,
  NightContextRequest,
  NightPipelineDeps,
} from './night/night-pipeline.js';

export type { DayEvent } from './day/day-bus.js';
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
export { runVoting, VotingError } from './day/voting.js';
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
  RoleChangeDeps,
  RoleChangeOptions,
} from './rules/role-change.js';

export {
  assertValidSetup,
  baseSetupComposition,
  expectedSetupComposition,
  SETUP_TEAMS,
  SetupError,
  validateSetup,
} from './rules/setup.js';
export type {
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
  createStatusResolver,
  createTrueStatusResolver,
  StatusQueryError,
} from './status/status-resolver.js';
export type {
  StatusResolver,
  TrueStatusResolver,
  StatusResolverDeps,
} from './status/status-resolver.js';
export { createMaladyActions, MaladyReleaseError } from './status/malady-actions.js';
export type { MaladyActions } from './status/malady-actions.js';
export { applyStatusModifiers } from './status/apply-status-modifiers.js';

export type { IdGenerator } from './ports/id-generator.js';
export type { RandomSource } from './ports/random-source.js';
export type { PlausibleLieRequest, Storyteller } from './ports/storyteller.js';
export type {
  DecisionGateway,
  DecisionGatewayDeps,
  DecisionRequest,
  PendingDecision,
} from './ports/decision-gateway.js';
export { createDecisionGateway, DecisionGatewayError } from './ports/decision-gateway.js';

export type { PluginState } from './plugin/plugin-state.js';
export type {
  ChooseContext,
  ChoosePlayerOptions,
  ChoosePlayersOptions,
  ChooseRoleOptions,
  KillOptions,
  LearnQuery,
  LearnOptions,
  PluginContext,
  PluginLogPayload,
  PluginLogScope,
  SelfPlayerRef,
} from './plugin/plugin-context.js';
export type {
  AbilityLostEvent,
  AbilityLostReason,
  AbilityLostTrigger,
  CharacterHooks,
  DawnEvent,
  DayListener,
  DeathEvent,
  DeathListener,
  DeathTrigger,
  DuskEvent,
  ExecutionEvent,
  NightAction,
  NightSchedulePlan,
  NightSchedulePlanner,
  NightScheduleView,
  NominationEvent,
  NominationResponse,
  PassiveModifier,
  PerceiveQueryEvent,
  PerceiveQueryResponder,
  PublicClaim,
  PublicClaimEvent,
  StatusQueryEvent,
  StatusQueryResponder,
  VoteBallot,
  VoteBallotView,
  WillDeathTrigger,
  VoteDraft,
  VoteResultEvent,
  VoteTally,
  SetupTrigger,
  GameVerdict,
  WinCheckEvent,
  WinCheckTrigger,
  WinConditionEvaluator,
} from './plugin/hooks.js';
export type {
  CharacterPlugin,
  SetupCandidateView,
  SetupModifier,
  SetupRequirement,
  SetupRule,
} from './plugin/character-plugin.js';
export { SETUP_RULES } from './plugin/character-plugin.js';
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
  CommandLogRange,
  CommandResult,
  GameEngine,
  GameEngineDeps,
} from './engine/game-engine.js';
