import { randomUUID } from 'node:crypto';
import type { Application, BoundSeatActions, ChatEvent, SeatActionCommand } from '@ticktale/communication';
import type { LlmPlayer, PlayerActionAnswer, PlayerActionTask } from '@ticktale/llm/player';
import type { GameDto, SnapshotDto } from '@ticktale/protocol';
import { playerTiming } from './player-timing.js';
import { actionCommand, defaultAnswer, planPlayerActions, shortcutVoteAnswer, type ActionPlan } from './room-ai-actions.js';
import { createRoomAiDelivery, type RoomSpeechSeat } from './room-ai-delivery.js';
import { phaseKey, running } from './room-ai-player-reference.js';
import type { SeatEffect } from './room-ai-turns.js';
import { randomIndex } from './speech-timing.js';

export interface RoomActionSeat extends RoomSpeechSeat {
  readonly seat: number;
  revision(): string;
  readonly decide: LlmPlayer['decide'];
  poll(): Promise<void>;
  publicCursor(): string | undefined;
  diedToday(expectedDay?: number): boolean;
}
type DeliveryOptions = Parameters<typeof createRoomAiDelivery>[0];
export interface RoomAiPlayersOptions extends Omit<DeliveryOptions, 'application' | 'seats'> {
  application: DeliveryOptions['application'] & Pick<Application, 'bindSeatActions'>;
  seats: ReadonlyMap<string, RoomActionSeat>;
  /** A fully resolved room timing can contain a default or an operator's explicit action window. */
  adaptActionDeadline?: boolean;
}

interface Opportunity {
  tried: boolean;
  reviewed: boolean;
  acceptedVote: boolean;
  voteAttempt?: 'initial' | 'review' | 'unlock';
  resume?: boolean;
  window?: { startedAt: number; deadlineAt: number; nominationRound?: string };
  optional?: {
    revision: string;
    phase: string;
    hardDeadlineAt: number;
    generation: 1 | 2;
    cancelled: boolean;
  };
  needsDefault?: boolean;
  retryLocalVote?: boolean;
  qualification?: string;
  wasUnableToRaise?: boolean;
  nomineeSpeechSeq?: number;
  consideredSpeechSeq?: number;
  // The opportunity key already scopes this accepted skip to its game day.
  lastSkip?: { at: number; pushTarget: number | null };
  cancelledNominationRound?: string;
  active?: AbortController;
  checkDraft?(): void;
}
interface Host {
  seat: RoomActionSeat;
  actions: BoundSeatActions;
  opportunities: Map<string, Opportunity>;
}
type Nomination = { host: Host; game: GameDto; plan: ActionPlan & { task: Extract<PlayerActionTask, { kind: 'nominate' }> } };
interface NominationFlight {
  round: string;
  beginAsk(): void;
  providerDone?: Promise<void>;
}
function shouldOfferOptionalPlan(host: Host, game: GameDto, plan: ActionPlan): boolean {
  if (plan.ability === 'damsel') {
    return game.self?.alignment === 'evil';
  }
  if (plan.ability === 'alsaahir') {
    if (game.self?.role === 'alsaahir') return true;
    return host.seat.turns.read().state.strategy.bluff?.roleId === 'alsaahir';
  }
  return true;
}

const forced = (task: PlayerActionTask) => task.kind === 'ability' ? task.allowSkip === false : task.kind !== 'nominate' && task.kind !== 'teamGuess';
const paused = (game: GameDto | null | undefined) => !!(game?.voting?.writePaused || game?.pendingDeclaration || game?.pendingDeclarationReview);
const voteQualification = (task: PlayerActionTask) => task.kind === 'vote'
  ? JSON.stringify([task.canRaise, task.deadVoteAvailable, task.isDead, task.maxVotes, task.consumeDeadVote]) : undefined;
const beforeVoteCursor = (game: GameDto | null | undefined, seat: number) =>
  !!game?.voting && game.voting.order.indexOf(seat) > game.voting.cursor;

export function createRoomAiPlayers(options: RoomAiPlayersOptions) {
  const { roomId, gameId, now = Date.now, timing = playerTiming, random = Math.random } = options;
  const hosts: Host[] = [...options.seats.values()].map(seat => ({ seat, opportunities: new Map(),
    actions: options.application.bindSeatActions(seat.actor, roomId, gameId, seat.seat) }));
  let disposed = false;
  const publicSpeechDays = new Map<string, number>();
  const mentionedOnDay = new Map<number, number>();
  const delivery = createRoomAiDelivery({ ...options, application: {
    bindSeatChat: (...args) => options.application.bindSeatChat(...args),
    subscribeChatEvents: listener => options.application.subscribeChatEvents(event => {
      if (!disposed) observeDefense(event);
      listener(event);
    }),
  }, onSchedule(event) {
    if (event.task.channel === 'public') {
      const day = options.seats.get(event.playerId)?.snapshot()?.game?.dayNumber;
      if (day !== undefined) publicSpeechDays.set(event.requestId, day);
    }
    options.onSchedule?.(event);
  }, onComplete(event) {
    const day = publicSpeechDays.get(event.requestId);
    publicSpeechDays.delete(event.requestId);
    if (day !== undefined && event.kind === 'speech-ready' && event.receipt.channel === 'public') {
      for (const seat of event.result.answer.mentions ?? []) {
        mentionedOnDay.set(seat, Math.max(mentionedOnDay.get(seat) ?? -1, day));
      }
    }
    options.onComplete?.(event);
  } });
  const work = new Set<Promise<void>>();
  const committing = new Map<string, RoomActionSeat>();
  const liveReceiptReads = new Set<string>();
  const nominationRounds = new Map<string, { asks: number; usedFallback: boolean }>();
  let activeNomination: NominationFlight | undefined;
  let ticking: Promise<void> | undefined;
  let drain: Promise<void> | undefined;

  const report = (message: string) => { try { options.onFailure?.(message); } catch { /* Isolate observers. */ } };
  function current(seat: RoomActionSeat, game?: GameDto): SnapshotDto | undefined {
    const snapshot = seat.snapshot();
    const next = game && snapshot ? { ...snapshot, game } : snapshot;
    return running(next) && next.game.id === gameId && next.game.self.seat === seat.seat ? next : undefined;
  }
  function track(promise: Promise<void>) {
    work.add(promise);
    void promise.catch(() => report('AI 玩家行动未完成')).finally(() => work.delete(promise));
  }
  async function reconcile(id: string) {
    const seat = committing.get(id);
    return seat ? seat.turns.reconcile(id) : delivery.reconcile(id);
  }
  async function settled(id: string, seat: RoomActionSeat, observation: Promise<'accepted' | 'discarded' | 'unknown'>) {
    await observation;
    const result = await seat.turns.settlement(id);
    committing.delete(id);
    return result;
  }
  function write(host: Host, id: string, command: SeatActionCommand, valid: (game: GameDto) => boolean) {
    committing.set(id, host.seat);
    const execution = host.actions.execute(id, command, valid);
    void execution.completed.catch(() => report('AI 玩家操作结算未完成'));
    return execution.accepted;
  }
  function matches(seat: RoomActionSeat, plan: ActionPlan, game?: GameDto) {
    const candidate = planPlayerActions(current(seat, game), seat.diedToday(), now()).find(p => p.key === plan.key);
    return !!candidate && (candidate.deadlineAt === undefined || candidate.deadlineAt > now())
      && JSON.stringify(candidate.task) === JSON.stringify(plan.task);
  }
  async function runAnswer(host: Host, plan: ActionPlan, answer: PlayerActionAnswer, state: Opportunity, abort: AbortController,
    stillApplies: (game?: GameDto) => boolean = () => true) {
    const { seat } = host;
    const id = randomUUID();
    const valid = (game?: GameDto) => !disposed && stillApplies(game) && matches(seat, plan, game);
    const effect: SeatEffect = { requestId: id, signal: abort.signal, priority: 'mandatory', deadlineAt: plan.deadlineAt,
      refresh: () => seat.refresh(), valid: () => valid(), lookup: () => host.actions.lookup(id),
      write: canPublish => write(host, id, actionCommand(plan, answer, id), game => canPublish() && valid(game)) };
    const result = await settled(id, seat, seat.turns.runEffect(effect));
    if (result === 'accepted') {
      state.needsDefault = false;
      if (plan.voteId) { state.acceptedVote = true; state.resume = false; }
    }
    return result;
  }
  async function runDefault(host: Host, key: string, state: Opportunity, abort: AbortController) {
    await host.seat.refresh();
    const plan = planPlayerActions(current(host.seat), host.seat.diedToday(), now()).find(candidate => candidate.key === key);
    if (!plan || disposed || abort.signal.aborted) return;
    if (plan.voteId && voteQualification(plan.task) !== state.qualification) {
      state.needsDefault = false;
      return;
    }
    const facts = host.seat.facts();
    const answer = defaultAnswer(plan.task, { ...facts, ...host.seat.turns.read().state }, options.random);
    if (answer) await runAnswer(host, plan, answer, state, abort);
  }
  async function runPlan(host: Host, plan: ActionPlan, state: Opportunity, abort: AbortController, nomination?: NominationFlight) {
    const { seat } = host;
    let deniedByPause = false;
    let startedModel = false;
    const match = (game?: GameDto) => {
      const view = game ?? current(seat)?.game;
      if (plan.voteId && view?.voting?.id === plan.voteId && paused(view)) {
        deniedByPause = true;
        return false;
      }
      if (plan.voteId && state.voteAttempt === 'review' && !startedModel && !beforeVoteCursor(view, seat.seat)) return false;
      return matches(seat, plan, game);
    };
    const id = randomUUID();
    let revision: string | undefined;
    const trackJournal = plan.task.kind !== 'nominate' && plan.task.kind !== 'vote';
    const currentRevision = () => !trackJournal || revision === undefined || seat.revision() === revision;
    let submitted = false;
    const startedAt = now();
    if (nomination && state.window?.nominationRound !== nomination.round) state.window = undefined;
    const window = state.window ??= { startedAt, deadlineAt: startedAt + timing.actionTurnDeadlineMs, nominationRound: nomination?.round };
    // Resuming a paused ballot uses the new voting clock, while its model budget still starts at the first offer.
    const deadlineAt = () => Math.min(window.deadlineAt, plan.deadlineAt ?? Infinity, state.optional?.hardDeadlineAt ?? Infinity);
    const adaptDeadline = options.adaptActionDeadline ?? (options.timing === undefined);
    const draft = new AbortController();
    const stopDraft = () => draft.abort();
    abort.signal.addEventListener('abort', stopDraft, { once: true });
    state.checkDraft = () => {
      if (now() >= deadlineAt() || !match() || !currentRevision()) draft.abort();
    };
    const common = { requestId: id, priority: forced(plan.task) ? 'mandatory' as const : 'optional' as const,
      signal: abort.signal, refresh: () => seat.refresh(), lookup: () => host.actions.lookup(id) };
    const result = await settled(id, seat, seat.turns.run({ ...common, signal: draft.signal, task: plan.task, deadlineAt: deadlineAt(),
      ...(adaptDeadline && { resolveThinkingDeadline(minimumMs: number) {
        window.deadlineAt = Math.max(window.deadlineAt, window.startedAt + minimumMs);
        return deadlineAt();
      } }),
      requestTask: plan.task.kind === 'vote' ? 'vote' : plan.task.kind === 'nominate' ? 'nomination' : 'ability',
      valid: () => !disposed && match() && currentRevision(),
      generate(snapshot, call) {
        const facts = seat.facts();
        // Authorized seat facts receive committed chat before its room notification.
        if (plan.voteId) state.consideredSpeechSeq = state.nomineeSpeechSeq;
        revision = facts.revision;
        if (state.optional) {
          state.optional.revision = revision;
          state.optional.phase = phaseKey(current(seat)!.game!);
        }
        const { self, information, actions, log } = facts;
        nomination?.beginAsk();
        startedModel = true;
        const request = seat.decide({ self, information, actions, log, ...snapshot.state }, plan.task, call);
        if (nomination) nomination.providerDone = request.then(() => {}, () => {});
        return request;
      },
      write: (answer, canPublish) => {
        submitted = true;
        return write(host, id, actionCommand(plan, answer as PlayerActionAnswer, id),
          game => match(game) && canPublish() && (!trackJournal || game.journalHead === seat.snapshot()?.game?.journalHead));
      },
    }));
    state.checkDraft = undefined;
    abort.signal.removeEventListener('abort', stopDraft);
    if (result === 'accepted') {
      state.window = undefined;
      if (plan.voteId) { state.acceptedVote = true; state.resume = false; }
      if (nomination && !submitted) state.lastSkip = { at: now(), pushTarget: seat.turns.read().state.strategy.push?.target ?? null };
      return;
    }
    if (nomination?.providerDone && result === 'cancelled') state.cancelledNominationRound = nomination.round;
    if (result === 'cancelled' && state.optional) state.optional.cancelled = true;
    if (deniedByPause) {
      state.resume = state.voteAttempt === 'initial' && !state.acceptedVote;
      return;
    }
    if (disposed || abort.signal.aborted || !forced(plan.task) || (plan.voteId && state.acceptedVote)) return;
    if (plan.voteId && !match()) return;
    state.needsDefault = true;
    await runDefault(host, plan.key, state, abort);
  }
  function opportunity(host: Host, key: string) {
    let state = host.opportunities.get(key);
    if (!state) { state = { tried: false, reviewed: false, acceptedVote: false }; host.opportunities.set(key, state); }
    return state;
  }
  function scheduleNomination(entries: Nomination[]) {
    if (activeNomination || !entries.length) return;
    // Polls may straddle a transition. Only the newest observed window can compete.
    const newest = entries.reduce((a, b) => b.game.dayNumber > a.game.dayNumber ||
      (b.game.dayNumber === a.game.dayNumber && b.game.nominations.length > a.game.nominations.length) ? b : a);
    const { dayNumber, nominations, phaseDeadline } = newest.game;
    const round = JSON.stringify([dayNumber, nominations.length]);
    const count = nominationRounds.get(round) ?? { asks: 0, usedFallback: false };
    const eligibleSeats = new Set(entries.filter(({game}) => game.dayNumber === dayNumber && game.nominations.length === nominations.length).map(({host}) => host.seat.seat));
    const limit = Math.min(timing.nominationMaxAsksPerRound, eligibleSeats.size);
    const fallback = !count.usedFallback && !nominations.length && phaseDeadline !== undefined &&
      now() < phaseDeadline && phaseDeadline - now() <= timing.nominationFallbackWindowMs;
    if (count.asks >= limit && !fallback) return;
    const candidates = entries.flatMap(entry => {
      const { game, host, plan } = entry;
      if (game.dayNumber !== dayNumber || game.nominations.length !== nominations.length ||
        (plan.deadlineAt !== undefined && plan.deadlineAt <= now())) return [];
      const state = opportunity(host, plan.key);
      if (state.active || !host.seat.turns.canStartOptional()) return [];
      if (state.window?.nominationRound === round && now() >= state.window.deadlineAt) return [];
      const push = host.seat.turns.read().state.strategy.push?.target;
      const legalPush = push !== undefined && plan.task.candidates.includes(push);
      const eligible = !state.tried || (state.lastSkip !== undefined && legalPush && push !== state.lastSkip.pushTarget)
        || (state.cancelledNominationRound !== undefined && state.cancelledNominationRound !== round);
      const extra = !eligible || count.asks >= limit;
      if (extra && (!fallback || (!eligible && !state.lastSkip))) return [];
      const priority = legalPush ? 0 : game.self?.role === 'undertaker' || mentionedOnDay.get(host.seat.seat) === dayNumber ? 1 : 2;
      return [{ host, plan, state, extra, priority }];
    });
    if (!candidates.length) return;
    // Exhaust ordinary opportunities before spending the day's single fallback.
    const ordinary = candidates.filter(candidate => !candidate.extra);
    const pool = ordinary.length ? ordinary : candidates;
    const priority = Math.min(...pool.map(candidate => candidate.priority));
    const peers = pool.filter(candidate => candidate.priority === priority);
    const { host, plan, state, extra } = peers[randomIndex(peers.length, random)]!;
    const abort = new AbortController();
    state.active = abort;
    const flight: NominationFlight = { round, beginAsk() {
      if (extra) count.usedFallback = true;
      else count.asks++;
      nominationRounds.set(round, count);
      state.tried = true;
      state.lastSkip = undefined;
      state.cancelledNominationRound = undefined;
    } };
    activeNomination = flight;
    track(runPlan(host, plan, state, abort, flight).finally(() => {
      state.active = undefined;
      // Seat settlement may precede an abort-ignoring provider's actual return.
      if (flight.providerDone) void flight.providerDone.then(() => { activeNomination = undefined; });
      else activeNomination = undefined;
    }));
  }
  function offer(host: Host, plan: ActionPlan) {
    const state = opportunity(host, plan.key);
    if (state.active) return;
    let localVote: PlayerActionAnswer | undefined;
    const shortcut = (game?: GameDto) => shortcutVoteAnswer(current(host.seat, game), plan);
    const qualification = voteQualification(plan.task);
    if (qualification !== state.qualification) state.needsDefault = false;
    if (state.needsDefault) {
      const abort = new AbortController();
      state.active = abort;
      track(runDefault(host, plan.key, state, abort).finally(() => { state.active = undefined; }));
      return;
    }
    if (plan.task.kind === 'vote') {
      if (!(state.retryLocalVote && state.qualification === qualification)) {
        if (state.tried && !state.resume) {
          if (state.reviewed) return;
          const justUnlocked = state.wasUnableToRaise && plan.task.canRaise;
          if (!justUnlocked && !beforeVoteCursor(current(host.seat)?.game, host.seat.seat)) return;
          if (state.qualification === qualification) {
            if (state.nomineeSpeechSeq === state.consideredSpeechSeq) return;
            state.consideredSpeechSeq = state.nomineeSpeechSeq;
            // A deterministic ballot cannot change its answer to a speech.
            if (shortcut()) return;
          }
          state.reviewed = true;
          state.window = undefined;
          state.voteAttempt = justUnlocked ? 'unlock' : 'review';
        } else state.voteAttempt = 'initial';
      }
      state.retryLocalVote = false;
      state.resume = false;
      state.qualification = qualification;
      state.wasUnableToRaise = !plan.task.canRaise;
      state.consideredSpeechSeq = state.nomineeSpeechSeq;
      localVote = shortcut();
      if (!localVote && !state.tried) {
        const voting = current(host.seat)?.game?.voting;
        if (voting) {
          const myIndex = voting.order.indexOf(host.seat.seat);
          const stepsAhead = myIndex >= 0 ? myIndex - voting.cursor : 0;
          const msUntilMyTurn = plan.deadlineAt !== undefined ? plan.deadlineAt - now() : 0;
          // 顺时针看票再落票：顺位靠后的 AI 等指针临近自己（2 席内或 10 秒内）再调模型，
          // 这样能真实看到前面已定格的举手票数，避免第 0 秒全员盲投。
          if (stepsAhead > 2 && msUntilMyTurn > 10_000) return;
        }
      }
    } else if (!forced(plan.task)) {
      const revision = host.seat.revision();
      const phase = phaseKey(current(host.seat)!.game!);
      const first = state.optional;
      if (first) {
        if (!first.cancelled || first.generation === 2 || !state.window || now() >= Math.min(first.hardDeadlineAt, state.window.deadlineAt)
          || (revision === first.revision && phase === first.phase)) return;
        first.generation = 2;
        first.cancelled = false;
      } else state.optional = { revision, phase, hardDeadlineAt: plan.deadlineAt ?? Infinity, generation: 1, cancelled: false };
    } else if (state.tried) return;
    state.tried = true;
    const abort = new AbortController();
    state.active = abort;
    let deniedByPause = false;
    const job = localVote ? runAnswer(host, plan, localVote, state, abort, game => {
      if (paused(game ?? current(host.seat)?.game)) {
        deniedByPause = true;
        state.resume = state.voteAttempt === 'initial' && !state.acceptedVote;
        return false;
      }
      return JSON.stringify(localVote) === JSON.stringify(shortcut(game));
    }).then(result => {
      if (result !== 'accepted' && !abort.signal.aborted && !deniedByPause) state.retryLocalVote = true;
    }) : runPlan(host, plan, state, abort);
    track(job.finally(() => { state.active = undefined; }));
  }
  function grimoire(host: Host, game: GameDto) {
    const grant = game.grimoire;
    if (!grant?.id || grant.actorSeat !== host.seat.seat || grant.state === 'awaiting' || (grant.state === 'viewing' && !grant.players)) return;
    const key = JSON.stringify(['grimoire', grant.id, grant.state]);
    const state = opportunity(host, key);
    if (state.active || state.tried) return;
    const valid = (g?: GameDto) => {
      const view = current(host.seat, g)?.game?.grimoire;
      return view?.id === grant.id && view?.actorSeat === host.seat.seat && view.state === grant.state && (view.state !== 'viewing' || !!view.players);
    };
    const id = randomUUID(), abort = new AbortController();
    const command: SeatActionCommand = { type: grant.state === 'ready' ? 'grimoire.open' : 'grimoire.finish', grantId: grant.id };
    const effect: SeatEffect = { requestId: id, priority: 'mandatory', deadlineAt: grant.deadline, signal: abort.signal,
      refresh: () => host.seat.refresh(), valid: () => !disposed && valid(), lookup: () => host.actions.lookup(id),
      write: canPublish => write(host, id, command, game => canPublish() && valid(game)) };
    state.active = abort;
    track(settled(id, host.seat, host.seat.turns.runEffect(effect)).then(result => { state.tried = result === 'accepted'; })
      .finally(() => { state.active = undefined; }));
  }
  function reconcilePending(reading: Set<string>) {
    for (const id of [...committing.keys(), ...delivery.pendingReceipts()]) {
      if (reading.has(id)) continue;
      reading.add(id);
      void reconcile(id).catch(() => report('AI 玩家回执等待下次核对')).finally(() => reading.delete(id));
    }
  }
  function observeDefense(event: ChatEvent) {
    if (event.roomId !== roomId || event.gameId !== gameId || event.channel !== 'public') return;
    for (const host of hosts) {
      if (!event.recipients.includes(host.seat.actor.id)) continue;
      const view = current(host.seat);
      const game = view?.game;
      if (!view || !game?.voting || game.phase !== 'day' || game.dayStage !== 'vote') continue;
      if (event.position && (event.position.phase !== 'day' || event.position.day !== game.dayNumber)) continue;
      const sender = view.room.members.find(member => member.accountId === event.entry.sender.accountId);
      if (sender?.seat !== game.voting.nominee) continue;
      const state = opportunity(host, 'vote-' + game.voting.id);
      state.nomineeSpeechSeq = Math.max(state.nomineeSpeechSeq ?? 0, event.entry.seq);
    }
  }
  async function tick() {
    reconcilePending(liveReceiptReads);
    const nominations: Nomination[] = [];
    await Promise.all(hosts.map(async host => {
      try {
        await host.seat.poll();
        const snapshot = current(host.seat);
        if (disposed) return;
        if (!snapshot?.game) {
          for (const state of host.opportunities.values()) state.active?.abort();
          return;
        }
        const { game } = snapshot;
        const ballot = game.voting && host.opportunities.get('vote-' + game.voting.id);
        if (ballot?.active && paused(game)) {
          ballot.active.abort();
          ballot.resume = ballot.voteAttempt === 'initial' && !ballot.acceptedVote;
        }
        for (const state of host.opportunities.values()) state.checkDraft?.();
        grimoire(host, game);
        for (const plan of planPlayerActions(snapshot, host.seat.diedToday(), now())) {
          if (plan.task.kind === 'nominate') nominations.push({ host, game, plan: { ...plan, task: plan.task } });
          else if (shouldOfferOptionalPlan(host, game, plan)) offer(host, plan);
        }
      } catch { if (!disposed) report('AI 玩家座位等待下次刷新'); }
    }));
    if (!disposed) {
      scheduleNomination(nominations);
      delivery.tick();
    }
  }
  return {
    tick() {
      if (disposed) return Promise.resolve();
      ticking ??= tick().finally(() => { ticking = undefined; });
      return ticking;
    },
    noteHumanTyping: delivery.noteHumanTyping,
    reconcile,
    dispose() {
      if (drain) return drain;
      disposed = true;
      for (const host of hosts) for (const state of host.opportunities.values()) state.active?.abort();
      const deliveryDrain = delivery.dispose();
      // Retirement can still recover if a previous live lookup never returns.
      const retiringReads = new Set<string>();
      const timer = setInterval(() => reconcilePending(retiringReads), 250);
      timer.unref();
      drain = Promise.allSettled([deliveryDrain, ...work, ticking]).then(results => {
        const errors = results.flatMap(row => row.status === 'rejected' ? [row.reason] : []);
        if (errors.length) throw new AggregateError(errors, 'AI player controller cleanup failed');
      }).finally(() => clearInterval(timer));
      return drain;
    },
  };
}
