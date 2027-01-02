import type {
  AccountId, ActionCard, CharacterRegistry, CommandActor, DecisionGateway, DecisionId, GameEngine, GameId,
  GameLoopResult, GameProjectionOptions, GameState, GameView, GameViewer, GrimoireSeat, JournalEntry,
  PendingDecision, PhaseCompletion, PlayerKnownIdentity, PublicClaim, RandomSource, RegistrationPlan, ResolvedDayPolicy,
  RoomId, StartGameRequest, StorytellerContextSnapshot, Team, VoteVisibility,
} from '@ticktale/core';
import type { AutomaticCommand } from '../automated-host.js';
import type { ChatEntry, ChatParticipant } from '../chat-log.js';
import type { KnownDayAbility } from '../day-abilities.js';
import type { DeclarationPresentation } from '../declaration-presentation.js';
import type { DeliveryDelay } from '../delivery-clock.js';
import type { RoomCommandResult, RoomGameCommand, RoomPublicClaim } from '../game-command.js';
import type { GrimoireView, GrimoireOperation } from '../grimoire-access.js';
import type { createImmediateMadness, ImmediateMadnessView } from '../immediate-madness.js';
import type { AcceptedRoleActionStatus, RoleActionSummary } from '../role-interaction-state.js';
import type { AutomatedDecision, StorytellerControlView, StorytellerMode } from '../storyteller-control.js';
import type { GameTimes, TimeKey } from '../timing.js';

export type SessionDayStage = 'chat' | 'nominations' | 'accepting' | 'debate' | 'vote' | 'execution' | 'complete';
export type SessionLifecycle = 'starting' | 'ready' | 'running' | 'ended' | 'failed';
export interface SessionVotingView {
  readonly visibility: VoteVisibility;
  readonly threshold?: number;
  readonly id: string;
  readonly nominator: number;
  readonly nominee: number;
  readonly order: readonly number[];
  readonly cursor: number;
  readonly deadline: number;
  /** The viewer's open ballot cannot be written while the engine is paused. */
  readonly writePaused?: true;
  readonly ballots: readonly { readonly seat: number; readonly raised: boolean; readonly votes?: number; readonly useDeadVote?: boolean; readonly counted?: boolean }[];
}
export interface PublicDeclaration { readonly actor: number; readonly ability: string; readonly target: number; readonly intentId: string }
export interface DeclarationReview { readonly id: string; readonly actor: number; readonly day: number; readonly claim: PublicClaim }
export type DeclarationReviewResult = Omit<DeclarationReview, 'claim'> & { readonly allowed: boolean };
export interface GameSessionSnapshot {
  readonly madnessTasks?: ReturnType<GameEngine['getMadnessTasks']>;
  readonly immediateMadness?: ImmediateMadnessView;
  readonly declarationPresentation?: DeclarationPresentation;
  readonly declarationReviewDetails?: { readonly ability: string; readonly actualRole: string; readonly alive: boolean;
    readonly id: string; readonly actor: number; readonly day: number; readonly stage: 'preparing' | 'review' | 'settling';
    readonly drunk: boolean; readonly poisoned: boolean; readonly eligible?: boolean; readonly remaining?: number; readonly registrationPlan?: RegistrationPlan;
    readonly reviewEffect?: string };
  readonly actionCards?: readonly ActionCard[];
  readonly phaseCompletions?: readonly PhaseCompletion[];
  readonly confirmRoutineActions?: boolean;
  readonly interactionRules?: GameState['setup']['interactionRules'];
  readonly evilChat?: { readonly members: readonly ChatParticipant[] };
  readonly manualProgression?: true;
  readonly nightObservers?: readonly number[];
  readonly pendingDeclarationReview?: DeclarationReview;
  readonly declarationReviewResult?: DeclarationReviewResult;
  /** 今天已使用的公开声明额度桶，由插件声明其键和计量方式。 */
  readonly usedDeclarationsToday?: readonly string[];
  readonly completedDeclarationIntents?: readonly string[];
  readonly pendingDeclaration?: PublicDeclaration;
  readonly declarationResult?: PublicDeclaration & { readonly text: string };
  readonly grimoire?: GrimoireView;
  readonly grimoireCompleted?: true;
  readonly actions: readonly RoleActionSummary[];
  readonly gameId: GameId;
  readonly storytellerControl?: StorytellerControlView;
  readonly lifecycle: SessionLifecycle;
  readonly busy: boolean;
  readonly operation?: string;
  readonly view: GameView | null;
  readonly decisions: readonly { readonly decision: PendingDecision; readonly canAnswer: boolean; readonly deadline?: number; readonly delegated?: boolean }[];
  readonly groupChoices?: readonly import('@ticktale/core').GroupChoiceView[];
  readonly voting: SessionVotingView | null;
  /** Owner-only known voting policy, independent of whether the night ability took effect. */
  readonly butlerVote?: { readonly master: number | null; readonly unlocked: boolean };
  readonly dayPolicy?: ResolvedDayPolicy;
  readonly nominationCandidates?: readonly number[];
  readonly knownAbilityRemaining?: number;
  readonly dayAbilities?: readonly KnownDayAbility[];
  readonly executedToday?: boolean;
  readonly dayPreview?: readonly string[];
  readonly dawn?: { readonly day: number; readonly deaths: readonly number[] };
  readonly executionResolved: boolean;
  readonly dayStage: SessionDayStage;
  readonly pendingNomination?: { readonly nominator: number; readonly nominee: number };
  readonly phaseDeadline?: number;
  readonly deadVoteAvailable?: boolean;
  readonly revealedIdentities?: readonly { readonly seat: number; readonly role: string; readonly alignment: 'good' | 'evil' }[];
  readonly error?: string;
  /** 该查看者已送达的可见日志条数；不是 seq。日志内容走 `session.journal` 分页拉取。 */
  readonly journalHead: number;
  readonly journalEpoch: string;
}

export interface GameJournalPageOptions {
  /** 送达顺序里的位置下标（从 0 开始），不是 seq。 */
  readonly afterOffset: number;
  readonly epoch: string;
  readonly limit: number;
}

export interface GameJournalPage {
  readonly entries: readonly JournalEntry[];
  /** 当前总送达条数，即该查看者的 `journalHead`。 */
  readonly head: number;
  readonly epoch: string;
  readonly hasMore: boolean;
}

export type ChatSpeaker = number | { readonly kind: 'storyteller' | 'spectator'; readonly id: AccountId; readonly name: string };

export interface PublishedChat {
  readonly channel?: 'evil';
  readonly kind: 'chat';
  readonly id: string;
  readonly publishOrder: number;
  readonly day: number;
  readonly phase: GameState['phase'];
  readonly from: ChatSpeaker;
  readonly to?: ChatSpeaker;
  readonly entry: ChatEntry;
}

type PublishedVote = {
  readonly kind: 'vote';
  readonly id: string;
  readonly publishOrder: number;
  readonly day: number;
  readonly nominator: number;
  readonly nominee: number;
  readonly raised: boolean;
  readonly votes?: number;
  readonly useDeadVote: boolean;
};
type PublishedRoleAction = Omit<AcceptedRoleActionStatus, 'actorSeat'> & {
  readonly kind: 'role-action';
  readonly publishOrder: number;
};

export type SeatHistoryEvent = PublishedChat | PublishedVote | PublishedRoleAction | {
  readonly kind: 'journal';
  readonly publishOrder: number;
  readonly entry: JournalEntry;
  readonly grimoire?: readonly GrimoireSeat[];
};

export interface RoomJournalObservation {
  readonly entry: JournalEntry;
  readonly publicEntry?: JournalEntry;
  readonly deliveries?: readonly { readonly accountId: AccountId; readonly entry: JournalEntry }[];
}

export interface RoomArchiveObserver {
  admitted?(gameId: GameId, member: { accountId: AccountId; seat: number; displayName: string; guest?: boolean }): void;
  interrupted(gameId: GameId): void;
  journal(gameId: GameId, entries: readonly RoomJournalObservation[]): void;
  players(gameId: GameId, players: readonly Pick<GameState['players'][number], 'seat' | 'role' | 'alignment' | 'alive'>[]): void;
}

export interface GameSessionDeps {
  readonly confirmRoutineActions?: boolean;
  readonly archive?: RoomArchiveObserver;
  /** Simulations keep choices and phase changes under explicit user control. */
  readonly manualProgression?: boolean;
  readonly liveStorytelling?: boolean;
  readonly deliveryDelay?: DeliveryDelay;
  readonly script?: StorytellerContextSnapshot['script'];
  readonly roleMetadata?: (id: string) => { readonly name?: string; readonly team?: Team } | undefined;
  readonly storytellerAccountId?: AccountId;
  readonly deliveryRandom?: () => number;
  readonly automatedHost?: boolean;
  readonly members?: readonly { readonly accountId: AccountId; readonly seat: number | null; readonly displayName?: string; readonly ai?: boolean }[];
  readonly times?: GameTimes;
  readonly roomId: RoomId;
  readonly gameId: GameId;
  readonly registry: CharacterRegistry;
  readonly random: RandomSource;
  readonly gateway?: DecisionGateway;
  readonly knowledge?: ReadonlyMap<number, PlayerKnownIdentity>;
  readonly now?: () => number;
  readonly onChange?: () => void;
  readonly decideStoryteller?: AutomatedDecision;
  readonly voteDurationMs?: number;
}
/** Internal session: the manager owns admission, authentication, queue and persistence. */
export interface GameSession {
  readonly nightReservations: ReturnType<typeof import('../table/reservations.js').createNightReservations>;
  updateTable(update: import('@ticktale/core').TableUpdate): void;
  readonly evilChatMembers: readonly ChatParticipant[] | undefined;
  getStorytellerContext(): StorytellerContextSnapshot;
  syncMembers(members: readonly { readonly accountId: AccountId; readonly seat: number | null }[]): void;
  grimoireOperation(operation: GrimoireOperation, id: string, viewer: GameViewer, actorId?: AccountId): void;
  readonly times: GameTimes;
  setTime(key: TimeKey, value: number): void;
  readonly roomId: RoomId;
  readonly gameId: GameId;
  readonly initialized: boolean;
  readonly state: GameState;
  readonly publicVoiceDay: number | undefined;
  readonly pending: readonly PendingDecision[];
  readonly closed: boolean;
  readonly busy: boolean;
  readonly canInterruptDeclaration: boolean;
  declarationReplay(command: RoomGameCommand, actor: CommandActor): Promise<RoomCommandResult> | undefined;
  supportsDeclarationInterrupt(claim: RoomPublicClaim): boolean;
  interruptDeclaration(command: RoomGameCommand, actor: CommandActor): Promise<RoomCommandResult>;
  supportsMadnessInterrupt(): boolean;
  automaticMadness(): Extract<RoomGameCommand, { type: 'judgeMadness' }> | undefined;
  interruptMadness(command: Extract<RoomGameCommand, { type: 'judgeMadness' }>, actor: CommandActor): Promise<RoomCommandResult>;
  readonly lifecycle: SessionLifecycle;
  start(request: StartGameRequest, actorId?: AccountId): Promise<GameLoopResult>;
  validate(command: RoomGameCommand, actor: CommandActor): void;
  dispatch(command: RoomGameCommand, actor: CommandActor, actorId?: AccountId): Promise<RoomCommandResult>;
  answer(id: DecisionId, answer: unknown, storyteller?: boolean): void;
  decisionForAnswer(id: DecisionId): PendingDecision | undefined;
  abandon(id: DecisionId, storyteller?: boolean): void;
  recordError(actorId: AccountId): void;
  setVote(seat: number, voteId: string, raised: boolean, useDeadVote: boolean, votes?: number): void;
  advanceVote(voteId: string): void;
  setStorytellerMode(mode: StorytellerMode): void;
  setRoutineConfirmation(confirmRoutineActions: boolean): void;
  retryStoryteller(): void;
  tick(): AutomaticCommand | undefined;
  pauseAutomation(): void;
  snapshot(viewer: GameViewer, actorId?: AccountId): GameSessionSnapshot;
  /** 该查看者已送达的可见日志条数；O(1)，直接取对应送达流长度。 */
  journalHead(viewer: GameViewer): number;
  /** Only the committed public clock and journal, independent of all private and truth streams. */
  readonly chatPosition: { readonly publicJournalHead: number; readonly day: number; readonly phase: GameState['phase'] };
  /** Delivery offsets are append-only. Ordinary metadata is local; truth retains chronological seq. */
  journalPage(viewer: GameViewer, options: GameJournalPageOptions): GameJournalPage;
  /** A seat's ordinary delivery stream, including after the public truth reveal. */
  seatHistoryHead(seat: number, actorId: AccountId): number;
  seatHistory(seat: number, actorId: AccountId): readonly SeatHistoryEvent[];
  readonly seatNames: readonly { readonly seat: number; readonly name: string }[];
  project(viewer: GameViewer, options?: GameProjectionOptions): GameView;
  rememberIdentity(seat: number, identity: PlayerKnownIdentity): void;
  knownIdentity(seat: number): PlayerKnownIdentity | undefined;
  /** 将房间已提交的消息登记到本局授权历史，不触发 onChange。 */
  recordChat(entry: ChatEntry, recipients?: readonly AccountId[]): PublishedChat;
  close(): void;
}

/** 各模块只读当前操作与生命周期。写入由命令执行器和会话关闭入口负责。 */
export interface SessionRuntime {
  readonly engine: GameEngine;
  readonly speech: ReturnType<typeof createImmediateMadness>;
  readonly started: boolean;
  readonly disposed: boolean;
  readonly lifecycle: SessionLifecycle;
  readonly operation: RoomGameCommand['type'] | 'start' | undefined;
  readonly declaring: boolean;
  readonly busy: boolean;
  now(): number;
  changed(): void;
}
