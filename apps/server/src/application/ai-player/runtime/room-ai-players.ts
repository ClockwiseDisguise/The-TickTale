import { randomUUID } from 'node:crypto';
import type { Application, BoundSeatActions, ChatEvent, SeatActionCommand } from '@ticktale/communication';
import type { LlmPlayer, PlayerActionAnswer, PlayerActionTask } from '@ticktale/llm/player';
import type { GameDto, SnapshotDto } from '@ticktale/protocol';
import { playerTiming } from './player-timing.js';
import { challengeOnBlock, openNominationPriority, type NominationCase } from './nomination-gate.js';
import { actionCommand, defaultAnswer, planPlayerActions, type ActionPlan } from './room-ai-actions.js';
import { createRoomAiDelivery, type RoomSpeechSeat } from './room-ai-delivery.js';
import { phaseKey, running } from './room-ai-player-reference.js';
import type { SeatEffect } from './room-ai-turns.js';
import { createVotePrefetchController, safeShortcut, withCourtRisks } from './vote-prefetch.js';
import { createTurnAudit, type TurnObserver } from './turn-audit.js';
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
  onDecisionTrace?: TurnObserver;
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
  reviewDefense?: boolean;
  checkTally?: boolean;
  // The opportunity key already scopes this accepted skip to its game day.
  lastSkip?: { onBlock: number | null; pushTarget: number | null; conflicts: string[] };
  nominationCase?: { key: string; value?: NominationCase };
  retriedFallback?: boolean;
  cancelledNominationRound?: string;
  active?: AbortController;
  checkDraft?(): void;
}
interface Host {
  seat: RoomActionSeat;
  actions: BoundSeatActions;
  opportunities: Map<string, Opportunity>;
  lateNomination?: boolean;
}
type Nomination = { host: Host; game: GameDto; plan: ActionPlan & { task: Extract<PlayerActionTask, { kind: 'nominate' }> } };
interface NominationFlight {
  round: string;
  fallback: boolean;
  beginAsk(): void;
  accepted(submitted: boolean): void;
  advance?: boolean;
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
  // An early fallback can reserve two asks in a short round. Only the last third
  // of the actual nomination window signals a risk of running out of time.
  function nearNominationEnd(view: SnapshotDto) {
    const remaining = (view.game?.phaseDeadline ?? Infinity) - now();
    const windowMs = Math.min(timing.nominationFallbackWindowMs, (view.setup.times?.nomination ?? Infinity) * 1000 / 3);
    return remaining > 0 && remaining <= windowMs;
  }
  const prefetch = createVotePrefetchController(timing, now, options.onDecisionTrace);
  const delivery = createRoomAiDelivery({ ...options, isNominationActive: () => activeNomination !== undefined, application: {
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
  function current(seat: RoomActionSeat, game?: GameDto) {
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
  function auditPlan(seat: RoomActionSeat, requestId: string, plan: ActionPlan, route: 'model' | 'shortcut' | 'fallback') {
    if (!options.onDecisionTrace) return;
    const game = current(seat)?.game;
    if (!game) return;
    return createTurnAudit({ requestId, seat: seat.seat, day: game.dayNumber,
      stage: game.phase === 'day' ? game.dayStage : 'night', task: plan.task, now,
      orderIndex: game.voting?.order.indexOf(seat.seat), route, trace: options.onDecisionTrace });
  }
  async function runAnswer(host: Host, plan: ActionPlan, answer: PlayerActionAnswer, state: Opportunity, abort: AbortController,
    stillApplies?: (game?: GameDto) => boolean) {
    const { seat } = host;
    const id = randomUUID();
    const valid = (game?: GameDto) => !disposed && (!stillApplies || stillApplies(game)) && matches(seat, plan, game);
    const audit = auditPlan(seat, id, plan, stillApplies ? 'shortcut' : 'fallback');
    audit?.answer(answer);
    const effect: SeatEffect = { audit, requestId: id, signal: abort.signal, priority: 'mandatory', deadlineAt: plan.deadlineAt,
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
    const audit = auditPlan(seat, id, plan, 'model');
    const draft = new AbortController();
    const stopDraft = () => draft.abort(abort.signal.reason);
    abort.signal.addEventListener('abort', stopDraft, { once: true });
    state.checkDraft = () => {
      if (now() < deadlineAt() && match() && currentRevision()) return;
      const vote = plan.voteId && current(seat)?.game.voting;
      if (now() >= deadlineAt()) audit?.cancel('deadline_exceeded');
      else if (vote && vote.order.indexOf(seat.seat) < vote.cursor) audit?.cancel('cursor_passed');
      draft.abort();
    };
    const common = { requestId: id, priority: forced(plan.task) ? 'mandatory' as const : 'optional' as const,
      signal: abort.signal, refresh: () => seat.refresh(), lookup: () => host.actions.lookup(id) };
    const result = await settled(id, seat, seat.turns.run({ ...common, audit, signal: draft.signal, task: plan.task, deadlineAt: deadlineAt(),
      ...(adaptDeadline && { resolveThinkingDeadline(minimumMs: number) {
        window.deadlineAt = Math.max(window.deadlineAt, window.startedAt + minimumMs);
        return deadlineAt();
      } }),
      requestTask: plan.task.kind === 'vote' ? 'vote' : plan.task.kind === 'nominate' ? 'nomination' : 'ability',
      valid: () => !disposed && match() && currentRevision(),
      generate(snapshot, call) {
        const { revision: _revision, ...facts } = seat.facts();
        // Authorized seat facts receive committed chat before its room notification.
        if (plan.voteId) state.consideredSpeechSeq = state.nomineeSpeechSeq;
        revision = _revision;
        if (state.optional) {
          state.optional.revision = revision;
          state.optional.phase = phaseKey(current(seat)!.game!);
        }
        nomination?.beginAsk();
        startedModel = true;
        const context = { ...facts, ...snapshot.state };
        const view = current(seat)!;
        const task = plan.task.kind === 'nominate' && nomination?.fallback
          ? { ...plan.task, nominationFallback: true } : plan.task;
        const nearDeadline = task.kind === 'nominate' ? nearNominationEnd(view) : !!host.lateNomination;
        const visible = withCourtRisks(context, task, view, nearDeadline);
        audit?.task(visible);
        const request = seat.decide(context, visible, call);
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
      nomination?.accepted(submitted);
      return;
    }
    if (nomination && startedModel) {
      state.cancelledNominationRound = nomination.round;
      state.window = undefined;
      nomination.advance = !submitted && !disposed && !abort.signal.aborted && match();
    }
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
    if (disposed || activeNomination || !entries.length) return;
    // Polls may straddle a transition. Only the newest observed window can compete.
    const newest = entries.reduce((a, b) => b.game.dayNumber > a.game.dayNumber ||
      (b.game.dayNumber === a.game.dayNumber && b.game.nominations.length > a.game.nominations.length) ? b : a);
    const { dayNumber, nominations, phaseDeadline } = newest.game;
    const onBlock = newest.game.pendingExecution ?? null;
    const round = JSON.stringify([dayNumber, nominations.length, onBlock]);
    const count = nominationRounds.get(round) ?? { asks: 0, usedFallback: false };
    const remaining = (phaseDeadline ?? Infinity) - now();
    const fallback = onBlock === null && !nominations.length && remaining > 0
      && remaining <= timing.nominationFallbackWindowMs && (!count.usedFallback || count.asks < 2);
    const limit = onBlock === null ? timing.nominationMaxAsksPerRound : Infinity;
    if (remaining <= 0 || (count.asks >= limit && !fallback)) return;
    const candidates = entries.flatMap(entry => {
      const { game, host, plan } = entry;
      if (game.dayNumber !== dayNumber || game.nominations.length !== nominations.length ||
        (game.pendingExecution ?? null) !== onBlock || (plan.deadlineAt !== undefined && plan.deadlineAt <= now())) return [];
      const state = opportunity(host, plan.key);
      if (state.active || !host.seat.turns.canStartOptional()) return [];
      if (state.window?.nominationRound === round && now() >= state.window.deadlineAt) return [];
      const push = host.seat.turns.read().state.strategy.push;
      const legalPush = push?.day === dayNumber && push.target !== onBlock && plan.task.candidates.includes(push.target)
        && game.players.some(row => row.seat === push.target && row.alive) ? push : undefined;
      const skip = state.lastSkip;
      let eligible = !state.tried || (state.cancelledNominationRound !== undefined && state.cancelledNominationRound !== round);
      let priority: number;
      let conflicts: string[] = [];
      if (onBlock === null) {
        eligible ||= !!skip && (skip.onBlock !== null || (!!legalPush && legalPush.target !== skip.pushTarget));
        priority = openNominationPriority(game.self?.role, mentionedOnDay.get(host.seat.seat) === dayNumber, legalPush);
      } else {
        // Projecting a long history on every idle tick would be wasteful. Reopen a skipped
        // challenge only when the block changes or a new public conflict involves this seat.
        const key = JSON.stringify([host.seat.revision(), onBlock, legalPush?.target, plan.task.candidates]);
        if (state.nominationCase?.key !== key) {
          const script = host.seat.snapshot()?.setup.script?.roles ?? [];
          state.nominationCase = { key, value: challengeOnBlock(host.seat.facts(), onBlock, plan.task.candidates, script, legalPush) };
        }
        if (!state.nominationCase.value) return [];
        ({ priority, conflicts } = state.nominationCase.value);
        eligible ||= !!skip && (skip.onBlock !== onBlock || conflicts.some(id => !skip.conflicts.includes(id)));
      }
      if (!eligible && (!fallback || state.retriedFallback || (!skip && !state.cancelledNominationRound))) return [];
      return [{ host, plan, state, retry: !eligible, priority, conflicts }];
    });
    if (!candidates.length) return;
    // Give unasked seats the first chance, including when a previous provider timed out.
    const ordinary = candidates.filter(candidate => !candidate.retry);
    const pool = ordinary.length ? ordinary : candidates;
    const priority = Math.min(...pool.map(candidate => candidate.priority));
    const peers = pool.filter(candidate => candidate.priority === priority);
    const { host, plan, state, retry, conflicts } = peers[randomIndex(peers.length, random)]!;
    const abort = new AbortController();
    state.active = abort;
    const flight: NominationFlight = {
      round, fallback,
      beginAsk() {
        state.tried = true;
        if (retry) state.retriedFallback = true;
        state.lastSkip = undefined;
        state.cancelledNominationRound = undefined;
      },
      accepted(submitted) {
        if (retry || count.asks >= limit) count.usedFallback = true;
        count.asks++;
        nominationRounds.set(round, count);
        if (!submitted) {
          state.retriedFallback = false;
          state.lastSkip = { onBlock, conflicts, pushTarget: host.seat.turns.read().state.strategy.push?.target ?? null };
        }
      },
    };
    activeNomination = flight;
    // Leave enough time to ask another seat even if the first late attempt hangs.
    const timedPlan = fallback && count.asks === 0 ? { ...plan, deadlineAt: now() + Math.floor(remaining / 2) } : plan;
    track(runPlan(host, timedPlan, state, abort, flight).finally(() => {
      state.active = undefined;
      if (flight.advance && !nominations.length) {
        activeNomination = undefined;
        scheduleNomination(entries);
      } else if (flight.providerDone) {
        // A phase cancellation still holds the physical slot until the old request ends.
        void flight.providerDone.then(() => { activeNomination = undefined; });
      } else activeNomination = undefined;
    }));
  }
  function offer(host: Host, plan: ActionPlan) {
    const state = opportunity(host, plan.key);
    if (state.active) return;
    let localVote: PlayerActionAnswer | undefined;
    const shortcut = (game?: GameDto) => safeShortcut(host.seat, current(host.seat, game), plan, !!host.lateNomination, timing);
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
            // Later seats start together. Reconsider once if the public hands now put the outcome within one vote.
            const tally = current(host.seat)?.game?.voting;
            let pivotal = false;
            if (state.checkTally && tally && tally.visibility !== 'blind' && tally.cursor > 0 &&
              tally.order.indexOf(host.seat.seat) - tally.cursor <= 2) {
              state.checkTally = false;
              const court = host.seat.facts().dayCourt;
              const yes = court?.active?.confirmedYesVotes;
              pivotal = !!court && yes !== undefined && yes >= court.votesNeededToLead - 2 &&
                yes <= court.votesNeededToLead && (plan.deadlineAt ?? 0) - now() >= 7_000;
            }
            if (!pivotal && !state.reviewDefense && state.nomineeSpeechSeq === state.consideredSpeechSeq) return;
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
      if (!state.tried && !localVote) {
        const view = current(host.seat)!;
        const cached = prefetch.consume(host.seat, view, plan, !!host.lateNomination);
        if (cached) {
          state.active = cached.abort;
          track(cached.result.then(result => {
            state.active = undefined;
            if (result === 'accepted') {
              state.tried = state.acceptedVote = true;
              state.reviewDefense = cached.review;
            } else if (!disposed && matches(host.seat, plan)) {
              // An interrupted or invalid prefetch never spends the seat's live opportunity.
              offer(host, plan);
            }
          }));
          return;
        }
        state.checkTally = (view.game?.voting?.order.indexOf(host.seat.seat) ?? -1) >= timing.votePrefetchSeats;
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
          prefetch.cancel(host.seat.seat);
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
        if (game.dayStage === 'nominations') {
          host.lateNomination = nearNominationEnd(snapshot);
        } else if (game.dayStage === 'chat' || game.phase !== 'day') host.lateNomination = false;
        prefetch.update(host.seat, snapshot, {
          current: () => current(host.seat), matches: (plan, live) => matches(host.seat, plan, live),
          lookup: id => host.actions.lookup(id),
          write: (id, plan, answer, valid) => write(host, id, actionCommand(plan, answer, id), valid),
          settle: (id, observation) => settled(id, host.seat, observation), track,
        }, !!host.lateNomination);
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
      for (const host of hosts) for (const state of host.opportunities.values()) state.active?.abort('disposed');
      prefetch.dispose();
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
