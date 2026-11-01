import {
  assertCanNominate, assertCommand, assertValidSetup, createDecisionGateway, createGameEngine, projectGameView,
  type AccountId, type CharacterRegistry, type Command, type DecisionId, type GameEngine,
  type GameId, type GameLogEntry, type GameState, type GameView, type PendingDecision, type PlayerKnownIdentity,
  type RandomSource, type StartGameSeat,
} from '@ticktale/core';
import type { RoomCommandQueue } from './command-queue.js';
import { RoomError } from './errors.js';
import type { Room, RoomView } from './room.js';
import { createStorytellerControl, type StorytellerControlView, type StorytellerMode } from './storyteller-control.js';

type EngineSessionCommand = Command extends infer C ? C extends Command ? Omit<C, 'actor'> : never : never;
export type SessionCommand = EngineSessionCommand | { readonly type: 'nominations' | 'startVote' | 'lastCall' | 'extend' };
export type SessionDayStage = 'chat' | 'nominations' | 'debate' | 'vote' | 'execution' | 'complete';
export type SessionLifecycle = 'starting' | 'running' | 'ended' | 'failed';
export interface SessionVotingView {
  readonly id: string;
  readonly nominator: number;
  readonly nominee: number;
  readonly order: readonly number[];
  readonly cursor: number;
  readonly deadline: number;
  readonly ballots: readonly { readonly seat: number; readonly raised: boolean; readonly counted?: boolean }[];
}
export interface LiveGameSessionSnapshot {
  readonly storytellerControl?: StorytellerControlView;
  readonly lifecycle: SessionLifecycle;
  readonly busy: boolean;
  readonly operation?: string;
  readonly view: GameView | null;
  readonly decisions: readonly { readonly decision: PendingDecision; readonly canAnswer: boolean }[];
  readonly voting: SessionVotingView | null;
  readonly executionResolved: boolean;
  readonly dayStage: SessionDayStage;
  readonly pendingNomination?: { readonly nominator: number; readonly nominee: number };
  readonly phaseDeadline?: number;
  readonly deadVoteAvailable?: boolean;
  readonly revealedIdentities?: readonly { readonly seat: number; readonly role: string; readonly alignment: 'good' | 'evil' }[];
  readonly error?: string;
}
export interface LiveGameSessionDeps {
  readonly decideStoryteller?: (decision: PendingDecision) => Promise<unknown>;
  readonly room: Room | RoomView;
  readonly registry: CharacterRegistry;
  readonly random: RandomSource;
  readonly queue: RoomCommandQueue;
  readonly gameId: GameId;
  readonly now: () => number;
  readonly onChange: () => void;
  readonly voteDurationMs?: number;
}
export interface LiveGameSession {
  setStorytellerMode(actorId: AccountId, mode: StorytellerMode): void;
  readonly lifecycle: SessionLifecycle;
  readonly busy: boolean;
  start(actorId: AccountId, seats: readonly StartGameSeat[]): void;
  command(actorId: AccountId, command: SessionCommand): void;
  answer(actorId: AccountId, decisionId: string, answer: unknown): void;
  setVote(actorId: AccountId, voteId: string, raised: boolean, useDeadVote: boolean): void;
  advanceVote(actorId: AccountId, voteId: string): void;
  tick(): void;
  snapshot(actorId: AccountId): LiveGameSessionSnapshot;
  dispose(): void;
}

/** One engine writer; decision answers and hand changes only wake that writer. */
export function createLiveGameSession(deps: LiveGameSessionDeps): LiveGameSession {
  const members = deps.room.members.map(member => ({ ...member }));
  const storytellerId = deps.room.storytellerId;
  const duration = deps.voteDurationMs ?? 5000;
  if (!Number.isSafeInteger(duration) || duration < 100) throw new RoomError('invalid-configuration', 'invalid vote duration');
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
  const knowledge = new Map<number, PlayerKnownIdentity>();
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
      if (!disposed) { control.pump(); captureDeliveredInformation(); deps.onChange(); }
    });
  };
  const member = (id: AccountId) => {
    const found = members.find(candidate => candidate.accountId === id);
    if (!found) throw new RoomError('not-member', '你不是本房间成员');
    return found;
  };
  const requireStoryteller = (id: AccountId) => {
    member(id);
    if (id !== storytellerId) throw new RoomError('forbidden', '只有说书人可以执行此操作');
  };
  const requireAvailable = () => {
    if (disposed || lifecycle === 'failed') throw new RoomError('invalid-game', '这局游戏无法继续，请新建房间');
    if (!hasStarted) throw new RoomError('game-not-started', '游戏尚未开始');
  };
  const checkpoint = () => {
    baseline = structuredClone(engine.state);
    deliveredInformation.clear();
    lifecycle = baseline.status === 'ended' ? 'ended' : 'running';
  };

  const gateway = createDecisionGateway({
    onOpened: decision => {
      // A starting engine has initialized before opening its first question.
      baseline ??= structuredClone(engine.state);
      if (decision.kind === 'vote' && decision.ownerSeat !== undefined && nomination) {
        if (!voting) {
          const eligible = engine.state.players.filter(player => player.alive || player.votes > 0).sort((a, b) => a.seat - b.seat);
          const after = eligible.filter(player => player.seat > nomination!.nominee);
          const before = eligible.filter(player => player.seat <= nomination!.nominee);
          voting = {
            id: `${deps.gameId}:vote${++voteCounter}`, ...nomination,
            order: [...after, ...before].map(player => player.seat), cursor: 0, deadline: deps.now() + duration,
          };
        }
        voteDecisions.set(decision.ownerSeat, decision.id);
      }
      changed();
    },
    onSettled: () => changed(),
  });
  engine = createGameEngine({
    registry: deps.registry, gateway, random: deps.random,
    onDealt: identities => {
      for (const [seat, identity] of identities) knowledge.set(seat, { ...identity });
      changed();
    },
  });
  const control = createStorytellerControl(gateway, deps.decideStoryteller, changed);

  function launch(actorId: AccountId, name: string, action: () => Promise<unknown>) {
    if (busy) throw new RoomError('game-busy', '请先完成当前行动或投票');
    busy = true;
    operation = name;
    errors.delete(actorId);
    changed();
    const before = baseline ? JSON.stringify(baseline) : null;
    void deps.queue.run(deps.room.id, async () => {
      if (disposed) return;
      try {
        await action();
        if (disposed) return;
        checkpoint();
        if (name === 'execute') { executionResolved = true; dayStage = 'complete'; phaseDeadline = undefined; }
        if (name === 'enterDay') { executionResolved = false; dayStage = 'chat'; phaseDeadline = deps.now() + 300_000; }
        if (name === 'nominate') { dayStage = 'nominations'; phaseDeadline = deps.now() + 30_000; }
        if (name === 'enterNight' || lifecycle === 'ended') phaseDeadline = undefined;
      } catch {
        errors.set(actorId, name === 'start' ? '开局失败，请检查配置后新建房间。' : '操作未完成，请检查当前阶段、目标和提名次数后重试。');
        // There is no event replay/rollback in this demo. Never publish a
        // partially failed mutation as an authoritative committed snapshot.
        let mutated = true;
        try { mutated = before !== JSON.stringify(engine.state); } catch { /* Uninitialized engine. */ }
        if (name === 'start' || mutated) {
          lifecycle = 'failed';
          gateway.close();
        }
      } finally {
        busy = false;
        operation = undefined;
        voting = null;
        nomination = null;
        hands.clear();
        voteDecisions.clear();
        changed();
      }
    }).catch(() => {
      lifecycle = 'failed'; busy = false; operation = undefined;
      gateway.close(); changed();
    });
  }

  function requireVote(voteId: string) {
    requireAvailable();
    if (!voting || voting.id !== voteId || lifecycle !== 'running') throw new RoomError('stale-vote', '投票已结束或已切换，请刷新当前状态');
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
    current.deadline = deps.now() + duration;
    if (counted) gateway.answer(decisionId, 'inFavor');
    else gateway.abandon(decisionId);
    changed();
  }

  function beginVoting() {
    if (!nomination || dayStage !== 'debate') throw new RoomError('invalid-game', '当前没有等待开始的投票');
    const pending = nomination;
    assertCanNominate(engine.state, pending);
    const nominator = members.find(candidate => candidate.seat === pending.nominator)!;
    dayStage = 'vote'; phaseDeadline = undefined;
    launch(nominator.accountId, 'nominate', () => engine.dispatch({ type: 'nominate', actor: { kind: 'player', seat: pending.nominator }, nominee: pending.nominee }));
  }

  function advanceDayClock() {
    if (disposed || busy || !hasStarted || lifecycle !== 'running' || engine.state.phase !== 'day' || !phaseDeadline || deps.now() < phaseDeadline) return;
    if (dayStage === 'chat') { dayStage = 'nominations'; phaseDeadline = deps.now() + 30_000; }
    else if (dayStage === 'debate') { beginVoting(); return; }
    else if (dayStage === 'nominations') { dayStage = 'execution'; phaseDeadline = undefined; }
    changed();
  }

  return {
    setStorytellerMode(actorId, mode) {
      requireStoryteller(actorId); requireAvailable();
      try { control.setMode(mode); }
      catch { throw new RoomError('invalid-configuration', '说书人执行模式不可用'); }
    },
    get lifecycle() { return lifecycle; },
    get busy() { return busy; },
    start(actorId, seats) {
      requireStoryteller(actorId);
      if (hasStarted || disposed) throw new RoomError('invalid-game', '本局已开始，请新建房间开启另一局');
      const occupied = members.filter(candidate => candidate.seat !== null).map(candidate => candidate.seat!).sort((a, b) => a - b);
      const assigned = [...seats].map(seat => seat.seat).sort((a, b) => a - b);
      if (occupied.length !== 5 || JSON.stringify(occupied) !== JSON.stringify(assigned)) throw new RoomError('invalid-game', '需要五名玩家入座，并为每个座位分配角色');
      const request = {
        gameId: deps.gameId,
        script: { roles: deps.registry.all().map(plugin => plugin.id), minPlayers: 5, maxPlayers: 5 },
        seats: seats.map(seat => ({ ...seat })), options: { spectatorVisibility: deps.room.spectatorVisibility },
      };
      assertValidSetup(request, { registry: deps.registry });
      hasStarted = true;
      launch(actorId, 'start', () => engine.start(request));
    },
    command(actorId, command) {
      const actor = member(actorId);
      requireAvailable();
      if (lifecycle !== 'running') throw new RoomError('invalid-game', '对局当前不能接受新命令');
      advanceDayClock();
      if (busy) throw new RoomError('game-busy', '请先完成当前行动或投票');
      if (command.type !== 'nominate') requireStoryteller(actorId);
      else if (actor.seat === null) throw new RoomError('forbidden', '旁观者不能发起提名');
      if (['nominations', 'startVote', 'lastCall', 'extend', 'endNominations'].includes(command.type)) {
        if (engine.state.phase !== 'day') throw new RoomError('invalid-game', '此操作只在白天可用');
        if (command.type === 'nominations' && dayStage === 'chat') { dayStage = 'nominations'; phaseDeadline = deps.now() + 30_000; }
        else if (command.type === 'startVote' && dayStage === 'debate') { beginVoting(); return; }
        else if (command.type === 'lastCall' && dayStage === 'nominations') phaseDeadline = deps.now() + 3000;
        else if (command.type === 'extend' && dayStage === 'chat') phaseDeadline = (phaseDeadline ?? deps.now()) + 60_000;
        else if (command.type === 'endNominations' && dayStage === 'nominations') { dayStage = 'execution'; phaseDeadline = undefined; }
        else throw new RoomError('invalid-game', '请按当前白天阶段操作');
        changed(); return;
      }
      if (command.type === 'nominate') {
        if (dayStage !== 'nominations' || executionResolved) throw new RoomError('invalid-game', '当前不在提名等待阶段');
        const pending = { nominator: actor.seat!, nominee: command.nominee };
        assertCommand(engine.state, { type: 'nominate', actor: { kind: 'player', seat: actor.seat! }, nominee: command.nominee });
        assertCanNominate(engine.state, pending);
        nomination = pending; dayStage = 'debate'; phaseDeadline = deps.now() + 60_000;
        changed(); return;
      }
      if (dayStage === 'debate' && command.type !== 'forceEnd') throw new RoomError('game-busy', '请先结束当前提名对话并完成投票');
      if (command.type === 'enterNight' && !executionResolved) throw new RoomError('invalid-game', '请先独立结算今天的处决');
      if (command.type === 'execute' && executionResolved) throw new RoomError('invalid-game', '今天的处决已经结算');
      if (command.type === 'execute' && dayStage !== 'execution') throw new RoomError('invalid-game', '请先结束提名，再结算今天的处决');
      const authenticated = {
        ...command,
        actor: actorId === storytellerId ? { kind: 'storyteller' as const } : { kind: 'player' as const, seat: actor.seat! },
      } as Command;
      assertCommand(engine.state, authenticated);
      if (busy) throw new RoomError('game-busy', '请先完成当前行动或投票');
      launch(actorId, command.type, async () => {
        // Live controls resolve execution separately; core requires the day-end
        // checkpoint before it accepts the next night.
        if (authenticated.type === 'enterNight' && !engine.state.dayState.dayEnded) {
          await engine.dispatch({ type: 'endDay', actor: { kind: 'storyteller' } });
          if (engine.state.status === 'ended') return;
        }
        return engine.dispatch(authenticated);
      });
    },
    answer(actorId, id, answer) {
      member(actorId); requireAvailable();
      const pending = gateway.pending().find(decision => decision.id === id);
      if (!pending) throw new RoomError('invalid-decision', '这项决策已处理，请使用最新状态');
      const actor = member(actorId);
      const owns = pending.ownerSeat === undefined ? actorId === storytellerId && control.view.mode === 'human' : actor.seat === pending.ownerSeat;
      if (!owns) throw new RoomError('forbidden', '只能回答属于你的决策');
      if (pending.kind === 'vote') throw new RoomError('forbidden', '投票请通过举手操作，指针经过时统一定票');
      try { gateway.answer(pending.id, answer); }
      catch { throw new RoomError('invalid-decision', '答案不在后端提供的可选范围内，请重新选择'); }
      errors.delete(actorId); changed();
    },
    setVote(actorId, voteId, raised, useDeadVote) {
      const actor = member(actorId);
      const current = requireVote(voteId);
      if (actor.seat === null || actorId === storytellerId) throw new RoomError('forbidden', '只有玩家可以举手投票');
      const index = current.order.indexOf(actor.seat);
      if (index < current.cursor || index < 0) throw new RoomError('stale-vote', '指针已经过你的座位或你没有可用票');
      // The deadline belongs to the current pointer, so a late hand cannot
      // race the server timer and retroactively change a finalized ballot.
      if (index === current.cursor && deps.now() >= current.deadline) {
        settleCurrent(voteId);
        throw new RoomError('stale-vote', '本座位计票时间已到');
      }
      const player = engine.state.players.find(candidate => candidate.seat === actor.seat)!;
      if (raised && !player.alive && (!useDeadVote || player.votes < 1)) throw new RoomError('invalid-game', '请确认使用尚未消耗的死亡票');
      hands.set(actor.seat, { raised, useDeadVote }); changed();
    },
    advanceVote(actorId, voteId) { requireStoryteller(actorId); settleCurrent(voteId); },
    tick() {
      if (voting && lifecycle === 'running' && voting.cursor < voting.order.length && deps.now() >= voting.deadline) settleCurrent(voting.id);
      else advanceDayClock();
    },
    snapshot(actorId) {
      const actor = member(actorId);
      const isStoryteller = actorId === storytellerId;
      const viewer = isStoryteller ? { kind: 'storyteller' as const }
        : actor.seat === null ? { kind: 'spectator' as const } : { kind: 'player' as const, seat: actor.seat };
      captureDeliveredInformation();
      const projectedState = baseline ? {
        ...baseline,
        log: { ...baseline.log, entries: [...new Map([...baseline.log.entries, ...deliveredInformation.values()].map(entry => [entry.seq, entry])).values()].sort((a, b) => a.seq - b.seq) },
      } : null;
      const view = projectedState ? projectGameView(projectedState, viewer, { playerKnowledge: knowledge }) : null;
      const decisions = gateway.pending().filter(decision => decision.kind !== 'vote' && (
        isStoryteller || (actor.seat !== null && decision.ownerSeat === actor.seat)
      )).map(decision => ({
        decision,
        canAnswer: decision.ownerSeat === undefined ? isStoryteller && control.view.mode === 'human' : actor.seat === decision.ownerSeat,
      }));
      const own = actor.seat === null ? undefined : baseline?.players.find(player => player.seat === actor.seat);
      return {
        ...(isStoryteller ? { storytellerControl: control.view } : {}),
        lifecycle, busy, ...(operation ? { operation } : {}), view, decisions,
        voting: voting ? { ...voting, order: [...voting.order], ballots: voting.order.map(seat => ({ seat, raised: hands.get(seat)?.raised ?? false, ...(hands.get(seat)?.counted === undefined ? {} : { counted: hands.get(seat)!.counted }) })) } : null,
        executionResolved, dayStage,
        ...(nomination ? { pendingNomination: { ...nomination } } : {}),
        ...(phaseDeadline ? { phaseDeadline } : {}),
        ...(own ? { deadVoteAvailable: !own.alive && own.votes > 0 } : {}),
        ...(lifecycle === 'ended' && baseline ? { revealedIdentities: baseline.players.map(player => ({ seat: player.seat, role: player.role, alignment: player.alignment })) } : {}),
        ...(errors.has(actorId) ? { error: errors.get(actorId)! } : {}),
      };
    },
    dispose() { disposed = true; control.dispose(); gateway.close(); hands.clear(); voteDecisions.clear(); },
  };
}
