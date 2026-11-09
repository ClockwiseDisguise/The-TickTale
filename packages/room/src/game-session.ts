import {
  assertCanNominate, assertCommand, createDecisionGateway, createGameEngine, projectGameView,
  type AccountId, type CharacterRegistry, type CommandActor,
  type DecisionGateway, type DecisionId, type GameEngine, type GameId, type GameLogEntry,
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
  const deliveredInformation = new Map<number, GameLogEntry>();

  function captureDeliveredInformation() {
    if (!baseline || disposed) return;
    // A learn/tell is an explicit delivery, even when the engine is waiting
    // for a later action in the same night. Keep it separate from the last
    // committed truth snapshot so provisional deaths/status never leak.
    for (const entry of engine.state.log.entries) {
      if (entry.type === 'learn' && entry.visibility.scope === 'player') {
        deliveredInformation.set(entry.seq, structuredClone(entry));
      }
    }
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
    baseline = structuredClone(engine.state);
    deliveredInformation.clear();
    lifecycle = baseline.status === 'ended' ? 'ended' : operation === 'start' ? 'ready' : 'running';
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
      baseline = structuredClone(engine.state);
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
      if (name === 'execute' || name === 'endDay') { executionResolved = true; dayStage = 'complete'; phaseDeadline = undefined; }
      if (name === 'enterDay') { executionResolved = false; dayStage = 'chat'; phaseDeadline = now() + times.chat * 1000; }
      if (name === 'startVote') { dayStage = 'nominations'; phaseDeadline = now() + times.nomination * 1000; }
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
    captureDeliveredInformation();
    return baseline ? { ...baseline, log: { ...baseline.log, entries: [...new Map([...baseline.log.entries, ...deliveredInformation.values()].map(entry => [entry.seq, entry])).values()].sort((a, b) => a.seq - b.seq) } } : null;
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
      const isStoryteller = viewer.kind === 'storyteller';
      const seat = viewer.kind === 'player' ? viewer.seat : null;
      const state = projectedState();
      const view = state ? projectGameView(state, viewer, { playerKnowledge: knowledge }) : null;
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
        gameId: deps.gameId, lifecycle, busy, ...(operation ? { operation } : {}), view, decisions,
        voting: voting ? { ...voting, order: [...voting.order], ballots: voting.order.map(seat => ({ seat, raised: hands.get(seat)?.raised ?? false, ...(hands.get(seat)?.counted === undefined ? {} : { counted: hands.get(seat)!.counted }) })) } : null,
        executionResolved, dayStage,
        ...(nomination ? { pendingNomination: { ...nomination } } : {}),
        ...(phaseDeadline ? { phaseDeadline } : {}),
        ...(own ? { deadVoteAvailable: !own.alive && own.votes > 0 } : {}),
        ...(lifecycle === 'ended' && baseline ? { revealedIdentities: baseline.players.map(player => ({ seat: player.seat, role: player.role, alignment: player.alignment })) } : {}),
        ...(actorId && errors.has(actorId) ? { error: errors.get(actorId)! } : {}),
      };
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
