import {
  afterSeat, allowsTableNomination, isTraveler, isAliveForRules, NominationError, projectPublicDayPolicy, publicVoteBalance, STORYTELLER_SEAT, type CommandActor, type CommandResult,
  type DecisionGateway, type DecisionId, type GameState, type PendingDecision, type ResolvedDayPolicy, type VoteVisibility,
} from '@ticktale/core';
import { nextAutomaticCommand, type AutomaticCommand } from '../automated-host.js';
import { knownDayAbilityProjection } from '../day-abilities.js';
import { RoomError } from '../errors.js';
import type { RoomGameCommand } from '../game-command.js';
import type { StorytellerControlView } from '../storyteller-control.js';
import { assertTime, DEFAULT_TIMES, type TimeKey } from '../timing.js';
import type { SessionJournal } from './journal.js';
import type { GameSessionDeps, GameSessionSnapshot, SessionDayStage, SessionRuntime, SessionVotingView } from './types.js';

export type SessionDay = ReturnType<typeof createSessionDay>;
type DayJournal = Pick<SessionJournal, 'baseline' | 'publicAlive' | 'knowledge' | 'knownIdentityOrigins' |
  'deliveredEntries' | 'scriptRoles' | 'recordVote'>;

/** 白天阶段、提名受理和整轮投票共用时钟。计票仅封存举手，实际权重和死亡票扣除归引擎。 */
export function createSessionDay(runtime: SessionRuntime, deps: GameSessionDeps, journal: DayJournal,
  gateway: () => DecisionGateway) {
  const { now, changed } = runtime;
  const { publicAlive, knowledge, knownIdentityOrigins } = journal;
  const times = { ...DEFAULT_TIMES, ...deps.times };
  const duration = () => deps.voteDurationMs ?? times.vote * 1000;
  if (!Number.isSafeInteger(duration()) || duration() < 100) throw new RoomError('invalid-configuration', 'invalid vote duration');
  let executionResolved = false;
  let dayStage: SessionDayStage = 'chat';
  let phaseDeadline: number | undefined;
  let automaticDeadline: { command: AutomaticCommand; at: number } | undefined;
  let nomination: { nominator: number; nominee: number } | null = null;
  let dawn: GameSessionSnapshot['dawn'];
  let voteCounter = 0;
  let voting: {
    visibility: VoteVisibility; threshold: number; publicThreshold: number; id: string;
    nominator: number; nominee: number; order: number[]; cursor: number; deadline: number;
  } | null = null;
  const hands = new Map<number, { raised: boolean; votes?: number; useDeadVote: boolean; counted?: boolean }>();
  const firstRaises = new Map<string, Set<number>>();
  const voteDecisions = new Map<number, DecisionId>();
  let ballotPolicies = new Map<number, ResolvedDayPolicy>();

  function openNominations() {
    dayStage = 'nominations';
    phaseDeadline = now() + times.nomination * 1000;
  }

  function openDebate() {
    dayStage = 'debate';
    phaseDeadline = now() + times.debate * 1000;
  }

  function resolveExecution() {
    executionResolved = true;
    dayStage = 'complete';
    phaseDeadline = undefined;
  }

  function clearBallot() {
    voting = null;
    hands.clear();
    voteDecisions.clear();
    ballotPolicies.clear();
    firstRaises.clear();
  }

  function deliveredDayPolicy(seat: number): ResolvedDayPolicy {
    const occupant = journal.baseline?.players.find(player => player.seat === seat);
    return ballotPolicies.get(seat) ?? projectPublicDayPolicy(deps.registry, {
      ...(occupant?.alive && isTraveler(occupant.role) ? { availableVotes: occupant.votes } : {}),
      seat, day: journal.baseline?.dayNumber ?? 0, entries: journal.deliveredEntries(seat), scriptRoles: journal.scriptRoles.map(role => role.id),
    });
  }

  function requireVote(voteId: string) {
    if (runtime.declaring) throw new RoomError('game-busy', '公开声明处理中，投票已暂停');
    if (runtime.disposed || !voting || voting.id !== voteId || runtime.lifecycle !== 'running') throw new RoomError('stale-vote', '投票已结束或已切换，请刷新当前状态');
    return voting;
  }
  function projectBallot(current: NonNullable<typeof voting>, truth: boolean, seat: number | null, writePaused: boolean): SessionVotingView {
    const {threshold, publicThreshold, ...ballot} = current;
    const concealed = runtime.engine.state.dayState.tallyConcealed === true;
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
    return knownDayAbilityProjection({registry: deps.registry, scriptRoles: journal.scriptRoles, seat, role: knowledge.get(seat)?.role,
      grants: runtime.engine.state.grantedAbilities,
      day: runtime.engine.state.dayNumber, publiclyAlive: publicAlive.get(seat) ?? true,
      identityOrigin: knownIdentityOrigins.get(seat),
      voteVisibility: voting?.visibility,
      raisedSeats: voting && voting.visibility !== 'blind' ? [...(firstRaises.get(voting.id) ?? [])] : [],
      entries: journal.deliveredEntries(seat)});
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
    if (counted) gateway().answer(decisionId, {votes: hand?.votes ?? 1, useDeadVote: !!hand?.useDeadVote});
    else gateway().abandon(decisionId);
    hands.set(seat, { ...hand, raised: counted, useDeadVote: !!hand?.useDeadVote, counted });
    current.cursor += 1;
    current.deadline = now() + duration();
    changed();
  }

  return {
    get stage() { return dayStage; },
    get nomination() { return nomination; },
    get executionResolved() { return executionResolved; },
    get voting() { return !!voting; },
    get awaitingVotes() { return !!voting && voting.cursor < voting.order.length; },
    get times() { return { ...times }; },
    nightDuration: () => times.night * 1000,
    setTime(key: TimeKey, value: number) {
      const { declaring, disposed, lifecycle, engine, busy } = runtime;
      assertTime(key, value);
      if (declaring) throw new RoomError('game-busy', '请先完成当前声明');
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
    validateControl(type: RoomGameCommand['type'], actor: CommandActor) {
      const { engine } = runtime;
      if (actor.kind !== 'storyteller') throw new RoomError('forbidden', 'only the storyteller may control the day');
      if (engine.state.phase !== 'day') throw new RoomError('wrong-phase', '此操作只在白天可用');
      if (engine.state.status === 'ended') throw new RoomError('game-ended', 'game has ended');
      const allowed = type === 'nominations' ? dayStage === 'chat'
        : type === 'startVote' ? dayStage === 'debate'
        : type === 'extend' ? dayStage === 'chat' : dayStage === 'nominations';
      if (!allowed) throw new RoomError('invalid-game', '请按当前白天阶段操作');
      if (type === 'endNominations' && !engine.canCloseNominations())
        throw new RoomError('command-not-allowed', '请先完成本日要求的提名');
      if (type === 'startVote' && !engine.state.dayState.acceptedNomination) throw new RoomError('invalid-game', '提名尚未受理');
    },
    control(type: 'nominations' | 'lastCall' | 'extend' | 'endNominations') {
      if (type === 'nominations') openNominations();
      if (type === 'lastCall') phaseDeadline = now() + 3000;
      if (type === 'extend') phaseDeadline = (phaseDeadline ?? now()) + 60_000;
      if (type === 'endNominations') { dayStage = 'execution'; phaseDeadline = undefined; }
      changed();
    },
    accept(nominator: number, nominee: number) {
      nomination = { nominator, nominee };
      dayStage = 'accepting';
      phaseDeadline = undefined;
      changed();
    },
    prepareVote() {
      const { engine } = runtime;
      const token = engine.state.dayState.acceptedNomination!.token;
      engine.prepareVoteVisibility(token);
      // Freeze one complete set before any vote decision opens; both gateway and room read this map.
      ballotPolicies = new Map(engine.state.players.map(player => [player.seat, engine.getPublicDayPolicy(player.seat)]));
      dayStage = 'vote';
      phaseDeadline = undefined;
      return token;
    },
    observeVote(decision: PendingDecision) {
      const { engine } = runtime;
      if (decision.kind === 'vote' && decision.ownerSeat !== undefined && nomination) {
        if (!voting) {
          const eligible = afterSeat(engine.state, nomination.nominee).filter(player => ballotPolicies.get(player.seat)!.maxVotesPerNomination > 0);
          const threshold = engine.getVoteThreshold();
          voting = { visibility: engine.state.dayState.acceptedNomination!.voteVisibility!,
            publicThreshold: threshold ?? Math.ceil([...publicAlive.values()].filter(Boolean).length / 2),
            threshold: threshold ?? Math.ceil(engine.state.players.filter(isAliveForRules).length / 2), id: `${deps.gameId}:vote${++voteCounter}`, ...nomination,
            order: eligible.map(p => p.seat),
            cursor: 0, deadline: now() + duration() };
          firstRaises.set(voting.id, new Set());
        }
        voteDecisions.set(decision.ownerSeat, decision.id);
      }
    },
    deliveredDayPolicy, knownAbilities,
    setVote(seat: number, voteId: string, raised: boolean, useDeadVote: boolean, votes?: number) {
      const { engine } = runtime;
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
      journal.recordVote(seat, { nominator: current.nominator, nominee: current.nominee, raised, useDeadVote,
        ...(votes === undefined ? {} : { votes }) });
      changed();
    },
    advanceVote: settleCurrent,
    abstain(id: DecisionId, storyteller: boolean) {
      if (!voting || ![...voteDecisions.values()].includes(id)) return false;
      const seat = voting.order[voting.cursor];
      if (!storyteller || seat === undefined || voteDecisions.get(seat) !== id) throw new RoomError('forbidden', '投票请通过指针统一定票');
      // Offline substitution may abstain only at the current pointer. It must
      // perform exactly the same ballot sealing and cursor movement as a tick.
      hands.set(seat, { raised: false, useDeadVote: false });
      settleCurrent(voting.id);
      return true;
    },
    /** 声明暂停阶段和投票，插入的即时言论裁定只暂停计票。恢复时按剩余时长重建截止时间。 */
    pause(scope: 'all' | 'vote') {
      const voteOnly = scope === 'vote';
      const pauseAt = voteOnly && !voting ? 0 : now();
      const phaseRemaining = voteOnly || phaseDeadline === undefined ? undefined : Math.max(0, phaseDeadline - pauseAt);
      const voteRemaining = voting ? Math.max(0, voting.deadline - pauseAt) : undefined;
      if (!voteOnly) phaseDeadline = undefined;
      return () => {
        if (runtime.lifecycle !== 'running' || runtime.disposed) return;
        if (phaseRemaining !== undefined) phaseDeadline = now() + phaseRemaining;
        if (voting && voteRemaining !== undefined) voting.deadline = now() + voteRemaining;
      };
    },
    finishJudgment() {
      if (runtime.engine.state.dayState.executedToday) {
        resolveExecution();
        nomination = null;
      }
    },
    recordDawn(journalHead: number) {
      const { engine } = runtime;
      const announcement = engine.state.journal.entries.findLast(entry => entry.seq > journalHead && entry.event.type === 'phase.changed' && entry.event.stage === 'dawn');
      if (announcement) dawn = { day: engine.state.dayNumber, deaths: [...new Set(engine.state.journal.entries.flatMap(entry =>
        entry.seq > announcement.seq && entry.event.type === 'life.announced' && !entry.event.alive ? [entry.event.seat] : []))] };
    },
    afterCommand(name: SessionRuntime['operation'], result: Pick<CommandResult, 'nomination'>) {
      const { engine, lifecycle } = runtime;
      // 能力可能在最初的提名或无人提名的黄昏触发连续提名。只为最后受理的目标开票。
      const accepted = engine.state.dayState.acceptedNomination;
      if (accepted && (name === 'nominate' || name === 'execute' || name === 'endDay' || name === 'enterNight')) {
        nomination = { nominator: accepted.nominator, nominee: accepted.nominee };
        executionResolved = false;
        openDebate();
        return;
      }
      const ballot = name === 'startVote' ? result.nomination : undefined;
      const interrupted = ballot?.interrupted === true;
      const ballotCancelled = ballot && 'cancelled' in ballot && ballot.cancelled === true;
      const judgment = name === 'judgeMadness' && engine.state.phase === 'day';
      if (name === 'execute' || name === 'endDay' || interrupted ||
          ((name === 'nominate' || name === 'startVote' || judgment) && engine.state.dayState.executedToday)) resolveExecution();
      if (ballotCancelled) { dayStage = 'complete'; phaseDeadline = undefined; }
      if (judgment && engine.state.dayState.executedToday) nomination = null;
      if (name === 'enterDay') {
        executionResolved = false;
        dayStage = 'chat';
        phaseDeadline = now() + times.chat * 1000;
      }
      if (name === 'nominate') nomination = null;
      if (name === 'startVote' && lifecycle === 'running' && !interrupted && !ballotCancelled && !engine.state.dayState.executedToday) openNominations();
      if (name === 'enterNight' || lifecycle === 'ended') phaseDeadline = undefined;
    },
    finishCommand(name: SessionRuntime['operation'], failed: boolean) {
      const { engine, lifecycle } = runtime;
      if (failed && name === 'nominate' && lifecycle === 'running' && !engine.state.dayState.acceptedNomination) {
        nomination = null;
        openNominations();
      }
      if (name === 'startVote') {
        clearBallot();
        // 只有可恢复的开票失败保留受理凭证并重开辩论倒计时。
        if (failed && lifecycle === 'running' && engine.state.status !== 'ended') openDebate();
        else nomination = null;
      }
    },
    tick(control: StorytellerControlView): AutomaticCommand | undefined {
      const { busy, declaring, engine, lifecycle } = runtime;
      if (deps.manualProgression) return;
      if (deps.automatedHost) {
        const ready = control.status !== 'failed' && control.mode === 'automated'
          && !busy && gateway().pending().length === 0;
        const next = ready ? nextAutomaticCommand(lifecycle, engine.state.phase, dayStage) : undefined;
        if (!next) automaticDeadline = undefined;
        else {
          if (automaticDeadline?.command !== next) {
            // 处决前和处决后入夜前留 15 秒供玩家公开声明。
            const grace = next === 'execute' || (next === 'enterNight' && dayStage === 'complete') ? 15_000 : 2_000;
            automaticDeadline = { command: next, at: now() + grace };
          }
          if (now() >= automaticDeadline.at) return next;
        }
        if (control.status === 'failed') return;
      }
      if (!declaring && voting && lifecycle === 'running' && voting.cursor < voting.order.length && now() >= voting.deadline) { settleCurrent(voting.id); return; }
      if (busy || lifecycle !== 'running' || engine.state.phase !== 'day' || phaseDeadline === undefined || now() < phaseDeadline) return;
      if (dayStage === 'debate') return 'startVote';
      if (dayStage === 'chat') openNominations();
      else if (dayStage === 'nominations') {
        phaseDeadline = undefined;
        if (engine.canCloseNominations()) dayStage = 'execution';
      }
      changed();
    },
    snapshot(seat: number | null, isStoryteller: boolean, truth: boolean, visiblePhase?: GameState['phase']) {
      const { engine, busy, declaring, lifecycle } = runtime;
      const own = seat === null || !journal.baseline ? undefined : engine.state.players.find(player => player.seat === seat);
      const dayPolicy = own && visiblePhase === 'day' ? ballotPolicies.get(own.seat) ?? engine.getPublicDayPolicy(own.seat) : undefined;
      const actor = own && dayPolicy ? own.seat : isStoryteller && visiblePhase === 'day' && allowsTableNomination(engine.state) ? STORYTELLER_SEAT : undefined;
      const nominationCandidates = actor !== undefined && dayStage === 'nominations' && !busy && !executionResolved
        ? [...engine.state.players.map(player => player.seat), STORYTELLER_SEAT].filter(nominee => {
          try { engine.assertCanAttemptNomination({nominator: actor, nominee}); return true; }
          catch (cause) { if (cause instanceof NominationError) return false; throw cause; }
        }) : undefined;
      const dayKnowledge = seat === null ? undefined : knownAbilities(seat);
      const policy = voting ? dayKnowledge?.vote : undefined;
      const voteIndex = seat === null ? -1 : (voting?.order.indexOf(seat) ?? -1);
      const writePaused = declaring && lifecycle === 'running' && voting && voteIndex >= voting.cursor;
      return {
        ...(dayPolicy ? {dayPolicy} : {}),
        ...(nominationCandidates ? {nominationCandidates} : {}),
        ...(dayKnowledge ? {dayAbilities: dayKnowledge.abilities,
          ...(dayKnowledge.remaining === undefined ? {} : {knownAbilityRemaining: dayKnowledge.remaining})} : {}),
        executedToday: isStoryteller ? engine.state.dayState.executedToday : journal.baseline?.dayState.executedToday ?? false,
        ...(isStoryteller ? { dayPreview: [...engine.getDayPreview()] } : {}),
        ...(engine.state.phase === 'day' && dawn ? { dawn } : {}),
        voting: voting ? projectBallot(voting, truth, seat, !!writePaused) : null,
        executionResolved, dayStage,
        ...(policy ? { butlerVote: policy } : {}),
        ...(nomination ? { pendingNomination: { ...nomination } } : {}),
        ...(!deps.manualProgression && phaseDeadline ? { phaseDeadline } : {}),
        ...(own ? { deadVoteAvailable: publicAlive.get(own.seat) === false && own.votes > 0 } : {}),
      };
    },
    close: clearBallot,
  };
}
