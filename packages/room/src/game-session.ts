import {
  assertCanNominate, assertCommand, copyJournalEntry, createDecisionGateway, createGameEngine, projectGameView, projectJournalEntry, MAX_JOURNAL_ENTRY_BYTES,
  resolveJournalViewer,
  type AccountId, type CharacterRegistry, type CommandActor,
  type DecisionGateway, type DecisionId, type GameEngine, type GameId, type JournalEntry,
  type GameLoopResult, type GameProjectionOptions, type GameState, type GameView, type GameViewer,
  type PendingDecision, type PlayerKnownIdentity, type RandomSource, type RoomId, type StartGameRequest,
} from '@ticktale/core';
import { RoomError } from './errors.js';
import { assertTime, DEFAULT_TIMES, type GameTimes, type TimeKey } from './timing.js';
import { toEngineCommand, type RoomCommandResult, type RoomGameCommand } from './game-command.js';
import { createStorytellerControl, type StorytellerControlView, type StorytellerMode } from './storyteller-control.js';

export type SessionDayStage = 'chat' | 'nominations' | 'debate' | 'vote' | 'execution' | 'complete';
export type SessionLifecycle = 'starting' | 'ready' | 'running' | 'ended' | 'failed';
export interface SessionVotingView {
  readonly id: string;
  readonly nominator: number;
  readonly nominee: number;
  readonly order: readonly number[];
  readonly cursor: number;
  readonly deadline: number;
  readonly ballots: readonly { readonly seat: number; readonly raised: boolean; readonly counted?: boolean }[];
}
export interface GameSessionSnapshot {
  readonly gameId: GameId;
  readonly storytellerControl?: StorytellerControlView;
  readonly lifecycle: SessionLifecycle;
  readonly busy: boolean;
  readonly operation?: string;
  readonly view: GameView | null;
  readonly decisions: readonly { readonly decision: PendingDecision; readonly canAnswer: boolean; readonly deadline?: number; readonly delegated?: boolean }[];
  readonly voting: SessionVotingView | null;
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

export interface GameSessionDeps {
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
  readonly times: GameTimes;
  setTime(key: TimeKey, value: number): void;
  readonly roomId: RoomId;
  readonly gameId: GameId;
  readonly state: GameState;
  readonly pending: readonly PendingDecision[];
  readonly closed: boolean;
  readonly busy: boolean;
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
  journalHead(viewer: GameViewer): number;
  /** Delivery offsets are append-only. Ordinary metadata is local; truth retains chronological seq. */
  journalPage(viewer: GameViewer, options: GameJournalPageOptions): GameJournalPage;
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
  let nomination: { nominator: number; nominee: number } | null = null;
  let voteCounter = 0;
  let voting: { id: string; nominator: number; nominee: number; order: number[]; cursor: number; deadline: number } | null = null;
  const hands = new Map<number, { raised: boolean; useDeadVote: boolean; counted?: boolean }>();
  const voteDecisions = new Map<number, DecisionId>();
  const choiceDeadlines = new Map<DecisionId, number>();
  const delegatedChoices = new Set<DecisionId>();
  const knowledge = new Map<number, PlayerKnownIdentity>(deps.knowledge ?? []);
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

  function appendCommitted(entry: JournalEntry) {
    fullStream.push(entry.seq);
    if (entry.audience.kind === 'public') {
      publicStream.push(entry.seq);
      for (const stream of seatStreams.values()) stream.push(entry.seq);
    } else if (entry.audience.kind === 'seat') {
      seatStream(entry.audience.seat).push(entry.seq);
    }
  }

  /** 提交边界：新的基线快照 + 增量维护送达索引与公开生死。 */
  function commitBaseline(state: GameState): GameState {
    baseline = cloneBaseline(state);
    for (const player of baseline.players) {
      if (!seatStreams.has(player.seat)) seatStreams.set(player.seat, [...publicStream]);
      if (!publicAlive.has(player.seat)) publicAlive.set(player.seat, true);
    }
    const entries = baseline.journal.entries;
    for (let index = committedCount; index < entries.length; index += 1) {
      const entry = entries[index]!;
      if (!provisionalSeqs.delete(entry.seq)) appendCommitted(entry);
      if (entry.audience.kind === 'public' && entry.event.type === 'life.announced') {
        publicAlive.set(entry.event.seat, entry.event.alive);
      }
      rememberReceipt(entry);
    }
    if (baseline.journal.revealed) revealedStream = entries.map(entry => entry.seq);
    provisionalSeqs.clear();
    committedCount = entries.length;
    scannedCount = committedCount;
    provisionalDeliveries.clear();
    return baseline;
  }

  function captureDeliveries() {
    if (!baseline || disposed) return;
    // Accepted choices and actual information are known immediately, even while
    // later work is suspended or eventually fails. Truth and public work wait
    // for commit; provisional deliveries are skipped when that commit arrives.
    const entries = engine.state.journal.entries;
    for (let index = Math.max(committedCount, scannedCount); index < entries.length; index += 1) {
      const entry = entries[index]!;
      if (entry.audience.kind !== 'seat' || !['information.received', 'choice.made', 'choice.passed'].includes(entry.event.type)) continue;
      if (provisionalDeliveries.has(entry.seq)) continue;
      provisionalDeliveries.set(entry.seq, copyJournalEntry(entry));
      rememberReceipt(entry);
      provisionalSeqs.add(entry.seq);
      fullStream.push(entry.seq);
      seatStream(entry.audience.seat).push(entry.seq);
    }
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
    if (entry.event.type === 'information.received' && entry.event.channel === 'setup' && entry.event.actualMessage.type === 'identity') {
      const { role, alignment } = entry.event.actualMessage;
      knowledge.set(entry.event.recipientSeat, { role, alignment });
    }
  }

  function scopeOf(viewer: GameViewer): string {
    if (baseline?.journal.revealed) return 'revealed';
    const resolved = resolveJournalViewer(viewer, baseline?.setup ?? { spectatorVisibility: 'public' });
    if (resolved.kind === 'storyteller' || resolved.kind === 'spectator' && resolved.fullTruth) return 'truth';
    return resolved.kind === 'player' ? `seat${resolved.seat}` : 'public';
  }
  function epochOf(viewer: GameViewer): string { return `${deps.gameId}:${scopeOf(viewer)}`; }
  const projections = new WeakMap<readonly number[], { entries: JournalEntry[]; actions: Map<string, string> }>();
  function ordinaryEntries(viewer: GameViewer, stream: readonly number[]): readonly JournalEntry[] | undefined {
    const scope = scopeOf(viewer);
    if (scope === 'truth' || scope === 'revealed') return undefined;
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
  };

  const source = deps.gateway ?? createDecisionGateway();
  const observeOpened = () => {
    for (const decision of source.pending()) {
      if (decision.kind === 'choose' && decision.ownerSeat !== undefined && engine.state.phase === 'night' && !choiceDeadlines.has(decision.id)) {
        choiceDeadlines.set(decision.id, now() + times.night * 1000);
      }
      if (decision.kind === 'vote' && decision.ownerSeat !== undefined && nomination) {
        if (!voting) {
          const eligible = engine.state.players.filter(player => player.alive || player.votes > 0).sort((a, b) => a.seat - b.seat);
          voting = { id: `${deps.gameId}:vote${++voteCounter}`, ...nomination,
            order: [...eligible.filter(p => p.seat > nomination!.nominee), ...eligible.filter(p => p.seat <= nomination!.nominee)].map(p => p.seat),
            cursor: 0, deadline: now() + duration() };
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
      const result = source.open(request);
      observeOpened();
      void result.then(changed, changed);
      return result;
    },
    pending: () => source.pending(),
    answer(id, answer) { source.answer(id, answer); changed(); },
    abandon(id) { source.abandon(id); changed(); },
    close() { source.close(); changed(); },
  };
  engine = createGameEngine({
    deferFirstNight: true,
    registry: deps.registry, gateway, random: deps.random,
    onDealt: identities => {
      for (const [seat, identity] of identities) knowledge.set(seat, { ...identity });
      commitBaseline(engine.state);
      changed();
    },
  });
  const control = createStorytellerControl(gateway, deps.decideStoryteller, changed);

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
      checkpoint();
      const interrupted = name === 'startVote' && !!result && typeof result === 'object'
        && 'nomination' in result
        && (result as { nomination?: { interrupted?: boolean } }).nomination?.interrupted === true;
      if (name === 'execute' || name === 'endDay' || interrupted) { executionResolved = true; dayStage = 'complete'; phaseDeadline = undefined; }
      if (name === 'enterDay') { executionResolved = false; dayStage = 'chat'; phaseDeadline = now() + times.chat * 1000; }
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
      if (name === 'startVote') { voting = null; nomination = null; hands.clear(); voteDecisions.clear(); }
      changed();
    }
  }

  function requireVote(voteId: string) {
    if (disposed || !voting || voting.id !== voteId || lifecycle !== 'running') throw new RoomError('stale-vote', '投票已结束或已切换，请刷新当前状态');
    return voting;
  }
  function settleCurrent(voteId: string) {
    const current = requireVote(voteId);
    const seat = current.order[current.cursor];
    if (seat === undefined) throw new RoomError('stale-vote', '本轮投票已完成');
    const decisionId = voteDecisions.get(seat);
    if (!decisionId) throw new RoomError('stale-vote', '投票尚未准备完成');
    const hand = hands.get(seat);
    const player = engine.state.players.find(candidate => candidate.seat === seat)!;
    const counted = !!hand?.raised && (player.alive || (player.votes > 0 && hand.useDeadVote));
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
      if (command.type === 'startVote') assertCanNominate(engine.state, nomination!);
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
    if (dayStage === 'debate' && command.type !== 'forceEnd') throw new RoomError('game-busy', '请先完成当前提名');
    if (command.type === 'execute' && (executionResolved || dayStage !== 'execution')) throw new RoomError('invalid-game', '请先结束提名，再结算今天的处决');
  }
  function projectedState(): GameState | null {
    captureDeliveries();
    return baseline ? { ...baseline, journal: { ...baseline.journal, entries: [...new Map([...baseline.journal.entries, ...provisionalDeliveries.values()].map(entry => [entry.seq, entry])).values()].sort((a, b) => a.seq - b.seq) } } : null;
  }
  return {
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
    async start(request, actorId) {
      if (hasStarted || disposed) throw new Error('game has already started');
      hasStarted = true;
      return run(actorId, 'start', () => engine.start(request));
    },
    validate,
    async dispatch(command, actor, actorId) {
      validate(command, actor);
      if (command.type === 'nominate') {
        nomination = { nominator: (actor as { seat: number }).seat, nominee: command.nominee };
        dayStage = 'debate'; phaseDeadline = now() + times.debate * 1000; changed();
        return { type: command.type, accepted: true };
      }
      if (command.type === 'nominations' || command.type === 'lastCall' || command.type === 'extend' || command.type === 'endNominations') {
        if (command.type === 'nominations') { dayStage = 'nominations'; phaseDeadline = now() + times.nomination * 1000; }
        if (command.type === 'lastCall') phaseDeadline = now() + 3000;
        if (command.type === 'extend') phaseDeadline = (phaseDeadline ?? now()) + 60_000;
        if (command.type === 'endNominations') { dayStage = 'execution'; phaseDeadline = undefined; }
        changed(); return { type: command.type, accepted: true };
      }
      if (command.type === 'startVote') {
        const pending = nomination!;
        dayStage = 'vote'; phaseDeadline = undefined;
        return run(actorId, 'startVote', () => engine.dispatch({ type: 'nominate', actor: { kind: 'player', seat: pending.nominator }, nominee: pending.nominee }));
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
      hands.set(seat, { raised, useDeadVote }); changed();
    },
    advanceVote: settleCurrent,
    setStorytellerMode(mode) {
      if (disposed) throw new RoomError('invalid-game', 'session is closed');
      try { control.setMode(mode); } catch { throw new RoomError('invalid-configuration', '说书人执行模式不可用'); }
    },
    tick() {
      if (disposed) return;
      for (const [id, deadline] of choiceDeadlines) if (now() >= deadline && !delegatedChoices.has(id)) { delegatedChoices.add(id); changed(); }
      control.pump();
      if (voting && lifecycle === 'running' && voting.cursor < voting.order.length && now() >= voting.deadline) { settleCurrent(voting.id); return; }
      if (busy || !hasStarted || lifecycle !== 'running' || engine.state.phase !== 'day' || phaseDeadline === undefined || now() < phaseDeadline) return;
      if (dayStage === 'debate') return 'startVote';
      if (dayStage === 'chat') { dayStage = 'nominations'; phaseDeadline = now() + times.nomination * 1000; }
      else if (dayStage === 'nominations') { dayStage = 'execution'; phaseDeadline = undefined; }
      changed();
    },
    snapshot(viewer, actorId) {
      captureDeliveries();
      const isStoryteller = viewer.kind === 'storyteller';
      const seat = viewer.kind === 'player' ? viewer.seat : null;
      const view = baseline
        ? projectGameView(baseline, viewer, { playerKnowledge: knowledge, withJournal: false, publicAlive })
        : null;
      const decisions = gateway.pending().filter(decision => decision.kind !== 'vote' && (
        isStoryteller || (seat !== null && decision.ownerSeat === seat)
      )).map(decision => ({
        decision: !isStoryteller && seat !== null && decision.question && typeof decision.question === 'object'
          ? { ...decision, question: { ...decision.question, roleId: knowledge.get(seat)?.role } }
          : decision,
        canAnswer: isStoryteller ? (decision.ownerSeat !== undefined || control.view.mode === 'human') : seat === decision.ownerSeat && !(choiceDeadlines.has(decision.id) && now() >= choiceDeadlines.get(decision.id)!),
        ...(choiceDeadlines.has(decision.id) ? { deadline: choiceDeadlines.get(decision.id)!, delegated: now() >= choiceDeadlines.get(decision.id)! } : {}),
      }));
      const own = seat === null ? undefined : baseline?.players.find(player => player.seat === seat);
      return {
        ...(isStoryteller ? { storytellerControl: control.view } : {}),
        gameId: deps.gameId, lifecycle, busy, ...(operation ? { operation } : {}), view,
        journalHead: streamOf(viewer).length, journalEpoch: epochOf(viewer), decisions,
        voting: voting ? { ...voting, order: [...voting.order], ballots: voting.order.map(seat => ({ seat, raised: hands.get(seat)?.raised ?? false, ...(hands.get(seat)?.counted === undefined ? {} : { counted: hands.get(seat)!.counted }) })) } : null,
        executionResolved, dayStage,
        ...(nomination ? { pendingNomination: { ...nomination } } : {}),
        ...(phaseDeadline ? { phaseDeadline } : {}),
        ...(own ? { deadVoteAvailable: !own.alive && own.votes > 0 } : {}),
        ...(lifecycle === 'ended' && baseline ? { revealedIdentities: baseline.players.map(player => ({ seat: player.seat, role: player.role, alignment: player.alignment })) } : {}),
        ...(actorId && errors.has(actorId) ? { error: errors.get(actorId)! } : {}),
      };
    },

    journalHead(viewer) {
      captureDeliveries();
      return streamOf(viewer).length;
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
      const projected = ordinaryEntries(viewer, stream);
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
    project(viewer, options = {}) {
      const state = projectedState();
      if (!state) throw new RoomError('game-not-started', 'identities have not been dealt');
      return projectGameView(state, viewer, { ...options, playerKnowledge: knowledge });
    },
    rememberIdentity(seat, identity) { knowledge.set(seat, { ...identity }); },
    knownIdentity: seat => knowledge.get(seat),
    close() { disposed = true; control.dispose(); gateway.close(); hands.clear(); voteDecisions.clear(); },
  };
}
