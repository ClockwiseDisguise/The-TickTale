import type { AutomatedDecision } from './storyteller-control.js';
import {
  statusOf, isAliveForRules, projectPublicDayPolicy, publicVoteBalance, UNLIMITED_VOTES, recordGameEvent, NominationError, assertCommand, copyJournalEntry, createDecisionGateway, createGameEngine, projectGameView, projectJournalEntry, MAX_JOURNAL_ENTRY_BYTES,
  resolveJournalViewer, declarationQuota, declarationStages, resolveDayPrivateVisit,
  type VoteVisibility, type ResolvedDayPolicy, type AccountId, type CharacterRegistry, type CommandActor,
  type DecisionGateway, type DecisionId, type GameEngine, type GameId, type JournalEntry,
  type GameLoopResult, type GameProjectionOptions, type GameState, type GameView, type GameViewer,
  type Team, type PendingDecision, type PlayerKnownIdentity, type PublicClaim, type RandomSource, type RoomId, type StartGameRequest, type DayAbilityKnowledgeInput, type RegistrationPlan,
} from '@ticktale/core';
import type { GrimoireForm, GrimoireSeat, PendingStorytellerInformation } from '@ticktale/core';
import { createDeliveryClock, DEFAULT_DELIVERY_DELAY, type DeliveryDelay } from './delivery-clock.js';
import { commandStateMarker } from './command-state.js';
import type { StorytellerContextSnapshot } from '@ticktale/core';
import { createGrimoireAccess, type GrimoireView, type GrimoireOperation } from './grimoire-access.js';
import { createRoleInteractionState, type AcceptedRoleActionStatus, type RoleActionSummary } from './role-interaction-state.js';
import { createRoutineConfirmationControl } from './routine-confirmation.js';
import { createActionCardState } from './action-card-state.js';
import type { ActionCard, PhaseCompletion } from '@ticktale/core';
import { createDeclarationPresentation, type DeclarationPresentation } from './declaration-presentation.js';
import { nextAutomaticCommand, type AutomaticCommand } from './automated-host.js';
import { RoomError } from './errors.js';
import { assertTime, DEFAULT_TIMES, type GameTimes, type TimeKey } from './timing.js';
import { toEngineCommand, type RoomCommandResult, type RoomGameCommand, type RoomPublicClaim } from './game-command.js';
import { createStorytellerControl, type StorytellerControlView, type StorytellerMode } from './storyteller-control.js';
import { chatEntryId, type ChatEntry, type ChatParticipant } from './chat-log.js';
import { createImmediateMadness, type ImmediateMadnessView } from './immediate-madness.js';
import { knownDayAbilityProjection, type KnownDayAbility } from './day-abilities.js';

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

export function createGameSession(deps: GameSessionDeps): GameSession {
  const now = deps.now ?? (() => 0);
  const delivery = createDeliveryClock(deps.deliveryDelay ?? DEFAULT_DELIVERY_DELAY, now, deps.deliveryRandom);
  let members = [...(deps.members ?? [])];
  let evilChatMembers: ChatParticipant[] | undefined;
  // Frozen from public setup: availability cannot reveal who is in play or healthy.
  let fixedEvilChatAllowed = false;
  const publicStatements: NonNullable<StorytellerContextSnapshot['publicStatements']>[number][] = [];
  let scriptRoles: StorytellerContextSnapshot['scriptRoles'] = [];
  const seatNames = members.flatMap(({ seat, displayName }) => seat !== null && displayName !== undefined ? [{ seat, name: displayName }] : []);
  let publishOrder = 0;
  const journalPublications = new Map<number, number>();
  const publicChats: PublishedChat[] = [];
  const directChats = new Map<AccountId, PublishedChat[]>();
  const votePublications = new Map<number, PublishedVote[]>();
  const roleActionPublications = new Map<number, PublishedRoleAction[]>();
  const grimoireDisplays = new Map<number, { readonly owner: AccountId; readonly players: readonly GrimoireSeat[] }>();
  const times = { ...DEFAULT_TIMES, ...deps.times };
  const duration = () => deps.voteDurationMs ?? times.vote * 1000;
  if (!Number.isSafeInteger(duration()) || duration() < 100) throw new RoomError('invalid-configuration', 'invalid vote duration');
  let lifecycle: SessionLifecycle = 'starting';
  let hasStarted = false;
  let disposed = false;
  let busy = false;
  let operation: string | undefined;
  let baseline: GameState | null = null;
  let executionResolved = false;
  let dayStage: SessionDayStage = 'chat';
  let phaseDeadline: number | undefined;
  let engine: GameEngine;
  let noticeQueued = false;
  let pendingDeclaration: PublicDeclaration | undefined;
  let declarationResult: (PublicDeclaration & { text: string }) | undefined;
  let pendingDeclarationReview: DeclarationReview | undefined;
  let declarationInProgress = false;
  let ballotDeclaration: Promise<RoomCommandResult> | undefined;
  let settleDeclarationReview: ((allowed: boolean) => void) | undefined;
  let activeDeclarationReview: DeclarationReview | undefined;
  let declarationReviewStage: 'preparing' | 'review' | 'settling' = 'review';
  let declarationRegistrationPlan: RegistrationPlan | undefined;
  let declarationReviewEffect: string | undefined;
  const declarationReviewResults = new Map<number, DeclarationReviewResult>();
  let lastDeclarationReviewResult: DeclarationReviewResult | undefined;
  const declarationUses = new Map<string, {day: number; units: number; execution?: number}>();
  const declarationIntents = new Map<string, { signature: string; completed: boolean; intentId: string; actor: number; promise: Promise<RoomCommandResult> }>();
  const abilityIntents = new Map<string, { signature: string; promise: Promise<RoomCommandResult> }>();
  let nomination: { nominator: number; nominee: number } | null = null;
  let dawn: GameSessionSnapshot['dawn'];
  let voteCounter = 0;
  let voting: { visibility: VoteVisibility; threshold: number; publicThreshold: number; id: string; nominator: number; nominee: number; order: number[]; cursor: number; deadline: number } | null = null;
  const hands = new Map<number, { raised: boolean; votes?: number; useDeadVote: boolean; counted?: boolean }>();
  const firstRaises = new Map<string, Set<number>>();
  const voteDecisions = new Map<number, DecisionId>();
  let ballotPolicies = new Map<number, ResolvedDayPolicy>();
  const choiceDeadlines = new Map<DecisionId, number>();
  const delegatedChoices = new Set<DecisionId>();
  const choiceGroups = new Map<string, { metadata: import('@ticktale/core').GroupChoiceMetadata; startedAt: number; deadlineAt?: number; frozen?: true;
    drafts: Map<number, import('@ticktale/core').JsonValue>; decisions: Set<DecisionId> }>();
  function groupView(group: NonNullable<ReturnType<typeof choiceGroups.get>>, seat: number | null, host: boolean): import('@ticktale/core').GroupChoiceView {
    const { metadata } = group;
    const blindHost = host && metadata.visibility === 'sealed' && gateway.pending().some(decision => decision.group?.id === metadata.id && decision.ownerSeat === 0);
    const revealDrafts = host && !blindHost || metadata.visibility === 'public' && metadata.mutableUntilDeadline
      || metadata.shareDrafts && seat !== null && metadata.seats.includes(seat);
    return { id: metadata.id, mode: metadata.mode, visibility: metadata.visibility, startedAt: group.startedAt,
      ...(group.deadlineAt !== undefined ? { deadlineAt: group.deadlineAt } : {}),
      ...(metadata.mutableUntilDeadline ? { mutableUntilDeadline: true } : {}),
      ...(metadata.shareDrafts && (host || seat !== null && metadata.seats.includes(seat)) ? { shareDrafts: true } : {}),
      ...(seat !== null && group.drafts.has(seat) ? { ownDraft: group.drafts.get(seat)! } : {}),
      ...(revealDrafts ? { drafts: [...group.drafts].map(([seat, value]) => ({ seat, value })) } : {}) };
  }
  function freezeGroup(groupId: string) {
    const group = choiceGroups.get(groupId);
    if (!group) throw new RoomError('invalid-game', '群体选择已结束');
    group.frozen = true;
    for (const decision of gateway.pending()) if (decision.group?.id === groupId) gateway.abandon(decision.id);
    changed();
  }
  function isChoiceDelegated(id: DecisionId): boolean {
    if (deps.automatedHost) return false;
    const deadline = choiceDeadlines.get(id);
    return deadline !== undefined && now() >= deadline;
  }
  function assertChoiceController(decision: PendingDecision | undefined, storyteller: boolean): void {
    if (decision?.ownerSeat === undefined || decision.kind === 'vote') return;
    if (decision.group) {
      if (decision.ownerSeat === 0 ? !storyteller : storyteller) throw new RoomError('forbidden', '群体选择只能由本席提交，主持可统一结束倒数');
      return;
    }
    const delegated = isChoiceDelegated(decision.id);
    if (storyteller && !delegated) throw new RoomError('forbidden', '玩家尚未超时，请等待玩家完成选择');
    if (!storyteller && delegated) throw new RoomError('forbidden', '操作已超时，请等待说书人代为处理');
  }
  const knowledge = new Map<number, PlayerKnownIdentity>(deps.knowledge ?? []);
  const knownIdentityOrigins = new Map<number, NonNullable<DayAbilityKnowledgeInput['identityOrigin']>>();
  const knownIdentityChanges = new Map<number, number>();
  const actionState = createRoleInteractionState(seat => knowledge.get(seat)?.role);
  const cardState = createActionCardState(seat => knowledge.get(seat)?.role, seat => engine.state.players.find(player => player.seat === seat)?.role);
  // Deferred dealing continues inside enterNight, before the scheduler publishes any slots.
  let firstNightScheduled = false;
  let cardJournalHead = 0;
  function captureCards() {
    const entries = engine.state.journal.entries;
    for (; cardJournalHead < entries.length; cardJournalHead++) cardState.observe(entries[cardJournalHead]!);
  }
  function rememberIdentity(seat: number, identity: PlayerKnownIdentity, entry?: JournalEntry) {
    const previous = knowledge.get(seat);
    if (previous?.role !== identity.role) {
      actionState.identityChanged(seat);
      if (previous && engine.initialized) {
        const change = (knownIdentityChanges.get(seat) ?? 0) + 1;
        knownIdentityChanges.set(seat, change);
        knownIdentityOrigins.set(seat, {id: `known-identity:${seat}:${change}`,
          seq: entry ? Math.max(0, seatStream(seat).indexOf(entry.seq)) : seatStream(seat).length,
          day: entry?.day ?? engine.state.dayNumber, phase: entry?.phase ?? engine.state.phase});
      }
    }
    knowledge.set(seat, { ...identity });
  }
  const errors = new Map<AccountId, string>();
  const provisionalDeliveries = new Map<number, JournalEntry>();
  /**
   * 送达顺序索引：数组里只存 seq，只追加，位置即客户端 offset。
   * fullStream 给说书人/全真相旁观者并包含已接受选择与实际送达信息；publicStream 只含
   * 已提交的公开条目；seatStreams 是公开 + 本座位私密 + 本座位已接受选择与实际送达信息。
   */
  const fullStream: number[] = [];
  const publicStream: number[] = [];
  let revealedStream: readonly number[] = [];
  const seatStreams = new Map<number, number[]>();
  /** 已提前送达、尚未进入提交基线的条目；提交时跳过，避免重复进流。 */
  const provisionalSeqs = new Set<number>();
  const announcedSeqs = new Set<number>();
  /** 桌面可见生死：初始一律存活，只在提交边界由公开公告改写，不读取工作状态。 */
  const publicAlive = new Map<number, boolean>();
  let committedCount = 0;
  let scannedCount = 0;

  /** 基线克隆只复制日志数组、共享不可变条目，避免每次行动深拷贝整本日志。 */
  function cloneBaseline(state: GameState): GameState {
    const { journal, ...rest } = state;
    return { ...structuredClone(rest), journal: { revealed: journal.revealed, entries: [...journal.entries] } };
  }

  function seatStream(seat: number): number[] {
    const existing = seatStreams.get(seat);
    if (existing) return existing;
    const created = [...publicStream];
    seatStreams.set(seat, created);
    return created;
  }

  let archiveRawHead = 0;
  const observations: RoomJournalObservation[] = [];
  function observeWorking(state: GameState) {
    if (!deps.archive || state.journal.entries.length === archiveRawHead) return;
    deps.archive.players(deps.gameId, state.players);
    for (const entry of state.journal.entries.slice(archiveRawHead)) observations.push({ entry });
    archiveRawHead = state.journal.entries.length;
  }

  function observeDelivery(entry: JournalEntry) {
    if (!deps.archive) return;
    const deliveries: { accountId: AccountId; entry: JournalEntry }[] = [];
    for (const member of members) {
      if (member.ai) continue;
      if (member.accountId === deps.storytellerAccountId) {
        deliveries.push({ accountId: member.accountId, entry });
      } else if (member.seat !== null) {
        const stream = seatStreams.get(member.seat);
        if (stream?.at(-1) === entry.seq) {
          deliveries.push({ accountId: member.accountId, entry: ordinaryEntries(stream).at(-1)! });
        }
      }
    }
    const publicEntry = publicStream.at(-1) === entry.seq ? ordinaryEntries(publicStream).at(-1)! : undefined;
    observations.push({ entry, publicEntry, deliveries });
  }

  function publishObservations() {
    if (observations.length) deps.archive!.journal(deps.gameId, observations.splice(0));
  }

  function appendCommitted(entry: JournalEntry) {
    journalPublications.set(entry.seq, ++publishOrder);
    fullStream.push(entry.seq);
    if (entry.audience.kind === 'public') {
      publicStream.push(entry.seq);
      for (const stream of seatStreams.values()) stream.push(entry.seq);
    } else if (entry.audience.kind === 'seat') {
      seatStream(entry.audience.seat).push(entry.seq);
    }
    observeDelivery(entry);
  }

  /** 提交边界：新的基线快照 + 增量维护送达索引与公开生死。 */
  function commitBaseline(state: GameState): GameState {
    baseline = cloneBaseline(state);
    if (fixedEvilChatAllowed && evilChatMembers === undefined && state.phase === 'day' && state.dayNumber >= 1) {
      const evilSeats = new Set(state.players.filter(player => player.alignment === 'evil').map(player => player.seat));
      evilChatMembers = members.flatMap(member => member.seat !== null && evilSeats.has(member.seat)
        ? [{ accountId: member.accountId, displayName: member.displayName ?? String(member.seat) }] : []);
    }
    observeWorking(state);
    for (const player of baseline.players) {
      if (!seatStreams.has(player.seat)) seatStreams.set(player.seat, [...publicStream]);
      if (!publicAlive.has(player.seat)) publicAlive.set(player.seat, true);
    }
    const entries = baseline.journal.entries;
    for (let index = committedCount; index < entries.length; index += 1) {
      const entry = entries[index]!;
      if (!provisionalSeqs.delete(entry.seq)) {
        appendCommitted(entry);
        rememberReceipt(entry);
      }
      if (entry.audience.kind === 'public' && entry.event.type === 'life.announced') {
        publicAlive.set(entry.event.seat, entry.event.alive);
      }
    }
    if (baseline.journal.revealed) revealedStream = entries.map(entry => entry.seq);
    provisionalSeqs.clear(); announcedSeqs.clear();
    committedCount = entries.length;
    scannedCount = committedCount;
    publishObservations();
    deps.archive?.players(deps.gameId, state.players);
    provisionalDeliveries.clear();
    return baseline;
  }

  function captureDeliveries() {
    if (disposed) return;
    if (engine?.initialized) captureCards();
    if (!baseline) {
      if (!deps.archive || !hasStarted) return;
      // The engine can already be waiting on a setup decision before the first dealt baseline exists.
      let working: GameState;
      try { working = engine.state; } catch { return; }
      observeWorking(working);
      publishObservations();
      return;
    }
    // Accepted choices and actual information are known immediately, even while
    // later work is suspended or eventually fails. Truth and public work wait
    // for commit; provisional deliveries are skipped when that commit arrives.
    const entries = engine.state.journal.entries;
    observeWorking(engine.state);
    for (let index = Math.max(committedCount, scannedCount); index < entries.length; index += 1) {
      const entry = entries[index]!;
      const announced = announcedSeqs.delete(entry.seq);
      const received = entry.audience.kind === 'seat' && ['information.received', 'choice.made', 'choice.passed', 'group-choice.resolved', 'grimoire.display'].includes(entry.event.type);
      if (!announced && !received) continue;
      if (provisionalDeliveries.has(entry.seq)) continue;
      provisionalDeliveries.set(entry.seq, copyJournalEntry(entry));
      provisionalSeqs.add(entry.seq);
      if (entry.event.type === 'life.announced') publicAlive.set(entry.event.seat, entry.event.alive);
      appendCommitted(entry);
      rememberReceipt(entry);
    }
    publishObservations();
    if (entries.length > scannedCount) scannedCount = entries.length;
  }

  function streamOf(viewer: GameViewer): readonly number[] {
    if (!baseline) return [];
    if (baseline.journal.revealed) return revealedStream;
    const journalViewer = resolveJournalViewer(viewer, baseline.setup);
    if (journalViewer.kind === 'storyteller') return fullStream;
    if (journalViewer.kind === 'spectator') return journalViewer.fullTruth ? fullStream : publicStream;
    return seatStreams.get(journalViewer.seat) ?? [];
  }

  /** 送达流里的 seq → 条目；未提交的选择与信息从已送达副本里取。 */
  function entryAt(seq: number): JournalEntry | undefined {
    if (!baseline) return undefined;
    const committed = baseline.journal.entries[seq - 1];
    if (committed && committed.seq === seq) return committed;
    return provisionalDeliveries.get(seq);
  }

  function rememberReceipt(entry: JournalEntry) {
    cardState.delivered(entry, entry.audience.kind === 'seat'
      ? `j${seatStream(entry.audience.seat).indexOf(entry.seq) + 1}` : undefined);
    const status = actionState.delivered(entry);
    if (status) publishRoleAction(status);
    if (entry.event.type === 'information.received' && entry.event.channel === 'setup' && entry.event.actualMessage.type === 'identity') {
      const { role, alignment } = entry.event.actualMessage;
      rememberIdentity(entry.event.recipientSeat, { role, alignment }, entry);
    }
    if (entry.event.type === 'information.received' && entry.event.actualMessage.type === 'alignment') {
      const previous = knowledge.get(entry.event.recipientSeat);
      if (previous) rememberIdentity(entry.event.recipientSeat, { ...previous, alignment: entry.event.actualMessage.alignment }, entry);
    }
  }

  function publishRoleAction({ actorSeat, ...status }: AcceptedRoleActionStatus): void {
    let records = roleActionPublications.get(actorSeat);
    if (!records) { records = []; roleActionPublications.set(actorSeat, records); }
    records.push({ kind: 'role-action', publishOrder: ++publishOrder, ...status });
  }

  function scopeOf(viewer: GameViewer): string {
    if (baseline?.journal.revealed) return 'revealed';
    const resolved = resolveJournalViewer(viewer, baseline?.setup ?? { spectatorVisibility: 'public' });
    if (resolved.kind === 'storyteller' || resolved.kind === 'spectator' && resolved.fullTruth) return 'truth';
    return resolved.kind === 'player' ? `seat${resolved.seat}` : 'public';
  }
  function epochOf(viewer: GameViewer): string { return `${deps.gameId}:${scopeOf(viewer)}`; }
  const projections = new WeakMap<readonly number[], { entries: JournalEntry[]; actions: Map<string, string> }>();
  function ordinaryEntries(stream: readonly number[]): readonly JournalEntry[] {
    let cache = projections.get(stream);
    if (!cache) { cache = { entries: [], actions: new Map() }; projections.set(stream, cache); }
    for (let index = cache.entries.length; index < stream.length; index++) {
      const raw = entryAt(stream[index]!);
      if (!raw) throw new Error(`journal stream references missing seq ${stream[index]}`);
      if (raw.actionId && !cache.actions.has(raw.actionId)) cache.actions.set(raw.actionId, `a${cache.actions.size + 1}`);
      cache.entries.push(projectJournalEntry(raw, { seq: index + 1, ...(raw.actionId ? { actionId: cache.actions.get(raw.actionId)! } : {}) }));
    }
    return cache.entries;
  }

  const changed = () => {
    if (noticeQueued || disposed) return;
    noticeQueued = true;
    // Gateway settlement resolves several async host continuations before the
    // accepted choice / information is appended. Publish after that microtask
    // chain drains, including when the hook then waits without another decision.
    setTimeout(() => {
      noticeQueued = false;
      const pendingIds = new Set(source.pending().map(decision => decision.id));
      for (const id of choiceDeadlines.keys()) if (!pendingIds.has(id)) { choiceDeadlines.delete(id); delegatedChoices.delete(id); }
      if (!disposed) { control.pump(); captureDeliveries(); deps.onChange?.(); }
    }, 0);
  };
  const checkpoint = () => {
    const committed = commitBaseline(engine.state);
    lifecycle = committed.status === 'ended' ? 'ended' : operation === 'start' ? 'ready' : 'running';
    if (lifecycle === 'ended') delivery.close();
  };

  function publicationId(...source: readonly unknown[]): string {
    return JSON.stringify([deps.gameId, ...source]);
  }
  function publicResultId(name: string, previousSeq: number): string {
    return publicationId('public', name, previousSeq, engine.state.journal.entries.at(-1)?.seq ?? 0);
  }

  const source = deps.gateway ?? createDecisionGateway();
  const declarationPresentation = createDeclarationPresentation(now, changed);
  let declarationDay: number | undefined;
  let declarationStage: SessionDayStage | undefined;
  const answeredDecisions = new Map<DecisionId, { decision: PendingDecision; answer: string }>();
  function canonicalAnswer(value: unknown): string {
    const normalize = (item: unknown): unknown => Array.isArray(item) ? item.map(normalize)
      : item !== null && typeof item === 'object'
        ? Object.fromEntries(Object.entries(item).sort(([left], [right]) => left.localeCompare(right)).map(([key, child]) => [key, normalize(child)])) : item;
    return JSON.stringify(normalize(value)) ?? 'undefined';
  }
  const grimoire = createGrimoireAccess({ registry: deps.registry, state: () => engine.state, now, duration: () => times.night * 1000, changed,
    pending: id => source.pending().some(decision => decision.id === id),
    waitForPublication: (id: DecisionId) => {
      const released = delivery.wait(publicationId('grimoire', id));
      // Preserve synchronous authorization for the disabled range while still
      // registering it through the shared publication operation.
      return (deps.deliveryDelay?.maxSeconds ?? 0) > 0 ? released : undefined;
    },
    perceivedRole: seat => knowledge.get(seat)?.role,
    log: (seat, state, display) => {
      const entry = recordGameEvent(engine.state, { audience: { kind: 'seat', seat }, event: { type: 'grimoire.display', recipientSeat: seat, state } });
      if (display) grimoireDisplays.set(entry.seq, structuredClone(display));
    },
  });
  grimoire.syncMembers(deps.members ?? []);
  const observeOpened = () => {
    for (const decision of source.pending()) {
      if (decision.group) {
        const metadata = decision.group;
        let group = choiceGroups.get(metadata.id);
        if (!group) { const startedAt = now(); group = { metadata, startedAt,
          ...(!deps.liveStorytelling && metadata.timeoutMs !== undefined ? { deadlineAt: startedAt + metadata.timeoutMs } : {}), drafts: new Map(), decisions: new Set() }; choiceGroups.set(metadata.id, group); }
        group.decisions.add(decision.id);
      }
      if (!decision.group && !(decision.question as { playerOnly?: boolean }).playerOnly && !deps.manualProgression && !deps.automatedHost && decision.kind === 'choose' && decision.ownerSeat !== undefined && engine.state.phase === 'night' && !choiceDeadlines.has(decision.id)) {
        choiceDeadlines.set(decision.id, now() + times.night * 1000);
      }
      if (decision.kind === 'vote' && decision.ownerSeat !== undefined && nomination) {
        if (!voting) {
          const eligible = engine.state.players.filter(player => ballotPolicies.get(player.seat)!.maxVotesPerNomination > 0).sort((a, b) => a.seat - b.seat);
          voting = { visibility: engine.state.dayState.acceptedNomination!.voteVisibility!,
            publicThreshold: Math.ceil([...publicAlive.values()].filter(Boolean).length / 2), threshold: Math.ceil(engine.state.players.filter(isAliveForRules).length / 2), id: `${deps.gameId}:vote${++voteCounter}`, ...nomination,
            order: [...eligible.filter(p => p.seat > nomination!.nominee), ...eligible.filter(p => p.seat <= nomination!.nominee)].map(p => p.seat),
            cursor: 0, deadline: now() + duration() };
          firstRaises.set(voting.id, new Set());
        }
        voteDecisions.set(decision.ownerSeat, decision.id);
      }
    }
    changed();
  };
  // Delegate to the supplied gateway so its persistence callbacks, parse errors,
  // and directly opened pending decisions retain their original semantics.
  const gateway: DecisionGateway = {
    get closed() { return source.closed; },
    isGroupAbandoned: id => choiceGroups.get(id)?.frozen === true || source.isGroupAbandoned?.(id) === true,
    open(request) {
      captureDeliveries();
      const question = request.question as { actorSeat?: number; form?: GrimoireForm };
      const form = question?.form?.type === 'grimoire' ? { ...question.form, players: grimoire.truthfulPlayers() } : undefined;
      const result = source.open(form ? { ...request, question: { ...request.question, form } } : request);
      const decision = source.pending().find(decision => decision.id === request.id);
      if (decision && form && question.actorSeat !== undefined) {
        grimoire.begin(decision.id, question.actorSeat, form, request.parse, answer => source.answer(decision.id, answer), request.grimoireCapability);
      }
      if (decision && operation !== 'start' && engine.state.phase === 'night') actionState.opened(decision, engine.state.dayNumber + 1);
      if (decision) cardState.opened(decision, {
        phase: engine.state.phase, day: engine.state.dayNumber,
        dealing: operation === 'start',
        preparation: operation === 'enterNight' && !firstNightScheduled && engine.state.dayNumber === 0,
      });
      const reference = (decision?.question as { reference?: { winner?: unknown } } | undefined)?.reference;
      if (decision && !(deps.liveStorytelling && reference?.winner !== undefined)) routine.opened(decision);
      observeOpened();
      void result.then(changed, changed);
      return result;
    },
    pending: () => source.pending(),
    answer(id, answer) {
      const accepted = answeredDecisions.get(id);
      if (accepted) {
        if (accepted.answer !== canonicalAnswer(answer)) throw new RoomError('invalid-game', '这项行动已用其他答案处理');
        return;
      }
      if (grimoire.approve(id, answer)) return;
      const decision = source.pending().find(decision => decision.id === id);
      if (decision?.group) {
        const group = choiceGroups.get(decision.group.id)!;
        if (!deps.liveStorytelling && group.deadlineAt !== undefined && now() >= group.deadlineAt) { freezeGroup(group.metadata.id); throw new RoomError('invalid-game', '群体选择时间已到'); }
      }
      source.answer(id, answer);
      if (decision?.group && decision.ownerSeat !== undefined) {
        const draft = source.pending().find(candidate => candidate.id === id)?.draft;
        const value = draft ?? (Array.isArray(answer) ? answer[0] : answer);
        choiceGroups.get(decision.group.id)!.drafts.set(decision.ownerSeat, value as import('@ticktale/core').JsonValue);
        if (decision.group.mutableUntilDeadline) { changed(); return; }
      }
      if (decision) answeredDecisions.set(id, { decision, answer: canonicalAnswer(answer) });
      if (decision && engine.state.phase === 'night') actionState.answered(decision, answer);
      if (decision) cardState.answered(decision, answer);
      changed();
    },
    abandon(id) {
      const decision = source.pending().find(candidate => candidate.id === id);
      if (grimoire.approved(id)) grimoire.end(); else source.abandon(id);
      if (decision?.group) cardState.groupSettled(decision);
      changed();
    },
    close() { pendingInformation.clear(); grimoire.discard(); source.close(); changed(); },
  };
  const pendingInformation = new Map<string, PendingStorytellerInformation>();
  const routine = createRoutineConfirmationControl(gateway, changed, deps.confirmRoutineActions ?? true);
  function deliveredDayPolicy(seat: number): ResolvedDayPolicy {
    return ballotPolicies.get(seat) ?? projectPublicDayPolicy(deps.registry, {
      seat, day: baseline?.dayNumber ?? 0, entries: ordinaryEntries(seatStream(seat)), scriptRoles: scriptRoles.map(role => role.id),
    });
  }
  const speech = createImmediateMadness(() => engine, deps.registry, now,
    () => !disposed && engine.initialized && (lifecycle === 'running' || operation === 'enterNight')
      && (engine.state.phase === 'night' || dayStage !== 'complete'),
    () => !deps.automatedHost && control.view.mode === 'human');
  engine = createGameEngine({
    isSpeechCurrent: speech.current,
    groupImplicitActions: deps.liveStorytelling === true,
    publicDayPolicy: deliveredDayPolicy,
    deferFirstNight: true,
    onPublicAnnouncement(entry) {
      announcedSeqs.add(entry.seq);
      changed();
    },
    beforeInformation: async (seat, message, actionId, informationDelivery) => {
      const batchId = informationDelivery?.batchId ?? publicationId('information', actionId ?? operation,
        engine.state.journal.entries.at(-1)?.seq ?? 0, seat, message);
      const recipients = informationDelivery?.recipientSeats ?? [seat];
      // Receipts are appended only after publication; keep the validated result
      // in the host read model while the recipient is waiting.
      const actualMessage = structuredClone(message);
      function freeze(value: unknown): void {
        if (value !== null && typeof value === 'object') { Object.values(value).forEach(freeze); Object.freeze(value); }
      }
      freeze(actualMessage);
      for (const recipientSeat of recipients) pendingInformation.set(publicationId(batchId, recipientSeat), Object.freeze({
        recipientSeat, day: engine.state.dayNumber, phase: engine.state.phase, delivery: 'pending', actualMessage,
        ...(actionId ? { actionId } : {}) }));
      try {
        await delivery.wait(batchId);
        if (disposed) throw new RoomError('invalid-game', 'session was closed');
      }
      finally { for (const recipientSeat of recipients) pendingInformation.delete(publicationId(batchId, recipientSeat)); }
    },
    onNightProgress: progress => {
      // Deferred assignments publish new identities just before the first slot.
      // Record their revisions before the ledger binds slots to the old identities.
      if (!firstNightScheduled) {
        captureDeliveries();
        firstNightScheduled = true;
      }
      actionState.progress(progress);
      changed();
    },
    registry: deps.registry, gateway, random: deps.random,
    onDealt: identities => {
      for (const [seat, identity] of identities) rememberIdentity(seat, identity);
      commitBaseline(engine.state);
      changed();
    },
  });
  // Approval leaves the engine action pending, but it is no longer a question
  // for automation (even if execution mode is toggled while the player views).
  const control = createStorytellerControl({ ...gateway,
    pending: () => gateway.pending().filter(decision => !grimoire.approved(decision.id) && !routine.owns(decision.id)),
  }, deps.decideStoryteller, changed);
  if (deps.automatedHost) control.setMode('automated');
  let automaticDeadline: { command: AutomaticCommand; at: number } | undefined;

  async function run<T>(actorId: AccountId | undefined, name: string, action: () => Promise<T>): Promise<T> {
    if (busy) throw new RoomError('game-busy', '请先完成当前行动或投票');
    busy = true; operation = name;
    if (actorId) errors.delete(actorId);
    changed();
    let before: string | null = null;
    let journalHead = 0;
    let failed = false;
    try { before = commandStateMarker(engine.state); journalHead = engine.state.journal.entries.at(-1)?.seq ?? 0; } catch { /* Not initialized yet. */ }
    try {
      const result = await action();
      if (engine.state.deathResolutionFailed) throw new RoomError('invalid-game', '死亡结算中断，对局无法继续');
      // A winning shot closes the engine ballot before its public result is due.
      // The original ballot writer and the declaration share one publication.
      if (name === 'startVote' && ballotDeclaration) await ballotDeclaration;
      if (['nominate', 'execute', 'enterDay', 'endDay', 'storytellerKill', 'judgeMadness'].includes(name)) await delivery.wait(publicResultId(name, journalHead));
      // A terminal interruption already published its result and closed the delivery clock.
      if (name === 'enterNight' && engine.state.status === 'ended' && lifecycle !== 'ended') await delivery.wait(publicResultId(name, journalHead));
      if (disposed) throw new RoomError('invalid-game', 'session was closed');
      if (name === 'enterDay') {
        const announcement = engine.state.journal.entries.findLast(entry => entry.seq > journalHead && entry.event.type === 'phase.changed' && entry.event.stage === 'dawn');
        if (announcement) dawn = { day: engine.state.dayNumber, deaths: [...new Set(engine.state.journal.entries.flatMap(entry =>
          entry.seq > announcement.seq && entry.event.type === 'life.announced' && !entry.event.alive ? [entry.event.seat] : []))] };
      }
      // An approved declaration settles privately. Its public baseline is committed by declare after reveal.
      if (name !== 'publicClaim') checkpoint();
      if (name === 'enterNight') for (const status of actionState.complete(engine.state.dayNumber + 1)) publishRoleAction(status);
      if (name === 'enterNight') cardState.complete(`N${engine.state.dayNumber + 1}`, now());
      const interrupted = name === 'startVote' && !!result && typeof result === 'object'
        && 'nomination' in result
        && (result as { nomination?: { interrupted?: boolean } }).nomination?.interrupted === true;
      const ballotCancelled = name === 'startVote' && !!result && typeof result === 'object'
        && 'nomination' in result
        && (result as { nomination?: { cancelled?: boolean } }).nomination?.cancelled === true;
      if (name === 'execute' || name === 'endDay' || interrupted || ((name === 'nominate' || name === 'startVote' || (name === 'judgeMadness' && engine.state.phase === 'day')) && engine.state.dayState.executedToday)) { executionResolved = true; dayStage = 'complete'; phaseDeadline = undefined; }
      if (ballotCancelled) { dayStage = 'complete'; phaseDeadline = undefined; }
      if (name === 'judgeMadness' && engine.state.phase === 'day' && engine.state.dayState.executedToday) nomination = null;
      if (name === 'enterDay') {
        executionResolved = false;
        dayStage = 'chat';
        phaseDeadline = now() + times.chat * 1000;
      }
      if (name === 'nominate') {
        if (engine.state.dayState.executedToday) nomination = null;
        else { dayStage = 'debate'; phaseDeadline = now() + times.debate * 1000; }
      }
      if (name === 'startVote' && !interrupted && !ballotCancelled && !engine.state.dayState.executedToday) { dayStage = 'nominations'; phaseDeadline = now() + times.nomination * 1000; }
      if (name === 'enterNight' || lifecycle === 'ended') phaseDeadline = undefined;
      return result;
    } catch (cause) {
      failed = true;
      if (actorId) errors.set(actorId, name === 'start' ? '开局失败，请检查配置。' : '操作未完成，请检查当前阶段、目标和提名次数后重试。');
      let mutated = false;
      try { mutated = before !== commandStateMarker(engine.state); } catch { /* No mutation before initialization. */ }
      const receipt = engine.initialized ? engine.state.dayState.acceptedNomination : undefined;
      const recoverable = (name === 'nominate' && receipt?.acceptance)
        || (name === 'startVote' && receipt?.completion && !receipt.completion.execution?.failedInsideDeath);
      const fatalDeath = engine.initialized && engine.state.deathResolutionFailed;
      if (!fatalDeath && recoverable) {
        captureDeliveries();
      } else if (fatalDeath || name === 'start' || mutated || (name === 'enterNight' && lifecycle === 'ready')) {
        captureDeliveries();
        deps.archive?.interrupted(deps.gameId);
        lifecycle = 'failed'; control.dispose(); delivery.close();
        try { gateway.close(); } catch { /* Preserve the operation failure. */ }
      }
      throw cause;
    } finally {
      busy = false; operation = undefined;
      if (failed && name === 'nominate' && lifecycle === 'running' && !engine.state.dayState.acceptedNomination) {
        nomination = null; dayStage = 'nominations'; phaseDeadline = now() + times.nomination * 1000;
      }
      if (name === 'startVote') {
        voting = null; hands.clear(); voteDecisions.clear(); ballotPolicies.clear(); firstRaises.clear();
        // A recoverable opening failure must leave the accepted nomination available
        // for retry. Ended or failed sessions must not restart their debate timer.
        if (failed && lifecycle === 'running' && engine.state.status !== 'ended') {
          dayStage = 'debate'; phaseDeadline = now() + times.debate * 1000;
        } else nomination = null;
      }
      changed();
    }
  }

  function requireVote(voteId: string) {
    if (declarationInProgress) throw new RoomError('game-busy', '公开声明处理中，投票已暂停');
    if (disposed || !voting || voting.id !== voteId || lifecycle !== 'running') throw new RoomError('stale-vote', '投票已结束或已切换，请刷新当前状态');
    return voting;
  }
  function projectBallot(current: NonNullable<typeof voting>, truth: boolean, seat: number | null, writePaused: boolean): SessionVotingView {
    const {threshold, publicThreshold, ...ballot} = current;
    const concealed = engine.state.dayState.tallyConcealed === true;
    const order = [...current.order];
    return { ...ballot, order, ...(writePaused ? {writePaused: true} : {}),
      ...(truth ? {threshold} : concealed ? {} : {threshold: publicThreshold}),
      ballots: order.filter(voter => truth || current.visibility === 'public' || voter === seat).map(voter => {
        const hand = hands.get(voter);
        return {seat: voter, raised: hand?.raised ?? false, ...(hand?.votes === undefined ? {} : {votes: hand.votes}),
          ...(voter === seat || (truth && hand !== undefined) ? {useDeadVote: hand?.useDeadVote ?? false} : {}),
          ...(hand?.counted === undefined || (concealed && !truth && voter !== seat) ? {} : {counted: hand.counted})};
      }),
    };
  }
  function knownAbilities(seat: number) {
    return knownDayAbilityProjection({registry: deps.registry, scriptRoles, seat, role: knowledge.get(seat)?.role,
      day: engine.state.dayNumber, publiclyAlive: publicAlive.get(seat) ?? true,
      identityOrigin: knownIdentityOrigins.get(seat),
      voteVisibility: voting?.visibility,
      raisedSeats: voting && voting.visibility !== 'blind' ? [...(firstRaises.get(voting.id) ?? [])] : [],
      entries: ordinaryEntries(seatStream(seat))});
  }
  function knownVotePolicy(seat: number): GameSessionSnapshot['butlerVote'] {
    return voting ? knownAbilities(seat).vote : undefined;
  }
  function settleCurrent(voteId: string) {
    const current = requireVote(voteId);
    const seat = current.order[current.cursor];
    if (seat === undefined) throw new RoomError('stale-vote', '本轮投票已完成');
    const decisionId = voteDecisions.get(seat);
    if (!decisionId) throw new RoomError('stale-vote', '投票尚未准备完成');
    const hand = hands.get(seat);
    // This is the sealed raw hand. Only core calculates its actual weight and debit.
    const counted = hand?.raised === true;
    if (counted) gateway.answer(decisionId, {votes: hand?.votes ?? 1, useDeadVote: !!hand?.useDeadVote});
    else gateway.abandon(decisionId);
    hands.set(seat, { ...hand, raised: counted, useDeadVote: !!hand?.useDeadVote, counted });
    current.cursor += 1;
    current.deadline = now() + duration();
    changed();
  }


  function validate(command: RoomGameCommand, actor: CommandActor): void {
    if (disposed || lifecycle === 'failed') throw new RoomError('invalid-game', 'session cannot continue');
    if (command.type === 'groupChoiceClock') {
      if (actor.kind !== 'storyteller') throw new RoomError('forbidden', '只有说书人可以调整倒数');
      if (!choiceGroups.has(command.groupId) || !gateway.pending().some(decision => decision.group?.id === command.groupId)) throw new RoomError('invalid-game', '群体选择已结束');
      if (deps.liveStorytelling) {
        const group = choiceGroups.get(command.groupId)!;
        if (!group.metadata.timeoutMs || (command.freeze
          ? group.deadlineAt === undefined || now() < group.deadlineAt
          : group.deadlineAt !== undefined || command.deadlineAt === undefined)) {
          throw new RoomError('invalid-game', '当前不能开始或结束现场倒数');
        }
      }
      if (command.deadlineAt !== undefined && (!Number.isSafeInteger(command.deadlineAt) || command.deadlineAt < now())) throw new RoomError('invalid-game', '无效群体选择截止时间');
      return;
    }
    if (command.type === 'reviewDeclaration') {
      if (actor.kind !== 'storyteller') throw new RoomError('forbidden', '只有说书人可以审核声明');
      if (typeof command.allow !== 'boolean' || !pendingDeclarationReview || pendingDeclarationReview.id !== command.id
        || pendingDeclarationReview.actor !== command.actor || pendingDeclarationReview.day !== command.day || !settleDeclarationReview) throw new RoomError('invalid-game', '该声明审核已结束或已过期');
      return;
    }
    if (declarationInProgress) throw new RoomError('game-busy', '请先完成当前声明');
    if (busy) throw new RoomError('game-busy', '请先完成当前行动或投票');
    const receipt = engine.initialized ? engine.state.dayState.acceptedNomination : undefined;
    if ((receipt?.acceptance && command.type !== 'nominate' || receipt?.completion && command.type !== 'startVote') && command.type !== 'forceEnd') {
      throw new RoomError('game-busy', '请先完成当前提名');
    }
    if (['nominations', 'startVote', 'lastCall', 'extend', 'endNominations'].includes(command.type)) {
      if (actor.kind !== 'storyteller') throw new RoomError('forbidden', 'only the storyteller may control the day');
      if (engine.state.phase !== 'day') throw new RoomError('wrong-phase', '此操作只在白天可用');
      if (engine.state.status === 'ended') throw new RoomError('game-ended', 'game has ended');
      const allowed = command.type === 'nominations' ? dayStage === 'chat'
        : command.type === 'startVote' ? dayStage === 'debate'
        : command.type === 'extend' ? dayStage === 'chat' : dayStage === 'nominations';
      if (!allowed) throw new RoomError('invalid-game', '请按当前白天阶段操作');
      if (command.type === 'startVote' && !engine.state.dayState.acceptedNomination) throw new RoomError('invalid-game', '提名尚未受理');
      return;
    }
    const authenticated = toEngineCommand(command, actor);
    assertCommand(engine.state, authenticated, deps.registry);
    if (command.type === 'judgeMadness' && command.speech && !speech.current(command.target, command.evidence, command.speech)) {
      throw new RoomError('invalid-game', '该发言已失效或与记录不符');
    }
    if (command.type === 'publicClaim') validateDeclaration(command, actor);
    if (lifecycle === 'ready' && command.type !== 'enterNight' && command.type !== 'forceEnd') {
      throw new RoomError('wrong-phase', '角色已分发，请先由说书人进入首夜');
    }
    if (authenticated.type === 'nominate') {
      engine.assertCanAttemptNomination({ nominator: authenticated.actor.seat, nominee: authenticated.nominee });
      if ((dayStage !== 'nominations' && !(dayStage === 'accepting' && receipt?.acceptance)) || executionResolved) throw new RoomError('invalid-game', '当前不在提名等待阶段');
    }
    if (command.type === 'privateVisit') {
      const definition = resolveDayPrivateVisit(deps.registry, command.request);
      if (!definition || !(definition.stages ?? ['chat', 'nominations', 'execution', 'complete']).includes(dayStage)) throw new RoomError('wrong-phase', '当前阶段不能使用此能力');
    }
    if (dayStage === 'debate' && command.type !== 'forceEnd' && command.type !== 'judgeMadness'
      && !(command.type === 'publicClaim' && engine.canInterruptDeclaration(normalizedClaim(command.claim), 'debate'))
      && !(command.type === 'privateVisit' && resolveDayPrivateVisit(deps.registry, command.request)?.stages?.includes('debate'))) throw new RoomError('game-busy', '请先完成当前提名');
    if (command.type === 'execute' && (executionResolved || dayStage !== 'execution')) throw new RoomError('invalid-game', '请先结束提名，再结算今天的处决');
  }
  function declarationId(command: Extract<RoomGameCommand, { type: 'publicClaim' }>, actor: CommandActor): string {
    return 'intentId' in command.claim
      ? command.claim.intentId
      : command.intentId ?? `declaration-${engine.state.dayNumber}-${actor.kind === 'player' ? actor.seat : 0}-${declarationLabel(command.claim).replace(/[^A-Za-z0-9_-]/g, '-')}`;
  }
  function normalizedClaim(claim: RoomPublicClaim): PublicClaim {
    if (!('guesses' in claim)) return structuredClone(claim);
    const target = (guess: {target: number | {seat:number}}) => {
      // Admission sees only public life; actual effects query their bound plugin context.
      const seat = typeof guess.target === 'number' ? guess.target : guess.target.seat;
      const player = engine.state.players.find(player => player.seat === seat);
      if (!player) throw new RoomError('invalid-game', '声明目标不存在');
      return { seat, alive: publicAlive.get(seat) ?? true };
    };
    return claim.type === 'teamGuess'
      ? { ...claim, guesses: claim.guesses.map(guess => ({team:guess.team,target:target(guess)})) }
      : { ...claim, guesses: claim.guesses.map(guess => ({role:guess.role,target:target(guess)})) };
  }
  function claimSignature(claim: RoomPublicClaim): string {
    return JSON.stringify('guesses' in claim ? { ...claim, guesses: claim.guesses.map(({target,...guess}) => ({ ...guess, target: typeof target === 'number' ? target : target.seat })) } : claim);
  }
  function declarationLabel(claim: RoomPublicClaim): string {
    return 'tag' in claim ? claim.type + '-' + claim.tag : claim.type;
  }
  function declarationUseKey(seat: number, claim: PublicClaim): string {
    return seat + ':' + declarationQuota(engine.getDayDeclaration(claim), claim).key;
  }
  function validateDeclaration(command: Extract<RoomGameCommand, { type: 'publicClaim' }>, actor: CommandActor): void {
    if (actor.kind !== 'player') throw new RoomError('forbidden', '只有入座玩家可以提交声明');
    const claim = normalizedClaim(command.claim);
    const definition = engine.getDayDeclaration(claim);
    const quota = declarationQuota(definition, claim, engine.state);
    if (definition.quota?.scope === 'execution' && quota.execution === undefined) throw new RoomError('wrong-phase', '请在处决后、入夜前声明');
    const previous = declarationUses.get(declarationUseKey(actor.seat, claim));
    const used = previous?.day === engine.state.dayNumber && previous.execution === quota.execution ? previous.units : 0;
    const knownRemaining = knownAbilities(actor.seat).declarationRemaining?.[definition.id];
    if (used + quota.units > quota.limit || (knownRemaining !== undefined && quota.units > knownRemaining)) {
      if (quota.execution !== undefined) throw new RoomError('invalid-game', '本次处决后的声明次数已用完');
      throw new RoomError('invalid-game', quota.limit === 1 ? '每个白天只能提交一次声明' : '本次声明超出当前可用额度');
    }
    const interruptible = (dayStage === 'debate' || dayStage === 'vote') && engine.canInterruptDeclaration(claim, dayStage);
    if (!declarationStages(definition).includes(dayStage) && !interruptible) throw new RoomError('wrong-phase', '当前阶段不能提交声明');
    const id = declarationId(command, actor);
    if (!/^[A-Za-z0-9_-]{1,100}$/.test(id)) throw new RoomError('invalid-game', '声明标识无效');
    if (publicAlive.get(actor.seat) === false && !definition.allowDead) throw new RoomError('invalid-game', '死亡玩家不能发表普通声明');
    definition.validate?.(claim, (seat, condition) => engine.state.players.some(player => player.seat === seat)
      && (condition !== 'living' || publicAlive.get(seat) !== false), scriptRoles.map(role => role.id));
  }
  function declarationReplay(command: RoomGameCommand, actor: CommandActor): Promise<RoomCommandResult> | undefined {
    if (command.type === 'privateVisit' || command.type === 'judgeMadness') {
      const key = `${actor.kind === 'player' ? actor.seat : 'storyteller'}:${command.type}:${command.intentId}`;
      const old = abilityIntents.get(key);
      if (old && old.signature !== JSON.stringify(command)) throw new RoomError('invalid-game', '该操作标识已用于其他内容');
      return old?.promise;
    }
    if (command.type !== 'publicClaim' || actor.kind !== 'player') return;
    const old = declarationIntents.get(actor.seat + ':' + declarationId(command, actor));
    if (old && old.signature !== claimSignature(command.claim)) throw new RoomError('invalid-game', '声明标识已用于其他内容');
    return old?.promise;
  }
  function declare(command: Extract<RoomGameCommand, { type: 'publicClaim' }>, actor: CommandActor, action: () => Promise<RoomCommandResult>): Promise<RoomCommandResult> {
    if (actor.kind !== 'player') throw new RoomError('invalid-game', 'invalid declaration');
    const claim = normalizedClaim(command.claim);
    const definition = engine.getDayDeclaration(claim);
    const quota = declarationQuota(definition, claim, engine.state);
    const intentId = declarationId(command, actor);
    const review: DeclarationReview = { id: intentId, actor: actor.seat, day: engine.state.dayNumber, claim };
    const pauseAt = now();
    const phaseRemaining = phaseDeadline === undefined ? undefined : Math.max(0, phaseDeadline - pauseAt);
    const voteRemaining = voting ? Math.max(0, voting.deadline - pauseAt) : undefined;
    const useKey = declarationUseKey(actor.seat, claim);
    const previous = declarationUses.get(useKey);
    declarationUses.set(useKey, {day: engine.state.dayNumber, execution: quota.execution,
      units: (previous?.day === engine.state.dayNumber && previous.execution === quota.execution ? previous.units : 0) + quota.units});
    declarationInProgress = true;
    pendingDeclarationReview = review;
    activeDeclarationReview = review;
    declarationRegistrationPlan = undefined;
    declarationReviewEffect = undefined;
    declarationReviewStage = 'review';
    phaseDeadline = undefined; changed();
    let preparationFailed: (error: unknown) => void;
    const verdict = new Promise<boolean>((resolve, reject) => { settleDeclarationReview = resolve; preparationFailed = reject; });
    const request = {player: actor.seat, claim, intentId};
    const automate = () => {
      if (!deps.automatedHost || disposed || !settleDeclarationReview) return;
      // Automatic admission does not choose a required registration ruling. The
      // existing storyteller gateway handles that private C decision at execution.
      engine.cancelDeclarationReview(request);
      engine.approveDeclaration(request);
      settleDeclarationReview(true);
    };
    try {
      const preparation = engine.prepareDeclarationReview(request);
      const effect = engine.getDayDeclarationStatus(actor.seat, claim)?.prepareReviewEffect?.();
      if (preparation || effect instanceof Promise) {
        declarationReviewStage = 'preparing';
        void Promise.all([preparation, effect]).then(([plan, note]) => {
          if (disposed || activeDeclarationReview !== review) return;
          declarationRegistrationPlan = plan;
          declarationReviewEffect = note;
          declarationReviewStage = 'review'; changed(); automate();
        }).catch(error => preparationFailed(error));
      } else {
        declarationReviewEffect = effect;
        automate();
      }
    } catch (error) { preparationFailed!(error); }
    const promise: Promise<RoomCommandResult> = verdict.then(async allowed => {
      if (disposed) throw new RoomError('invalid-game', 'session was closed');
      pendingDeclarationReview = undefined;
      const result = { id: review.id, actor: review.actor, day: review.day, allowed };
      if (!allowed) {
        engine.cancelDeclarationReview(request);
        await delivery.wait(publicationId('declaration-review', review.day, review.actor, review.id, 'declined'));
        if (disposed) throw new RoomError('invalid-game', 'session was closed');
        declarationReviewResults.set(actor.seat, result); lastDeclarationReviewResult = result;
        return { type: 'publicClaim', accepted: true, allowed: false } as const;
      }
      declarationReviewStage = 'settling';
      // Keep the author waiting through private downstream rulings without exposing
      // the host's plan, true eligibility or effects before public publication.
      declarationReviewResults.set(actor.seat, result);
      changed();
      const outcome = await action();
      activeDeclarationReview = undefined;
      const presentation = definition.presentation?.(claim);
      const resolution = engine.state.journal.entries.findLast(entry => entry.event.type === 'declaration.resolved'
        && entry.event.actor === actor.seat && entry.event.intentId === intentId);
      const resultText = definition.resultText?.(claim, resolution?.event.type === 'declaration.resolved' && resolution.event.died) ?? '';
      if (presentation) pendingDeclaration = { actor: actor.seat, ...presentation, intentId };
      if (declarationDay !== engine.state.dayNumber || declarationStage !== dayStage) declarationResult = undefined;
      declarationDay = engine.state.dayNumber;
      declarationStage = dayStage;
      await declarationPresentation.reveal(intentId, actor.seat, claim, resultText);
      if (disposed) throw new RoomError('invalid-game', 'session was closed');
      declarationReviewResults.set(actor.seat, result); lastDeclarationReviewResult = result;
      return outcome;
    }).then(result => {
      checkpoint();
      const intent = declarationIntents.get(actor.seat + ':' + intentId);
      if (intent) intent.completed = true;
      if (pendingDeclaration && definition.resultText) {
        const entry = engine.state.journal.entries.findLast(entry => entry.event.type === 'declaration.resolved'
          && entry.event.actor === actor.seat && entry.event.intentId === intentId);
        declarationResult = {...pendingDeclaration, text: definition.resultText(claim,
          entry?.event.type === 'declaration.resolved' && entry.event.died)};
      }
      return result;
    }).finally(() => {
      pendingDeclaration = undefined;
      pendingDeclarationReview = undefined; settleDeclarationReview = undefined;
      activeDeclarationReview = undefined; declarationRegistrationPlan = undefined;
      declarationInProgress = false;
      if (lifecycle === 'running' && !disposed) {
        if (phaseRemaining !== undefined) phaseDeadline = now() + phaseRemaining;
        if (voting && voteRemaining !== undefined) voting.deadline = now() + voteRemaining;
      }
      changed();
    });
    declarationIntents.set(actor.seat + ':' + intentId, { signature: claimSignature(claim), actor: actor.seat, intentId, completed: false, promise });
    return promise;
  }
  function supportsDeclarationInterrupt(claim: RoomPublicClaim): boolean {
    return !!voting && voting.cursor < voting.order.length && operation === 'startVote'
      && engine.canInterruptDay && !declarationInProgress
      && engine.canInterruptDeclaration(normalizedClaim(claim), 'vote');
  }
  function supportsMadnessInterrupt(): boolean {
    if (operation === 'enterNight' && engine.canInterruptNight) return !declarationInProgress;
    return !!voting && voting.cursor < voting.order.length && operation === 'startVote'
      && lifecycle === 'running' && engine.canInterruptDay && !declarationInProgress;
  }
  function interruptMadness(command: Extract<RoomGameCommand, { type: 'judgeMadness' }>, actor: CommandActor): Promise<RoomCommandResult> {
    const authenticated = toEngineCommand(command, actor);
    assertCommand(engine.state, authenticated, deps.registry);
    const replay = declarationReplay(command, actor); if (replay) return replay;
    if (disposed || !supportsMadnessInterrupt()) throw new RoomError('game-busy', '请先完成当前行动');
    if (authenticated.type !== 'judgeMadness') throw new RoomError('invalid-game', 'invalid madness judgment');
    const night = engine.state.phase === 'night';
    if (night && !command.speech) throw new RoomError('game-busy', '夜间仅能插入即时言论裁定');
    speech.begin(command);
    const voteRemaining = voting ? Math.max(0, voting.deadline - now()) : 0;
    declarationInProgress = true;
    changed();
    const journalHead = engine.state.journal.entries.at(-1)?.seq ?? 0;
    const publish = async () => {
      await delivery.wait(publicResultId('judgeMadness', journalHead));
      if (disposed) throw new RoomError('invalid-game', 'session was closed');
      checkpoint();
      if (!night && engine.state.dayState.executedToday) {
        executionResolved = true; dayStage = 'complete'; phaseDeadline = undefined; nomination = null;
      }
    };
    const promise = engine.interruptMadness(authenticated, night ? publish : undefined).then(async result => {
      if (!night) await publish();
      return result;
    }).finally(() => {
      speech.finish(command);
      declarationInProgress = false;
      if (lifecycle === 'running' && !disposed && voting) voting.deadline = now() + voteRemaining;
      changed();
    });
    abilityIntents.set(`storyteller:judgeMadness:${command.intentId}`, { signature: JSON.stringify(command), promise });
    if (night) return promise;
    ballotDeclaration = promise;
    const clear = () => { if (ballotDeclaration === promise) ballotDeclaration = undefined; };
    void promise.then(clear, clear);
    return promise;
  }
  function interruptDeclaration(command: RoomGameCommand, actor: CommandActor): Promise<RoomCommandResult> {
    const replay = declarationReplay(command, actor); if (replay) return replay;
    if (disposed || !voting || voting.cursor >= voting.order.length || lifecycle !== 'running' || operation !== 'startVote' || !engine.canInterruptDay || declarationInProgress || command.type !== 'publicClaim' || !supportsDeclarationInterrupt(command.claim)) throw new RoomError('game-busy', '请先完成当前行动');
    const authenticated = toEngineCommand({...command, intentId: declarationId(command, actor)}, actor);
    assertCommand(engine.state, authenticated, deps.registry);
    validateDeclaration(command, actor);
    if (authenticated.type !== 'publicClaim') throw new RoomError('invalid-game', 'invalid declaration');
    const declaration = declare(command, actor, async () => {
      const result = await engine.interruptPublicClaim(authenticated);
      return result;
    });
    ballotDeclaration = declaration;
    const clear = () => { if (ballotDeclaration === declaration) ballotDeclaration = undefined; };
    void declaration.then(clear, clear);
    return declaration;
  }
  function dayPreview(): string[] {
    return [...engine.getDayPreview()];
  }
  function projectedState(): GameState | null {
    captureDeliveries();
    if (!baseline) return null;
    const concealed = baseline.dayNumber === engine.state.dayNumber && engine.state.dayState.tallyConcealed;
    if (!provisionalDeliveries.size && (!concealed || baseline.dayState.tallyConcealed)) return baseline;
    return { ...baseline, dayState: concealed ? {...baseline.dayState, tallyConcealed: true} : baseline.dayState,
      journal: {...baseline.journal, entries: [...baseline.journal.entries, ...provisionalDeliveries.values()]} };
  }
  return {
    getStorytellerContext() {
      captureDeliveries();
      const state = engine.state;
      const actualLife = new Map(state.players.map(player => [player.seat, player.alive]));
      // A participating host is also bound by the current sealed choice window.
      const blindGroups = new Set(gateway.pending().filter(decision => decision.group?.visibility === 'sealed' && decision.ownerSeat === 0).map(decision => decision.group!.id));
      return {
        gameId: state.gameId, phase: state.phase, day: state.dayNumber, scriptRoles,
        script: { ...deps.script },
        knownIdentities: [...knowledge].map(([seat, identity]) => ({ seat, ...identity })),
        publicStatements: publicStatements.map(statement => ({ ...statement })),
        players: grimoire.truthfulPlayers().map(row => ({ ...row, alive: actualLife.get(row.seat)!, publicAlive: publicAlive.get(row.seat) ?? true })),
        deadVotesRemaining: state.players.reduce((sum, player) => player.votes === UNLIMITED_VOTES ? sum : sum + player.votes, 0),
        journal: state.journal.entries.filter(entry => entry.event.type !== 'group-choice.resolved' || !blindGroups.has(entry.event.groupId)), releasedJournalSeqs: [...fullStream],
        pendingInformation: Object.freeze([...pendingInformation.values()]),
        ...(nomination ? { pendingNomination: { ...nomination } } : {}),
        pendingExecution: state.dayState.pendingExecution,
      };
    },
    syncMembers(next) { members = next.map(member => ({ ...member })); grimoire.syncMembers(next); },
    grimoireOperation: grimoire.operation,
    roomId: deps.roomId, gameId: deps.gameId,
    get times() { return { ...times }; },
    setTime(key, value) {
      assertTime(key, value);
      if (declarationInProgress) throw new RoomError('game-busy', '请先完成当前声明');
      if (disposed || lifecycle === 'ended' || lifecycle === 'failed' || lifecycle === 'starting') throw new RoomError('wrong-phase', '当前不能修改时间配置');
      const day = engine.state.phase === 'day';
      if (!(lifecycle === 'ready' && !busy) && key !== 'night' && !(day && (
        key === 'chat' && dayStage === 'chat' || key === 'vote' && dayStage !== 'vote' ||
        (key === 'nomination' || key === 'debate') && dayStage === 'chat'
      ))) throw new RoomError('wrong-phase', '当前阶段不能调整此项时间');
      times[key] = value;
      if (lifecycle === 'running' && day && key === 'chat' && dayStage === 'chat') phaseDeadline = now() + value * 1000;
      changed();
    },
    get initialized() { return engine.initialized; },
    get state() { return engine.state; },
    get publicVoiceDay() {
      return lifecycle === 'running' && operation !== 'enterNight' && engine.state.phase === 'day'
        ? engine.state.dayNumber : undefined;
    },
    get pending() { return gateway.pending(); },
    get closed() {
      const publishing = (busy || declarationInProgress) && lifecycle !== 'ended' && lifecycle !== 'failed';
      return disposed || (gateway.closed && !publishing);
    },
    get lifecycle() { return lifecycle; },
    get busy() { return busy || declarationInProgress; },
    get canInterruptDeclaration() { return !!voting && voting.cursor < voting.order.length && operation === 'startVote' && engine.canInterruptDay && !declarationInProgress; },
    supportsDeclarationInterrupt,
    supportsMadnessInterrupt,
    automaticMadness() {
      if (deps.automatedHost && control.view.mode === 'automated' && control.view.status !== 'failed'
          && (!busy || supportsMadnessInterrupt()) && !declarationInProgress) return speech.automatic();
    },
    interruptMadness,
    declarationReplay,
    interruptDeclaration,
    async start(request, actorId) {
      if (hasStarted || disposed) throw new Error('game has already started');
      hasStarted = true;
      scriptRoles = request.script.roles.map(id => {
        const metadata = deps.roleMetadata?.(id);
        return { id, ...metadata, team: metadata?.team ?? deps.registry.get(id)?.team };
      });
      fixedEvilChatAllowed = request.seats.filter(seat => deps.registry.get(seat.role)?.team !== 'traveler').length >= 7
        && !request.script.roles.some(id => deps.registry.get(id)?.recognition?.concealsTeam === true);
      return run(actorId, 'start', () => engine.start(request));
    },
    validate,
    async dispatch(command, actor, actorId) {
      const replay = declarationReplay(command, actor); if (replay) return replay;
      if (command.type === 'judgeMadness' && command.speech && supportsMadnessInterrupt()) return interruptMadness(command, actor);
      validate(command, actor);
      if (command.type === 'groupChoiceClock') {
        const group = choiceGroups.get(command.groupId)!;
        if (command.freeze) freezeGroup(command.groupId);
        else if (deps.liveStorytelling) {
          group.startedAt = now();
          group.deadlineAt = group.startedAt + group.metadata.timeoutMs!;
        }
        else if (command.deadlineAt === undefined) delete group.deadlineAt;
        else group.deadlineAt = command.deadlineAt;
        changed(); return { type: 'groupChoiceClock', accepted: true };
      }
      if (command.type === 'reviewDeclaration') {
        if (command.allow && declarationReviewStage === 'preparing') throw new RoomError('invalid-game', '声明登记候选仍在准备');
        if (!command.allow && command.registration !== undefined) throw new RoomError('invalid-game', '驳回声明不能提交登记答案');
        if (command.statementTruth !== undefined && (!command.allow || !engine.getDayDeclarationStatus(command.actor, pendingDeclarationReview!.claim)?.eligible)) {
          throw new RoomError('invalid-game', '本次声明无需裁定真假');
        }
        if (command.allow) engine.approveDeclaration({player: pendingDeclarationReview!.actor,
          claim: pendingDeclarationReview!.claim, intentId:pendingDeclarationReview!.id}, command.registration, command.statementTruth);
        const resolve = settleDeclarationReview!;
        settleDeclarationReview = undefined;
        resolve(command.allow);
        return { type: 'reviewDeclaration', accepted: true };
      }
      if (command.type === 'publicClaim') {
        const authenticated = toEngineCommand({ ...command, intentId: declarationId(command, actor), claim: normalizedClaim(command.claim) }, actor);
        return declare(command, actor, () => run(actorId, 'publicClaim', () => engine.dispatch(authenticated)));
      }
      if (command.type === 'privateVisit' || command.type === 'judgeMadness') {
        const authenticated = toEngineCommand(command, actor);
        if (command.type === 'judgeMadness') speech.begin(command);
        const promise = run(actorId, command.type, () => engine.dispatch(authenticated)).finally(() => {
          if (command.type === 'judgeMadness') speech.finish(command);
        });
        abilityIntents.set(`${actor.kind === 'player' ? actor.seat : 'storyteller'}:${command.type}:${command.intentId}`, { signature: JSON.stringify(command), promise });
        return promise;
      }
      if (command.type === 'nominate') {
        nomination = { nominator: (actor as { seat: number }).seat, nominee: command.nominee };
        dayStage = 'accepting'; phaseDeadline = undefined; changed();
        return run(actorId, 'nominate', () => engine.dispatch({ type: 'nominate', actor: { kind: 'player', seat: nomination!.nominator }, nominee: command.nominee, acceptOnly: true }));
      }
      if (command.type === 'nominations' || command.type === 'lastCall' || command.type === 'extend' || command.type === 'endNominations') {
        if (command.type === 'nominations') { dayStage = 'nominations'; phaseDeadline = now() + times.nomination * 1000; }
        if (command.type === 'lastCall') phaseDeadline = now() + 3000;
        if (command.type === 'extend') phaseDeadline = (phaseDeadline ?? now()) + 60_000;
        if (command.type === 'endNominations') { dayStage = 'execution'; phaseDeadline = undefined; }
        changed(); return { type: command.type, accepted: true };
      }
      if (command.type === 'startVote') {
        const token = engine.state.dayState.acceptedNomination!.token;
        engine.prepareVoteVisibility(token);
        // Freeze one complete set before any vote decision opens; both gateway and room read this map.
        ballotPolicies = new Map(engine.state.players.map(player => [player.seat, deliveredDayPolicy(player.seat)]));
        dayStage = 'vote'; phaseDeadline = undefined;
        return run(actorId, 'startVote', () => engine.dispatch({ type: 'startVote', actor: { kind: 'storyteller' }, token }));
      }
      const authenticated = toEngineCommand(command, actor);
      return run(actorId, command.type, async () => {
        if (authenticated.type === 'enterNight' && lifecycle !== 'ready' && !engine.state.dayState.dayEnded) {
          const ended = await engine.dispatch({ type: 'endDay', actor: { kind: 'storyteller' } });
          if (ended.ended) return ended;
        }
        return engine.dispatch(authenticated);
      });
    },
    answer(id, answer, storyteller = false) {
      const accepted = answeredDecisions.get(id);
      const decision = gateway.pending().find(candidate => candidate.id === id) ?? accepted?.decision;
      if (accepted) {
        if (accepted.answer !== canonicalAnswer(answer)) throw new RoomError('invalid-game', '这项行动已用其他答案处理');
        return;
      }
      if (decision?.kind === 'vote' && voting) throw new RoomError('forbidden', '投票请通过举手操作，指针经过时统一定票');
      assertChoiceController(decision, storyteller);
      if ((decision?.ownerSeat === undefined || decision.group && decision.ownerSeat === 0) && control.view.mode !== 'human') throw new RoomError('forbidden', '说书人决策正在自动执行');
      gateway.answer(id, answer);
    },
    decisionForAnswer(id) { return gateway.pending().find(candidate => candidate.id === id) ?? answeredDecisions.get(id)?.decision; },
    abandon(id, storyteller = false) {
      const decision = gateway.pending().find(candidate => candidate.id === id);
      assertChoiceController(decision, storyteller);
      if (voting && [...voteDecisions.values()].includes(id)) {
        const seat = voting.order[voting.cursor];
        if (!storyteller || seat === undefined || voteDecisions.get(seat) !== id) throw new RoomError('forbidden', '投票请通过指针统一定票');
        // Offline substitution may abstain only at the current pointer. It must
        // perform exactly the same ballot sealing and cursor movement as a tick.
        hands.set(seat, { raised: false, useDeadVote: false });
        settleCurrent(voting.id);
        return;
      }
      gateway.abandon(id);
    },
    recordError(actorId) { errors.set(actorId, '操作未完成，请检查当前对局状态后重试。'); changed(); },
    setVote(seat, voteId, raised, useDeadVote, votes) {
      const current = requireVote(voteId);
      const index = current.order.indexOf(seat);
      if (index < current.cursor || index < 0) throw new RoomError('stale-vote', '指针已经过你的座位或你没有可用票');
      if (!deps.manualProgression && index === current.cursor && now() >= current.deadline) {
        settleCurrent(voteId); throw new RoomError('stale-vote', '本座位计票时间已到');
      }
      const policy = ballotPolicies.get(seat)!;
      const count = votes ?? Number(raised);
      if (!Number.isSafeInteger(count) || count < 0 || count > policy.maxVotesPerNomination || raised !== (count > 0)) {
        throw new RoomError('invalid-game', '举手票数不符合本席投票权限');
      }
      if (raised && publicAlive.get(seat) === false && policy.consumeDeadVote && !useDeadVote) throw new RoomError('invalid-game', '请确认使用死亡票');
      if (raised && knownVotePolicy(seat)?.unlocked === false) throw new RoomError('invalid-game', '请等待宿主在本轮首次有效举手');
      const voter = engine.state.players.find(player => player.seat === seat)!;
      if (raised && (!policy.consumeDeadVote || publicAlive.get(seat) !== false || publicVoteBalance(engine.state, voter) > 0)) {
        firstRaises.get(current.id)!.add(seat);
      }
      hands.set(seat, { raised, useDeadVote, ...(votes === undefined ? {} : {votes}) });
      let records = votePublications.get(seat);
      if (!records) { records = []; votePublications.set(seat, records); }
      records.push({ kind: 'vote', id: `vote:${records.length + 1}`, publishOrder: ++publishOrder, day: engine.state.dayNumber,
        nominator: current.nominator, nominee: current.nominee, raised, useDeadVote, ...(votes === undefined ? {} : {votes}) });
      changed();
    },
    advanceVote: settleCurrent,
    setStorytellerMode(mode) {
      if (disposed) throw new RoomError('invalid-game', 'session is closed');
      if (mode === 'automated' && speech.reviewing?.kind === 'witness') throw new RoomError('game-busy', '请先完成人工记录的言论裁定');
      try { control.setMode(mode); } catch { throw new RoomError('invalid-configuration', '说书人执行模式不可用'); }
    },
    setRoutineConfirmation(value) {
      if (disposed) throw new RoomError('invalid-game', 'session is closed');
      routine.set(value);
    },
    pauseAutomation() { control.fail(); },
    retryStoryteller() {
      if (disposed) throw new RoomError('invalid-game', 'session is closed');
      try { control.retry(); } catch { throw new RoomError('invalid-configuration', '没有失败的 AI 裁决可供重试'); }
    },
    tick() {
      if (disposed || !hasStarted) return;
      delivery.tick();
      declarationPresentation.tick();
      captureDeliveries();
      grimoire.validate();
      if (speech.expired) {
        const stale = gateway.pending().find(decision => {
          const form = (decision.question as { form?: { type?: string; immediate?: true } }).form;
          return decision.kind === 'storyteller' && form?.type === 'madness' && form.immediate;
        });
        if (stale) gateway.answer(stale.id, { execute: false });
      }
      // At a live table the deadline fixes physical choices. The host still needs time to transcribe them.
      for (const [id, group] of choiceGroups) if (!deps.liveStorytelling && group.deadlineAt !== undefined && now() >= group.deadlineAt
        && gateway.pending().some(decision => decision.group?.id === id)) freezeGroup(id);
      for (const [id, deadline] of choiceDeadlines) if (!deps.automatedHost && now() >= deadline && !delegatedChoices.has(id)) { delegatedChoices.add(id); changed(); }
      control.pump();
      if (deps.manualProgression) return;
      if (deps.automatedHost) {
        const ready = control.view.status !== 'failed' && control.view.mode === 'automated'
          && !busy && !declarationInProgress && gateway.pending().length === 0;
        const next = ready ? nextAutomaticCommand(lifecycle, engine.state.phase, dayStage) : undefined;
        if (!next) automaticDeadline = undefined;
        else {
          if (automaticDeadline?.command !== next) {
            // complete → enterNight 临时留 15 秒给处决后的月之子公开声明；完整修复见 TaskLog 2026-11-17。
            const grace = next === 'execute' || (next === 'enterNight' && dayStage === 'complete') ? 15_000 : 2_000;
            automaticDeadline = { command: next, at: now() + grace };
          }
          if (now() >= automaticDeadline.at) return next;
        }
        if (control.view.status === 'failed') return;
      }
      if (!declarationInProgress && voting && lifecycle === 'running' && voting.cursor < voting.order.length && now() >= voting.deadline) { settleCurrent(voting.id); return; }
      if (busy || declarationInProgress || !hasStarted || lifecycle !== 'running' || engine.state.phase !== 'day' || phaseDeadline === undefined || now() < phaseDeadline) return;
      if (dayStage === 'debate') return 'startVote';
      if (dayStage === 'chat') { dayStage = 'nominations'; phaseDeadline = now() + times.nomination * 1000; }
      else if (dayStage === 'nominations') { dayStage = 'execution'; phaseDeadline = undefined; }
      changed();
    },
    snapshot(viewer, actorId) {
      captureDeliveries();
      const isStoryteller = viewer.kind === 'storyteller';
      const seat = viewer.kind === 'player' ? viewer.seat : null;
      const visibleState = projectedState();
      let view = visibleState
        ? projectGameView(visibleState, viewer, { playerKnowledge: knowledge, withJournal: false, publicAlive })
        : null;
      // Only the storyteller sees live identity and status changes. Life and
      // journal publication still follow the normal phase boundary.
      if (view?.kind === 'storyteller') {
        view = { ...view, players: view.players.map(player => {
          const current = engine.state.players.find(item => item.seat === player.seat);
          if (!current) return player;
          const { drunk, poisoned } = statusOf(current);
          return { ...player, role: current.role, alignment: current.alignment, status: { drunk, poisoned } };
        }) };
      }
      const display = grimoire.view(viewer, actorId);
      const decisions = gateway.pending().filter(decision => !grimoire.approved(decision.id) && decision.kind !== 'vote' && (
        isStoryteller || (seat !== null && decision.ownerSeat === seat)
      )).map(decision => ({
        decision: decision.group && decision.question && typeof decision.question === 'object'
          ? { id: decision.id, kind: decision.kind, ownerSeat: decision.ownerSeat,
            question: { ...decision.question, presentation: cardState.presentationFor(decision.id, !isStoryteller), group: groupView(choiceGroups.get(decision.group.id)!, seat, isStoryteller) } }
          : !isStoryteller && seat !== null && decision.question && typeof decision.question === 'object'
          ? { ...decision, question: { ...decision.question, roleId: knowledge.get(seat)?.role,
            presentation: cardState.presentationFor(decision.id, true) } }
          : decision,
        canAnswer: deps.liveStorytelling && isStoryteller && decision.kind === 'choose' ? true
          : decision.group ? (isStoryteller ? decision.ownerSeat === 0 && control.view.mode === 'human' : seat === decision.ownerSeat)
          : isStoryteller
          ? decision.ownerSeat === undefined ? control.view.mode === 'human' && (!routine.owns(decision.id) || routine.failed) : isChoiceDelegated(decision.id)
          : seat === decision.ownerSeat && !isChoiceDelegated(decision.id),
        ...(choiceDeadlines.has(decision.id) ? { deadline: choiceDeadlines.get(decision.id)!, delegated: isChoiceDelegated(decision.id) } : {}),
        ...(decision.group && choiceGroups.get(decision.group.id)?.deadlineAt !== undefined ? { deadline: choiceGroups.get(decision.group.id)!.deadlineAt } : {}),
      }));
      const own = seat === null || !baseline ? undefined : engine.state.players.find(player => player.seat === seat);
      const dayPolicy = own && visibleState?.phase === 'day' ? deliveredDayPolicy(own.seat) : undefined;
      const nominationCandidates = own && dayPolicy && dayStage === 'nominations' && !busy && !declarationInProgress && !executionResolved
        ? engine.state.players.filter(candidate => {
          try { engine.assertCanAttemptNomination({nominator: own.seat, nominee: candidate.seat}); return true; }
          catch (cause) { if (cause instanceof NominationError) return false; throw cause; }
        }).map(candidate => candidate.seat) : undefined;
      const dayKnowledge = seat === null ? undefined : knownAbilities(seat);
      const policy = voting ? dayKnowledge?.vote : undefined;
      const voteIndex = seat === null ? -1 : (voting?.order.indexOf(seat) ?? -1);
      const writePaused = declarationInProgress && lifecycle === 'running' && voting && voteIndex >= voting.cursor;
      const blindHostGroups = new Set(isStoryteller ? gateway.pending().filter(decision => decision.group?.visibility === 'sealed' && decision.ownerSeat === 0).map(decision => decision.group!.id) : []);
      const actionCards = isStoryteller || seat !== null
        ? cardState.project(isStoryteller ? { kind: 'storyteller' } : { kind: 'player', seat: seat!, revealed: !!baseline?.journal.revealed }).map(card => {
          const pending = decisions.find(({ decision }) => {
            const ref = (decision.question as { presentation?: { actionId: string; stepIndex: number } }).presentation
              ?? cardState.presentationFor(decision.id, !isStoryteller);
            return ref?.actionId === card.actionId && ref.stepIndex === card.stepIndex;
          });
          const { decisionId: _decisionId, ...readOnly } = card;
          const windowId = cardState.sealedWindowFor(card.cardId);
          if (windowId && blindHostGroups.has(windowId) && !(deps.liveStorytelling && pending)) return { ...readOnly, content: { type: 'status' as const, key: 'host.wait.player' as const }, stage: 'waitingPlayer' as const, canSubmit: false };
          if (pending?.canAnswer && ['editing', 'waitingPlayer'].includes(card.stage))
            return { ...card, decisionId: pending.decision.id, canSubmit: true, stage: 'editing' as const };
          return { ...readOnly, canSubmit: false };
        }) : undefined;
      return {
        groupChoices: [...choiceGroups.values()].filter(group => gateway.pending().some(decision => decision.group?.id === group.metadata.id)
          && (isStoryteller || seat !== null && (group.metadata.mode === 'parallel' ? group.metadata.seats.includes(seat)
            : group.drafts.has(seat) || gateway.pending().some(decision => decision.group?.id === group.metadata.id && decision.ownerSeat === seat))
            || group.metadata.visibility === 'public' && group.metadata.mutableUntilDeadline)).map(group => groupView(group, seat, isStoryteller)),
        ...(isStoryteller ? { confirmRoutineActions: routine.confirmRoutineActions } : {}),
        ...(isStoryteller ? { immediateMadness: speech.view() } : {}),
        ...(isStoryteller || seat !== null ? {
          actionCards,
          phaseCompletions: cardState.phaseCompletions(),
        } : {}),
        ...(evilChatMembers && (isStoryteller || evilChatMembers.some(member => member.accountId === actorId))
          ? { evilChat: { members: evilChatMembers.map(member => ({ ...member })) } } : {}),
        ...(deps.manualProgression ? { manualProgression: true as const } : {}),
        ...(display ? { grimoire: display } : {}),
        ...(grimoire.completed(viewer, actorId) ? { grimoireCompleted: true as const } : {}),
        ...(isStoryteller || deps.automatedHost ? { storytellerControl: {
          ...control.view, status: !isStoryteller && control.view.status === 'waiting' ? 'idle' : control.view.status,
        } } : {}),
        ...(pendingDeclarationReview && (isStoryteller || seat === pendingDeclarationReview.actor) ? { pendingDeclarationReview: structuredClone(pendingDeclarationReview) } : {}),
        ...(activeDeclarationReview && isStoryteller ? { declarationReviewDetails: (() => {
          const review = activeDeclarationReview!;
          const actor = engine.state.players.find(player => player.seat === review.actor)!;
          const actual = engine.getDayDeclarationStatus(actor.seat, review.claim);
          return { id:review.id, actor:review.actor, day:review.day, stage:declarationReviewStage,
            ability: engine.getDayDeclaration(review.claim).id,
            actualRole: actor.role, ...statusOf(actor), eligible: actual?.eligible ?? false,
            ...(declarationReviewEffect && declarationReviewStage === 'review' ? { reviewEffect: declarationReviewEffect } : {}),
            ...(declarationRegistrationPlan ? {registrationPlan:structuredClone(declarationRegistrationPlan)} : {}),
            ...(actual ? { remaining: actual.remaining } : {}) };
        })() } : {}),
        ...(engine.state.phase === 'day' && declarationStage === dayStage && declarationDay === engine.state.dayNumber && declarationPresentation.current ? { declarationPresentation: declarationPresentation.current } : {}),
        ...(() => {
          const result = isStoryteller ? lastDeclarationReviewResult : seat === null ? undefined : declarationReviewResults.get(seat);
          return result?.day === engine.state.dayNumber ? { declarationReviewResult: { ...result } } : {};
        })(),
        ...(pendingDeclaration ? { pendingDeclaration } : {}),
        ...(engine.state.phase === 'day' && declarationStage === dayStage && declarationDay === engine.state.dayNumber && declarationResult ? { declarationResult } : {}),
        ...(seat !== null ? { usedDeclarationsToday: [...declarationUses.entries()]
          .filter(([key, use]) => use.day === engine.state.dayNumber && key.startsWith(`${seat}:`)
            && (use.execution === undefined || use.execution === baseline?.journal.entries.findLast(entry =>
              entry.audience.kind === 'public' && entry.event.type === 'execution.resolved')?.seq))
          .map(([key]) => key.slice(String(seat).length + 1)),
          completedDeclarationIntents: [...declarationIntents.values()].filter(intent => intent.actor === seat && intent.completed).map(intent => intent.intentId) } : {}),
        gameId: deps.gameId, lifecycle, busy: busy || declarationInProgress,
        ...(operation && (isStoryteller || operation !== 'judgeMadness' || !speech.reviewing) ? { operation } : {}), view,
        ...(engine.state.setup.interactionRules ? {interactionRules:structuredClone(engine.state.setup.interactionRules)} : {}),
        journalHead: streamOf(viewer).length, journalEpoch: epochOf(viewer), decisions, actions: actionState.project(isStoryteller, seat),
        ...(dayPolicy ? {dayPolicy, nominationCandidates} : {}),
        ...(dayKnowledge ? {dayAbilities: dayKnowledge.abilities,
          ...(dayKnowledge.remaining === undefined ? {} : {knownAbilityRemaining: dayKnowledge.remaining})} : {}),
        executedToday: isStoryteller ? engine.state.dayState.executedToday : baseline?.dayState.executedToday ?? false,
        ...(isStoryteller ? { dayPreview: dayPreview() } : {}),
        ...(engine.state.phase === 'day' && dawn ? { dawn } : {}),
        voting: voting ? projectBallot(voting, view?.kind === 'storyteller', seat, !!writePaused) : null,
        executionResolved, dayStage,
        ...(policy ? { butlerVote: policy } : {}),
        ...(nomination ? { pendingNomination: { ...nomination } } : {}),
        ...(!deps.manualProgression && phaseDeadline ? { phaseDeadline } : {}),
        ...(own ? { deadVoteAvailable: publicAlive.get(own.seat) === false && own.votes > 0 } : {}),
        ...(lifecycle === 'ended' && baseline ? { revealedIdentities: baseline.players.map(player => ({ seat: player.seat, role: player.role, alignment: player.alignment })) } : {}),
        ...(isStoryteller && routine.failed ? { error: '本次行动未完成，请检查当前状态。' }
          : actorId && errors.has(actorId) ? { error: errors.get(actorId)! } : {}),
      };
    },

    journalHead(viewer) {
      captureDeliveries();
      return streamOf(viewer).length;
    },
    get chatPosition() {
      return { publicJournalHead: publicStream.length, day: baseline?.dayNumber ?? 0, phase: baseline?.phase ?? 'night' };
    },
    journalPage(viewer, options) {
      if (!Number.isSafeInteger(options.afterOffset) || options.afterOffset < 0 ||
        !Number.isSafeInteger(options.limit) || options.limit <= 0 || typeof options.epoch !== 'string' ||
        options.epoch.length === 0 || options.epoch.length > 200) {
        throw new RoomError('invalid-request', 'invalid journal page request');
      }
      captureDeliveries();
      const epoch = epochOf(viewer);
      // Stale epochs restart at zero; foreign offsets never index a new stream.
      const offset = options.epoch === epoch ? options.afterOffset : 0;
      const stream = streamOf(viewer);
      const entries: JournalEntry[] = [];
      const head = stream.length;
      // Reserve the longer boolean spelling so a final page also fits.
      let bytes = new TextEncoder().encode(JSON.stringify({ entries: [], head, epoch, hasMore: false })).byteLength;
      const scope = scopeOf(viewer);
      const projected = scope === 'truth' || scope === 'revealed' ? undefined : ordinaryEntries(stream);
      for (let index = offset; index < Math.min(head, offset + options.limit, offset + 500); index++) {
        const raw = entryAt(stream[index]!);
        if (!raw) throw new Error(`journal stream references missing seq ${stream[index]}`);
        const entry = projected ? projected[index]! : copyJournalEntry(raw);
        const size = new TextEncoder().encode(JSON.stringify(entry)).byteLength + (entries.length ? 1 : 0);
        if (bytes + size > MAX_JOURNAL_ENTRY_BYTES * 4) break;
        bytes += size;
        entries.push(entry);
      }
      return { entries, head, epoch, hasMore: offset + entries.length < head };
    },
    seatNames,
    seatHistoryHead(seat, actorId) {
      captureDeliveries();
      return (seatStreams.get(seat)?.length ?? 0) + publicChats.length + (directChats.get(actorId)?.length ?? 0)
        + (votePublications.get(seat)?.length ?? 0) + (roleActionPublications.get(seat)?.length ?? 0);
    },
    seatHistory(seat, actorId) {
      captureDeliveries();
      const stream = seatStreams.get(seat) ?? [];
      const events: SeatHistoryEvent[] = ordinaryEntries(stream).map((entry, index) => {
        const seq = stream[index]!;
        const display = grimoireDisplays.get(seq);
        return { kind: 'journal', entry: copyJournalEntry(entry), publishOrder: journalPublications.get(seq)!,
          ...(display?.owner === actorId ? { grimoire: structuredClone(display.players) } : {}) };
      });
      for (const publication of [...publicChats, ...(directChats.get(actorId) ?? [])]) events.push(structuredClone(publication));
      for (const record of votePublications.get(seat) ?? []) events.push({ ...record });
      for (const record of roleActionPublications.get(seat) ?? []) events.push({ ...record });
      // The room clock sorts publications internally. Only the seat's contiguous delivery order leaves this boundary.
      return events.sort((a, b) => a.publishOrder - b.publishOrder).map((event, index) => ({...event, publishOrder: index + 1}));
    },
    project(viewer, options = {}) {
      const state = projectedState();
      if (!state) throw new RoomError('game-not-started', 'identities have not been dealt');
      return projectGameView(state, viewer, { ...options, playerKnowledge: knowledge, publicAlive });
    },
    rememberIdentity(seat, identity) { rememberIdentity(seat, identity); },
    knownIdentity: seat => knowledge.get(seat),
    get evilChatMembers() { return evilChatMembers?.map(member => ({ ...member })); },
    recordChat(entry, recipients) {
      captureDeliveries();
      const speaker = (participant: ChatParticipant): ChatSpeaker => {
        const nonplayer = { id: participant.accountId, name: participant.displayName };
        if (participant.accountId === deps.storytellerAccountId) return { kind: 'storyteller', ...nonplayer };
        const seat = members.find(member => member.accountId === participant.accountId)?.seat;
        if (seat !== undefined && seat !== null) return seat;
        return { kind: 'spectator', ...nonplayer };
      };
      const day = baseline?.dayNumber ?? 0, phase = baseline?.phase ?? 'night';
      const publication: PublishedChat = { kind: 'chat', id: chatEntryId(deps.gameId, entry), publishOrder: ++publishOrder,
        ...(entry.group ? { channel: entry.group } : {}),
        day, phase, from: speaker(entry.sender), ...(entry.recipient ? { to: speaker(entry.recipient) } : {}), entry: structuredClone(entry) };
      if (entry.recipient || entry.group) {
        for (const accountId of entry.group ? recipients ?? [] : [entry.sender.accountId, entry.recipient!.accountId]) {
          const publications = directChats.get(accountId) ?? [];
          publications.push(publication);
          directChats.set(accountId, publications);
        }
      } else {
        publicChats.push(publication);
        const seat = members.find(member => member.accountId === entry.sender.accountId)?.seat ?? null;
        if (seat !== null && typeof publication.from === 'number' && speech.recordPublic(seat, entry)) changed();
        publicStatements.push({ seq: entry.seq, journalSeq: engine.state.journal.entries.at(-1)?.seq ?? 0,
          day: engine.state.dayNumber, phase: engine.state.phase, seat,
          speaker: seat !== null ? 'player' : entry.sender.accountId === deps.storytellerAccountId ? 'storyteller' : 'spectator',
          body: entry.body });
      }
      return structuredClone(publication);
    },
    close() { captureDeliveries(); disposed = true; declarationPresentation.close(); routine.dispose(); answeredDecisions.clear(); pendingInformation.clear(); publicStatements.length = 0; settleDeclarationReview?.(false); publicChats.length = 0; directChats.clear(); grimoireDisplays.clear(); votePublications.clear(); roleActionPublications.clear(); control.dispose(); delivery.close(); gateway.close(); hands.clear(); voteDecisions.clear(); ballotPolicies.clear(); firstRaises.clear(); },
  };
}
