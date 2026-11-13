import {
  statusOf, appendLogEntry, assertCanNominate, assertCommand, copyLogEntry, createDecisionGateway, createGameEngine, projectGameView,
  resolveLogViewer,
  type AccountId, type CharacterRegistry, type CommandActor,
  type DecisionGateway, type DecisionId, type GameEngine, type GameId, type GameLogEntry,
  type GameLoopResult, type GameProjectionOptions, type GameState, type GameView, type GameViewer,
  type PendingDecision, type PlayerKnownIdentity, type RandomSource, type RoomId, type StartGameRequest,
} from '@ticktale/core';
import type { GrimoireForm } from '@ticktale/core';
import { createGrimoireAccess, type GrimoireView, type GrimoireOperation } from './grimoire-access.js';
import { createRoleInteractionState, type RoleActionSummary } from './role-interaction-state.js';
import { RoomError } from './errors.js';
import { assertTime, DEFAULT_TIMES, type GameTimes, type TimeKey } from './timing.js';
import { toEngineCommand, type RoomCommandResult, type RoomGameCommand } from './game-command.js';
import { createStorytellerControl, type StorytellerControlView, type StorytellerMode } from './storyteller-control.js';

/** Ability information grants identity, never unannounced nested lifecycle truth. */
function projectReceipt(entry: GameLogEntry, privateView: boolean): GameLogEntry {
  if (!privateView || entry.type !== 'learn') return entry;
  function sanitize(value: unknown): unknown {
    if (Array.isArray(value)) return value.map(sanitize);
    if (value && typeof value === 'object') return Object.fromEntries(Object.entries(value)
      .filter(([key]) => key !== 'alive').map(([key, item]) => [key, sanitize(item)]));
    return value;
  }
  return { ...entry, data: sanitize(entry.data) as GameLogEntry['data'] };
}

export type SessionDayStage = 'chat' | 'nominations' | 'accepting' | 'debate' | 'vote' | 'execution' | 'complete';
export type SessionLifecycle = 'starting' | 'ready' | 'running' | 'ended' | 'failed';
export interface SessionVotingView {
  readonly threshold: number;
  readonly id: string;
  readonly nominator: number;
  readonly nominee: number;
  readonly order: readonly number[];
  readonly cursor: number;
  readonly deadline: number;
  readonly ballots: readonly { readonly seat: number; readonly raised: boolean; readonly useDeadVote?: boolean; readonly counted?: boolean }[];
}
export interface PublicDeclaration { readonly actor: number; readonly ability: 'slayer'; readonly target: number; readonly intentId: string }
export interface GameSessionSnapshot {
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
  readonly voting: SessionVotingView | null;
  /** Owner-only known voting policy, independent of whether the night ability took effect. */
  readonly butlerVote?: { readonly master: number | null; readonly unlocked: boolean };
  readonly knownAbilityRemaining?: number;
  readonly executedToday?: boolean;
  readonly dayPreview?: readonly string[];
  readonly executionResolved: boolean;
  readonly dayStage: SessionDayStage;
  readonly pendingNomination?: { readonly nominator: number; readonly nominee: number };
  readonly phaseDeadline?: number;
  readonly deadVoteAvailable?: boolean;
  readonly revealedIdentities?: readonly { readonly seat: number; readonly role: string; readonly alignment: 'good' | 'evil' }[];
  readonly error?: string;
  /** 该查看者已送达的可见日志条数；不是 seq。日志内容走 `session.log` 分页拉取。 */
  readonly logHead: number;
}

export interface GameLogPageOptions {
  /** 送达顺序里的位置下标（从 0 开始），不是 seq。 */
  readonly afterOffset: number;
  readonly limit: number;
}

export interface GameLogView {
  readonly entries: readonly GameLogEntry[];
  /** 当前总送达条数，即该查看者的 `logHead`。 */
  readonly head: number;
  readonly hasMore: boolean;
}

export interface GameSessionDeps {
  readonly members?: readonly { readonly accountId: AccountId; readonly seat: number | null }[];
  readonly times?: GameTimes;
  readonly roomId: RoomId;
  readonly gameId: GameId;
  readonly registry: CharacterRegistry;
  readonly random: RandomSource;
  readonly gateway?: DecisionGateway;
  readonly knowledge?: ReadonlyMap<number, PlayerKnownIdentity>;
  readonly now?: () => number;
  readonly onChange?: () => void;
  readonly decideStoryteller?: (decision: PendingDecision) => Promise<unknown>;
  readonly voteDurationMs?: number;
}
/** Internal session: the manager owns admission, authentication, queue and persistence. */
export interface GameSession {
  syncMembers(members: readonly { readonly accountId: AccountId; readonly seat: number | null }[]): void;
  grimoireOperation(operation: GrimoireOperation, id: string, viewer: GameViewer, actorId?: AccountId): void;
  readonly times: GameTimes;
  setTime(key: TimeKey, value: number): void;
  readonly roomId: RoomId;
  readonly gameId: GameId;
  readonly state: GameState;
  readonly pending: readonly PendingDecision[];
  readonly closed: boolean;
  readonly busy: boolean;
  readonly canInterruptDeclaration: boolean;
  declarationReplay(command: RoomGameCommand, actor: CommandActor): Promise<RoomCommandResult> | undefined;
  interruptDeclaration(command: RoomGameCommand, actor: CommandActor): Promise<RoomCommandResult>;
  readonly lifecycle: SessionLifecycle;
  start(request: StartGameRequest, actorId?: AccountId): Promise<GameLoopResult>;
  validate(command: RoomGameCommand, actor: CommandActor): void;
  dispatch(command: RoomGameCommand, actor: CommandActor, actorId?: AccountId): Promise<RoomCommandResult>;
  answer(id: DecisionId, answer: unknown, storyteller?: boolean): void;
  abandon(id: DecisionId, storyteller?: boolean): void;
  recordError(actorId: AccountId): void;
  setVote(seat: number, voteId: string, raised: boolean, useDeadVote: boolean): void;
  advanceVote(voteId: string): void;
  setStorytellerMode(mode: StorytellerMode): void;
  tick(): 'startVote' | undefined;
  snapshot(viewer: GameViewer, actorId?: AccountId): GameSessionSnapshot;
  /** 该查看者已送达的可见日志条数；O(1)，直接取对应送达流长度。 */
  logHead(viewer: GameViewer): number;
  /** 按送达顺序切一页可见日志。页内 seq 可能倒序，客户端按 seq 归并。 */
  logView(viewer: GameViewer, options: GameLogPageOptions): GameLogView;
  project(viewer: GameViewer, options?: GameProjectionOptions): GameView;
  rememberIdentity(seat: number, identity: PlayerKnownIdentity): void;
  knownIdentity(seat: number): PlayerKnownIdentity | undefined;
  close(): void;
}

export function createGameSession(deps: GameSessionDeps): GameSession {
  const now = deps.now ?? (() => 0);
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
  const declarationIntents = new Map<string, { target: number; promise: Promise<RoomCommandResult> }>();
  let nomination: { nominator: number; nominee: number } | null = null;
  let voteCounter = 0;
  let voting: { threshold: number; id: string; nominator: number; nominee: number; order: number[]; cursor: number; deadline: number } | null = null;
  const hands = new Map<number, { raised: boolean; useDeadVote: boolean; counted?: boolean }>();
  const firstRaises = new Map<string, Set<number>>();
  const voteDecisions = new Map<number, DecisionId>();
  const choiceDeadlines = new Map<DecisionId, number>();
  const delegatedChoices = new Set<DecisionId>();
  const knownDayUses = new Set<number>();
  const knowledge = new Map<number, PlayerKnownIdentity>(deps.knowledge ?? []);
  const actionState = createRoleInteractionState(seat => knowledge.get(seat)?.role);
  function rememberIdentity(seat: number, identity: PlayerKnownIdentity) {
    if (knowledge.get(seat)?.role !== identity.role) { actionState.identityChanged(seat); knownDayUses.delete(seat); }
    knowledge.set(seat, { ...identity });
  }
  const errors = new Map<AccountId, string>();
  const deliveredInformation = new Map<number, GameLogEntry>();
  /**
   * 送达顺序索引：数组里只存 seq，只追加，位置即客户端 offset。
   * fullStream 给说书人/全真相旁观者并包含全部临时 learn；publicStream 只含
   * 已提交的公开条目；seatStreams 是公开 + 本座位私密 + 本座位临时 learn。
   */
  const fullStream: number[] = [];
  const publicStream: number[] = [];
  const seatStreams = new Map<number, number[]>();
  /** 已提前送达、尚未进入提交基线的条目；提交时跳过，避免重复进流。 */
  const provisionalSeqs = new Set<number>();
  /** 桌面可见生死：初始一律存活，只在提交边界由公开公告改写，绝不看临时 learn。 */
  const publicAlive = new Map<number, boolean>();
  let committedCount = 0;
  let scannedCount = 0;

  /** 基线克隆只复制日志数组、共享不可变条目，避免每次行动深拷贝整本日志。 */
  function cloneBaseline(state: GameState): GameState {
    const { log, ...rest } = state;
    return { ...structuredClone(rest), log: { sealed: log.sealed, entries: [...log.entries] } };
  }

  function seatStream(seat: number): number[] {
    const existing = seatStreams.get(seat);
    if (existing) return existing;
    const created = [...publicStream];
    seatStreams.set(seat, created);
    return created;
  }

  function appendCommitted(entry: GameLogEntry) {
    fullStream.push(entry.seq);
    if (entry.visibility.scope === 'public') {
      publicStream.push(entry.seq);
      for (const stream of seatStreams.values()) stream.push(entry.seq);
    } else if (entry.visibility.scope === 'player') {
      seatStream(entry.visibility.seat).push(entry.seq);
    }
  }

  /** 提交边界：新的基线快照 + 增量维护送达索引与公开生死。 */
  function commitBaseline(state: GameState): GameState {
    baseline = cloneBaseline(state);
    for (const player of baseline.players) {
      if (!seatStreams.has(player.seat)) seatStreams.set(player.seat, [...publicStream]);
      if (!publicAlive.has(player.seat)) publicAlive.set(player.seat, true);
    }
    const entries = baseline.log.entries;
    for (let index = committedCount; index < entries.length; index += 1) {
      const entry = entries[index]!;
      if (!provisionalSeqs.delete(entry.seq)) appendCommitted(entry);
      if (entry.visibility.scope === 'public'
        && (entry.type === 'deathAnnounced' || entry.type === 'revivalAnnounced')) {
        const seat = entry.data.seat;
        if (typeof seat === 'number' && Number.isSafeInteger(seat)) {
          publicAlive.set(seat, entry.type === 'revivalAnnounced');
        }
      }
    }
    provisionalSeqs.clear();
    committedCount = entries.length;
    scannedCount = committedCount;
    deliveredInformation.clear();
    return baseline;
  }

  function captureDeliveredInformation() {
    if (!baseline || disposed) return;
    // A learn/tell is an explicit delivery, even when the engine is waiting
    // for a later action in the same night. It enters the streams immediately
    // and is skipped again when the same entry reaches the commit boundary.
    const entries = engine.state.log.entries;
    for (let index = Math.max(committedCount, scannedCount); index < entries.length; index += 1) {
      const entry = entries[index]!;
      if (entry.type !== 'learn' || entry.visibility.scope !== 'player') continue;
      if (deliveredInformation.has(entry.seq)) continue;
      deliveredInformation.set(entry.seq, structuredClone(entry));
      provisionalSeqs.add(entry.seq);
      fullStream.push(entry.seq);
      seatStream(entry.visibility.seat).push(entry.seq);
    }
    if (entries.length > scannedCount) scannedCount = entries.length;
  }

  function streamOf(viewer: GameViewer): readonly number[] {
    if (!baseline) return [];
    if (baseline.log.sealed) return fullStream;
    const logViewer = resolveLogViewer(viewer, baseline.setup);
    if (logViewer.kind === 'storyteller') return fullStream;
    if (logViewer.kind === 'spectator') return logViewer.fullTruth ? fullStream : publicStream;
    return seatStreams.get(logViewer.seat) ?? [];
  }

  /** 送达流里的 seq → 条目；未提交的临时 learn 从已送达副本里取。 */
  function entryAt(seq: number): GameLogEntry | undefined {
    if (!baseline) return undefined;
    const committed = baseline.log.entries[seq - 1];
    if (committed && committed.seq === seq) return committed;
    return deliveredInformation.get(seq);
  }

  const changed = () => {
    if (noticeQueued || disposed) return;
    noticeQueued = true;
    queueMicrotask(() => {
      noticeQueued = false;
      const pendingIds = new Set(source.pending().map(decision => decision.id));
      for (const id of choiceDeadlines.keys()) if (!pendingIds.has(id)) { choiceDeadlines.delete(id); delegatedChoices.delete(id); }
      if (!disposed) { control.pump(); captureDeliveredInformation(); deps.onChange?.(); }
    });
  };
  const checkpoint = () => {
    const committed = commitBaseline(engine.state);
    lifecycle = committed.status === 'ended' ? 'ended' : operation === 'start' ? 'ready' : 'running';
  };

  const source = deps.gateway ?? createDecisionGateway();
  const grimoire = createGrimoireAccess({ state: () => engine.state, now, duration: () => times.night * 1000, changed,
    pending: id => source.pending().some(decision => decision.id === id),
    perceivedRole: seat => knowledge.get(seat)?.role,
    log: (seat, event) => appendLogEntry(engine.state, { source: { actor: 'plugin', seat, roleId: 'spy' },
      visibility: { scope: 'player', seat }, type: 'grimoireDisplay', data: { event } }),
  });
  grimoire.syncMembers(deps.members ?? []);
  const observeOpened = () => {
    for (const decision of source.pending()) {
      if (decision.kind === 'choose' && decision.ownerSeat !== undefined && engine.state.phase === 'night' && !choiceDeadlines.has(decision.id)) {
        choiceDeadlines.set(decision.id, now() + times.night * 1000);
      }
      if (decision.kind === 'vote' && decision.ownerSeat !== undefined && nomination) {
        if (!voting) {
          const eligible = engine.state.players.filter(player => player.alive || player.votes > 0).sort((a, b) => a.seat - b.seat);
          voting = { threshold: Math.ceil(engine.state.players.filter(player => player.alive).length / 2), id: `${deps.gameId}:vote${++voteCounter}`, ...nomination,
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
    open(request) {
      const question = request.question as { actorSeat?: number; form?: GrimoireForm };
      const form = question?.form?.type === 'grimoire' ? { ...question.form, players: grimoire.truthfulPlayers() } : undefined;
      const result = source.open(form ? { ...request, question: { ...request.question, form } } : request);
      const decision = source.pending().find(decision => decision.id === request.id);
      if (decision && form && question.actorSeat !== undefined) {
        grimoire.begin(decision.id, question.actorSeat, form, request.parse, answer => source.answer(decision.id, answer));
      }
      if (decision && engine.state.phase === 'night') actionState.opened(decision, engine.state.dayNumber + 1);
      observeOpened();
      void result.then(changed, changed);
      return result;
    },
    pending: () => source.pending(),
    answer(id, answer) {
      if (grimoire.approve(id, answer)) return;
      const decision = source.pending().find(decision => decision.id === id);
      source.answer(id, answer);
      if (decision && engine.state.phase === 'night') actionState.answered(decision, answer);
      changed();
    },
    abandon(id) { if (grimoire.approved(id)) grimoire.end(); else source.abandon(id); changed(); },
    close() { grimoire.discard(); source.close(); changed(); },
  };
  engine = createGameEngine({
    deferFirstNight: true,
    onIdentityChanged: (seat, identity) => { rememberIdentity(seat, identity); changed(); },
    onNightProgress: progress => { actionState.progress(progress); changed(); },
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
    pending: () => gateway.pending().filter(decision => !grimoire.approved(decision.id)),
  }, deps.decideStoryteller, changed);

  async function run<T>(actorId: AccountId | undefined, name: string, action: () => Promise<T>): Promise<T> {
    if (busy) throw new RoomError('game-busy', '请先完成当前行动或投票');
    busy = true; operation = name;
    if (actorId) errors.delete(actorId);
    changed();
    let before: string | null = null;
    try { before = JSON.stringify(engine.state); } catch { /* Not initialized yet. */ }
    try {
      const result = await action();
      if (disposed) throw new RoomError('invalid-game', 'session was closed');
      if (name === 'enterNight') actionState.complete(engine.state.dayNumber + 1);
      checkpoint();
      const interrupted = name === 'startVote' && !!result && typeof result === 'object'
        && 'nomination' in result
        && (result as { nomination?: { interrupted?: boolean } }).nomination?.interrupted === true;
      if (name === 'execute' || name === 'endDay' || interrupted || (name === 'nominate' && engine.state.dayState.executedToday)) { executionResolved = true; dayStage = 'complete'; phaseDeadline = undefined; }
      if (name === 'enterDay') { executionResolved = false; dayStage = 'chat'; phaseDeadline = now() + times.chat * 1000; }
      if (name === 'nominate') {
        if (engine.state.dayState.executedToday) nomination = null;
        else { dayStage = 'debate'; phaseDeadline = now() + times.debate * 1000; }
      }
      if (name === 'startVote' && !interrupted) { dayStage = 'nominations'; phaseDeadline = now() + times.nomination * 1000; }
      if (name === 'enterNight' || lifecycle === 'ended') phaseDeadline = undefined;
      return result;
    } catch (cause) {
      if (actorId) errors.set(actorId, name === 'start' ? '开局失败，请检查配置。' : '操作未完成，请检查当前阶段、目标和提名次数后重试。');
      let mutated = false;
      try { mutated = before !== JSON.stringify(engine.state); } catch { /* No mutation before initialization. */ }
      if (name === 'start' || mutated || (name === 'enterNight' && lifecycle === 'ready')) {
        lifecycle = 'failed'; control.dispose();
        try { gateway.close(); } catch { /* Preserve the operation failure. */ }
      }
      throw cause;
    } finally {
      busy = false; operation = undefined;
      if (name === 'startVote') { voting = null; nomination = null; hands.clear(); voteDecisions.clear(); firstRaises.clear(); }
      changed();
    }
  }

  function requireVote(voteId: string) {
    if (pendingDeclaration) throw new RoomError('game-busy', '公开声明处理中，投票已暂停');
    if (disposed || !voting || voting.id !== voteId || lifecycle !== 'running') throw new RoomError('stale-vote', '投票已结束或已切换，请刷新当前状态');
    return voting;
  }
  function butlerVote(seat: number): GameSessionSnapshot['butlerVote'] {
    if (!voting || knowledge.get(seat)?.role !== 'butler' || !engine.state.players.find(player => player.seat === seat)?.alive) return;
    const master = actionState.knownTarget(seat, 'butler') ?? null;
    return { master, unlocked: master !== null && (firstRaises.get(voting.id)?.has(master) ?? false) };
  }
  function settleCurrent(voteId: string) {
    const current = requireVote(voteId);
    const seat = current.order[current.cursor];
    if (seat === undefined) throw new RoomError('stale-vote', '本轮投票已完成');
    const decisionId = voteDecisions.get(seat);
    if (!decisionId) throw new RoomError('stale-vote', '投票尚未准备完成');
    const hand = hands.get(seat);
    const player = engine.state.players.find(candidate => candidate.seat === seat)!;
    const policy = butlerVote(seat);
    const counted = !!hand?.raised && (!policy || policy.unlocked) && (player.alive || (player.votes > 0 && hand.useDeadVote));
    hands.set(seat, { raised: !!hand?.raised, useDeadVote: !!hand?.useDeadVote, counted });
    current.cursor += 1;
    current.deadline = now() + duration();
    if (counted) gateway.answer(decisionId, 'inFavor');
    else gateway.abandon(decisionId);
    changed();
  }


  function validate(command: RoomGameCommand, actor: CommandActor): void {
    if (disposed || lifecycle === 'failed') throw new RoomError('invalid-game', 'session cannot continue');
    if (busy) throw new RoomError('game-busy', '请先完成当前行动或投票');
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
    assertCommand(engine.state, authenticated);
    if (lifecycle === 'ready' && command.type !== 'enterNight' && command.type !== 'forceEnd') {
      throw new RoomError('wrong-phase', '角色已分发，请先由说书人进入首夜');
    }
    if (authenticated.type === 'nominate') {
      assertCanNominate(engine.state, { nominator: authenticated.actor.seat, nominee: authenticated.nominee });
      if (dayStage !== 'nominations' || executionResolved) throw new RoomError('invalid-game', '当前不在提名等待阶段');
    }
    if (dayStage === 'debate' && command.type !== 'forceEnd' && !(command.type === 'publicClaim' && command.claim.type === 'slayer')) throw new RoomError('game-busy', '请先完成当前提名');
    if (command.type === 'execute' && (executionResolved || dayStage !== 'execution')) throw new RoomError('invalid-game', '请先结束提名，再结算今天的处决');
  }
  function declarationReplay(command: RoomGameCommand, actor: CommandActor): Promise<RoomCommandResult> | undefined {
    if (command.type !== 'publicClaim' || command.claim.type !== 'slayer' || actor.kind !== 'player') return;
    const old = declarationIntents.get(actor.seat + ':' + command.claim.intentId);
    if (old && old.target !== command.claim.target) throw new RoomError('invalid-game', '声明标识已用于其他目标');
    return old?.promise;
  }
  function declare(command: Extract<RoomGameCommand, { type: 'publicClaim' }>, actor: CommandActor, action: () => Promise<RoomCommandResult>): Promise<RoomCommandResult> {
    if (command.claim.type !== 'slayer' || actor.kind !== 'player') throw new RoomError('invalid-game', 'invalid declaration');
    const claim = command.claim;
    const pauseAt = now();
    const phaseRemaining = phaseDeadline === undefined ? undefined : Math.max(0, phaseDeadline - pauseAt);
    const voteRemaining = voting ? Math.max(0, voting.deadline - pauseAt) : undefined;
    if (knowledge.get(actor.seat)?.role === 'slayer' && engine.state.players.find(player => player.seat === actor.seat)?.alive) knownDayUses.add(actor.seat);
    pendingDeclaration = { actor: actor.seat, ability: 'slayer', target: claim.target, intentId: claim.intentId };
    phaseDeadline = undefined; changed();
    const promise = action().then(result => {
      checkpoint();
      const entry = engine.state.log.entries.findLast(entry => entry.type === 'declarationResult' && entry.data.actor === actor.seat && entry.data.intentId === claim.intentId);
      declarationResult = { ...pendingDeclaration!, text: typeof entry?.data.text === 'string' ? entry.data.text : '没有发生任何事' };
      return result;
    }).finally(() => {
      pendingDeclaration = undefined;
      if (lifecycle !== 'ended' && !disposed) {
        if (phaseRemaining !== undefined) phaseDeadline = now() + phaseRemaining;
        if (voting && voteRemaining !== undefined) voting.deadline = now() + voteRemaining;
      }
      changed();
    });
    declarationIntents.set(actor.seat + ':' + claim.intentId, { target: claim.target, promise });
    return promise;
  }
  function interruptDeclaration(command: RoomGameCommand, actor: CommandActor): Promise<RoomCommandResult> {
    const replay = declarationReplay(command, actor); if (replay) return replay;
    if (disposed || !voting || voting.cursor >= voting.order.length || lifecycle !== 'running' || operation !== 'startVote' || !engine.canInterruptDay || pendingDeclaration || command.type !== 'publicClaim' || command.claim.type !== 'slayer') throw new RoomError('game-busy', '请先完成当前行动');
    const authenticated = toEngineCommand(command, actor);
    assertCommand(engine.state, authenticated);
    if (authenticated.type !== 'publicClaim') throw new RoomError('invalid-game', 'invalid declaration');
    return declare(command, actor, () => engine.interruptPublicClaim(authenticated));
  }
  function dayPreview(): string[] {
    if (engine.state.phase !== 'day') return [];
    const previews: string[] = [];
    const target = engine.state.players.find(player => player.seat === engine.state.dayState.pendingExecution);
    if (target?.role === 'saint') {
      const status = statusOf(target);
      previews.push('圣徒 ' + target.seat + '号：真实阵营为' + (target.alignment === 'good' ? '善良' : '邪恶') + '；' +
        (status.drunk || status.poisoned ? '能力受醉毒影响，本次不会触发圣徒落败。' : '若因处决实际死亡且能力有效，其真实阵营落败；处决未死不会触发。'));
    }
    for (const mayor of engine.state.players.filter(player => player.role === 'mayor')) {
      const status = statusOf(mayor);
      const living = engine.state.players.filter(player => player.alive && deps.registry.get(player.role)?.team !== 'traveler').length;
      const executed = engine.state.dayState.executedToday;
      const eligible = mayor.alive && !status.drunk && !status.poisoned && living === 3 && !executed && engine.state.dayState.pendingExecution === null;
      previews.push('镇长 ' + mayor.seat + '号：' + (mayor.alive ? '存活' : '已死亡') + '，' + (status.drunk || status.poisoned ? '醉毒失效' : '未受醉毒影响') + '；存活非旅行者 ' + living + ' 人；' + (executed ? '今日已发生处决（即使未死）' : '今日无人被处决') + '。' + (eligible ? '若收尾时条件不变，' + (mayor.alignment === 'good' ? '善良' : '邪恶') + '阵营获胜。' : '当前不满足镇长黄昏获胜条件。'));
    }
    return previews;
  }
  function projectedState(): GameState | null {
    captureDeliveredInformation();
    return baseline ? { ...baseline, log: { ...baseline.log, entries: [...new Map([...baseline.log.entries, ...deliveredInformation.values()].map(entry => [entry.seq, entry])).values()].sort((a, b) => a.seq - b.seq) } } : null;
  }
  return {
    syncMembers: grimoire.syncMembers,
    grimoireOperation: grimoire.operation,
    roomId: deps.roomId, gameId: deps.gameId,
    get times() { return { ...times }; },
    setTime(key, value) {
      assertTime(key, value);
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
    get state() { return engine.state; },
    get pending() { return gateway.pending(); },
    get closed() { return disposed || gateway.closed; },
    get lifecycle() { return lifecycle; },
    get busy() { return busy; },
    get canInterruptDeclaration() { return !!voting && voting.cursor < voting.order.length && operation === 'startVote' && engine.canInterruptDay && !pendingDeclaration; },
    declarationReplay,
    interruptDeclaration,
    async start(request, actorId) {
      if (hasStarted || disposed) throw new Error('game has already started');
      hasStarted = true;
      return run(actorId, 'start', () => engine.start(request));
    },
    validate,
    async dispatch(command, actor, actorId) {
      const replay = declarationReplay(command, actor); if (replay) return replay;
      validate(command, actor);
      if (command.type === 'publicClaim' && command.claim.type === 'slayer') {
        const authenticated = toEngineCommand(command, actor);
        return declare(command, actor, () => run(actorId, 'publicClaim', () => engine.dispatch(authenticated)));
      }
      if (command.type === 'nominate') {
        if (knowledge.get(command.nominee)?.role === 'virgin') knownDayUses.add(command.nominee);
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
      const decision = gateway.pending().find(candidate => candidate.id === id);
      const deadline = choiceDeadlines.get(id);
      if (!storyteller && deadline !== undefined && now() >= deadline) throw new RoomError('forbidden', '操作已超时，请等待说书人代为处理');
      if (decision?.kind === 'vote' && voting) throw new RoomError('forbidden', '投票请通过举手操作，指针经过时统一定票');
      if (decision?.ownerSeat === undefined && control.view.mode !== 'human') throw new RoomError('forbidden', '说书人决策正在自动执行');
      gateway.answer(id, answer);
    },
    abandon(id, storyteller = false) {
      const deadline = choiceDeadlines.get(id);
      if (!storyteller && deadline !== undefined && now() >= deadline) throw new RoomError('forbidden', '操作已超时，请等待说书人代为处理');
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
    setVote(seat, voteId, raised, useDeadVote) {
      const current = requireVote(voteId);
      const index = current.order.indexOf(seat);
      if (index < current.cursor || index < 0) throw new RoomError('stale-vote', '指针已经过你的座位或你没有可用票');
      if (index === current.cursor && now() >= current.deadline) {
        settleCurrent(voteId); throw new RoomError('stale-vote', '本座位计票时间已到');
      }
      const player = engine.state.players.find(candidate => candidate.seat === seat)!;
      if (raised && !player.alive && (!useDeadVote || player.votes < 1)) throw new RoomError('invalid-game', '请确认使用尚未消耗的死亡票');
      if (raised && butlerVote(seat)?.unlocked === false) throw new RoomError('invalid-game', '请等待宿主在本轮首次有效举手');
      if (raised) firstRaises.get(current.id)!.add(seat);
      hands.set(seat, { raised, useDeadVote }); changed();
    },
    advanceVote: settleCurrent,
    setStorytellerMode(mode) {
      if (disposed) throw new RoomError('invalid-game', 'session is closed');
      try { control.setMode(mode); } catch { throw new RoomError('invalid-configuration', '说书人执行模式不可用'); }
    },
    tick() {
      if (disposed) return;
      grimoire.validate();
      for (const [id, deadline] of choiceDeadlines) if (now() >= deadline && !delegatedChoices.has(id)) { delegatedChoices.add(id); changed(); }
      control.pump();
      if (!pendingDeclaration && voting && lifecycle === 'running' && voting.cursor < voting.order.length && now() >= voting.deadline) { settleCurrent(voting.id); return; }
      if (busy || !hasStarted || lifecycle !== 'running' || engine.state.phase !== 'day' || phaseDeadline === undefined || now() < phaseDeadline) return;
      if (dayStage === 'debate') return 'startVote';
      if (dayStage === 'chat') { dayStage = 'nominations'; phaseDeadline = now() + times.nomination * 1000; }
      else if (dayStage === 'nominations') { dayStage = 'execution'; phaseDeadline = undefined; }
      changed();
    },
    snapshot(viewer, actorId) {
      captureDeliveredInformation();
      const isStoryteller = viewer.kind === 'storyteller';
      const seat = viewer.kind === 'player' ? viewer.seat : null;
      const view = baseline
        ? projectGameView(baseline, viewer, { playerKnowledge: knowledge, withLog: false, publicAlive })
        : null;
      const display = grimoire.view(viewer, actorId);
      const decisions = gateway.pending().filter(decision => !grimoire.approved(decision.id) && decision.kind !== 'vote' && (
        isStoryteller || (seat !== null && decision.ownerSeat === seat)
      )).map(decision => ({
        decision: !isStoryteller && seat !== null && decision.question && typeof decision.question === 'object'
          ? { ...decision, question: { ...decision.question, roleId: knowledge.get(seat)?.role } }
          : decision,
        canAnswer: isStoryteller ? (decision.ownerSeat !== undefined || control.view.mode === 'human') : seat === decision.ownerSeat && !(choiceDeadlines.has(decision.id) && now() >= choiceDeadlines.get(decision.id)!),
        ...(choiceDeadlines.has(decision.id) ? { deadline: choiceDeadlines.get(decision.id)!, delegated: now() >= choiceDeadlines.get(decision.id)! } : {}),
      }));
      const own = seat === null ? undefined : baseline?.players.find(player => player.seat === seat);
      const policy = seat === null ? undefined : butlerVote(seat);
      return {
        ...(display ? { grimoire: display } : {}),
        ...(grimoire.completed(viewer, actorId) ? { grimoireCompleted: true as const } : {}),
        ...(isStoryteller ? { storytellerControl: control.view } : {}),
        ...(pendingDeclaration ? { pendingDeclaration } : {}),
        ...(declarationResult ? { declarationResult } : {}),
        ...(seat !== null ? { completedDeclarationIntents: engine.state.log.entries
          .filter(entry => entry.type === 'declarationResult' && entry.data.actor === seat)
          .map(entry => String(entry.data.intentId)) } : {}),
        gameId: deps.gameId, lifecycle, busy, ...(operation ? { operation } : {}), view,
        logHead: streamOf(viewer).length, decisions, actions: actionState.project(isStoryteller, seat),
        voting: voting ? { ...voting, order: [...voting.order], ballots: voting.order.map(ballotSeat => ({ seat: ballotSeat, raised: hands.get(ballotSeat)?.raised ?? false, ...(seat === ballotSeat ? { useDeadVote: hands.get(ballotSeat)?.useDeadVote ?? false } : {}), ...(hands.get(ballotSeat)?.counted === undefined ? {} : { counted: hands.get(ballotSeat)!.counted }) })) } : null,
        ...(seat !== null && ['slayer', 'virgin'].includes(knowledge.get(seat)?.role ?? '') ? { knownAbilityRemaining: knownDayUses.has(seat) ? 0 : 1 } : {}),
        executedToday: engine.state.dayState.executedToday,
        ...(isStoryteller ? { dayPreview: dayPreview() } : {}),
        executionResolved, dayStage,
        ...(policy ? { butlerVote: policy } : {}),
        ...(nomination ? { pendingNomination: { ...nomination } } : {}),
        ...(phaseDeadline ? { phaseDeadline } : {}),
        ...(own ? { deadVoteAvailable: !own.alive && own.votes > 0 } : {}),
        ...(lifecycle === 'ended' && baseline ? { revealedIdentities: baseline.players.map(player => ({ seat: player.seat, role: player.role, alignment: player.alignment })) } : {}),
        ...(actorId && errors.has(actorId) ? { error: errors.get(actorId)! } : {}),
      };
    },

    logHead(viewer) {
      captureDeliveredInformation();
      return streamOf(viewer).length;
    },
    logView(viewer, options) {
      if (!Number.isSafeInteger(options.afterOffset) || options.afterOffset < 0) {
        throw new RoomError('invalid-request', 'invalid log offset');
      }
      if (!Number.isSafeInteger(options.limit) || options.limit <= 0) {
        throw new RoomError('invalid-request', 'invalid log page size');
      }
      captureDeliveredInformation();
      const stream = streamOf(viewer);
      const head = stream.length;
      const page = stream.slice(options.afterOffset, options.afterOffset + options.limit);
      return {
        entries: page.map((seq) => {
          const entry = entryAt(seq);
          // 流里的 seq 必须可解析；静默跳过会让客户端按 entries.length 推进时原地重拉。
          if (!entry) throw new Error(`log stream references missing seq ${seq}`);
          return projectReceipt(copyLogEntry(entry), viewer.kind === 'player' && !baseline?.log.sealed);
        }),
        head,
        hasMore: options.afterOffset + page.length < head,
      };
    },
    project(viewer, options = {}) {
      const state = projectedState();
      if (!state) throw new RoomError('game-not-started', 'identities have not been dealt');
      return projectGameView(state, viewer, { ...options, playerKnowledge: knowledge });
    },
    rememberIdentity(seat, identity) { rememberIdentity(seat, identity); },
    knownIdentity: seat => knowledge.get(seat),
    close() { disposed = true; control.dispose(); gateway.close(); hands.clear(); voteDecisions.clear(); firstRaises.clear(); },
  };
}
