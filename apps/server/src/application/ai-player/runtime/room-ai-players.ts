import { randomUUID } from 'node:crypto';
import type { Application, BoundSeatActions, SeatActionCommand } from '@ticktale/communication';
import type { LlmPlayer, PlayerActionAnswer, PlayerActionTask } from '@ticktale/llm/player';
import type { GameDto, SnapshotDto } from '@ticktale/protocol';
import { actionCommand, defaultAnswer, planPlayerActions, type ActionPlan } from './room-ai-actions.js';
import { createRoomAiDelivery, type RoomSpeechSeat } from './room-ai-delivery.js';
import { phaseKey, running } from './room-ai-player-reference.js';
import type { SeatEffect } from './room-ai-turns.js';

export interface RoomActionSeat extends RoomSpeechSeat {
  readonly seat: number;
  revision(): string;
  readonly decide: LlmPlayer['decide'];
  poll(): Promise<void>;
  publicCursor(): string | undefined;
  diedToday(): boolean;
}
type DeliveryOptions = Parameters<typeof createRoomAiDelivery>[0];
export interface RoomAiPlayersOptions extends Omit<DeliveryOptions, 'application' | 'seats'> {
  application: DeliveryOptions['application'] & Pick<Application, 'bindSeatActions'>;
  seats: ReadonlyMap<string, RoomActionSeat>;
  onFailure?(message: string): void;
}

interface Opportunity {
  tried: boolean;
  reviewed: boolean;
  acceptedVote: boolean;
  voteAttempt?: 'initial' | 'review';
  resume?: boolean;
  optional?: {
    revision: string;
    phase: string;
    deadlineAt: number;
    generation: 1 | 2;
    cancelled: boolean;
  };
  needsDefault?: boolean;
  cursor?: string;
  qualification?: string;
  active?: AbortController;
  checkDraft?(): void;
}
interface Host {
  seat: RoomActionSeat;
  actions: BoundSeatActions;
  opportunities: Map<string, Opportunity>;
}
const forced = (task: PlayerActionTask) => task.kind === 'ability' ? task.allowSkip === false : task.kind !== 'nominate';
const paused = (game: GameDto | null | undefined) => !!(game?.voting?.writePaused || game?.pendingDeclaration || game?.pendingDeclarationReview);

export function createRoomAiPlayers(options: RoomAiPlayersOptions) {
  const { roomId, gameId, now = Date.now } = options;
  const delivery = createRoomAiDelivery(options);
  const hosts: Host[] = [...options.seats.values()].map(seat => ({ seat, opportunities: new Map(),
    actions: options.application.bindSeatActions(seat.actor, roomId, gameId, seat.seat) }));
  const work = new Set<Promise<void>>();
  const committing = new Map<string, RoomActionSeat>();
  const liveReceiptReads = new Set<string>();
  let disposed = false;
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
  async function runDefault(host: Host, key: string, state: Opportunity, abort: AbortController) {
    const { seat } = host;
    await seat.refresh();
    const plan = planPlayerActions(current(seat), seat.diedToday(), now()).find(candidate => candidate.key === key);
    if (!plan || disposed || abort.signal.aborted) return;
    const answer = defaultAnswer(plan.task);
    if (!answer) return;
    const id = randomUUID();
    const valid = (game?: GameDto) => !disposed && matches(seat, plan, game);
    const effect: SeatEffect = { requestId: id, signal: abort.signal, priority: 'mandatory', deadlineAt: plan.deadlineAt,
      refresh: () => seat.refresh(), valid: () => valid(), lookup: () => host.actions.lookup(id),
      write: canPublish => write(host, id, actionCommand(plan, answer, id), game => canPublish() && valid(game)) };
    if (await settled(id, seat, seat.turns.runEffect(effect)) === 'accepted') {
      state.needsDefault = false;
      if (plan.voteId) { state.acceptedVote = true; state.resume = false; }
    }
  }
  async function runPlan(host: Host, plan: ActionPlan, state: Opportunity, abort: AbortController) {
    const { seat } = host;
    let deniedByPause = false;
    const match = (game?: GameDto) => {
      const view = game ?? current(seat)?.game;
      if (plan.voteId && view?.voting?.id === plan.voteId && paused(view)) {
        deniedByPause = true;
        return false;
      }
      return matches(seat, plan, game);
    };
    const id = randomUUID();
    let revision: string | undefined;
    const deadlineAt = Math.min(plan.deadlineAt ?? Infinity, state.optional?.deadlineAt ?? now() + 30_000);
    const draft = new AbortController();
    const stopDraft = () => draft.abort();
    abort.signal.addEventListener('abort', stopDraft, { once: true });
    state.checkDraft = () => {
      if (now() >= deadlineAt || !match() || (revision !== undefined && revision !== seat.revision())) draft.abort();
    };
    const common = { requestId: id, priority: forced(plan.task) ? 'mandatory' as const : 'optional' as const,
      signal: abort.signal, refresh: () => seat.refresh(), lookup: () => host.actions.lookup(id) };
    const result = await settled(id, seat, seat.turns.run({ ...common, signal: draft.signal, task: plan.task, deadlineAt,
      requestTask: plan.task.kind === 'vote' ? 'vote' : plan.task.kind === 'nominate' ? 'nomination' : 'ability',
      valid: () => !disposed && match() && (revision === undefined || seat.revision() === revision),
      generate(snapshot, call) {
        const facts = seat.facts();
        revision = facts.revision;
        if (state.optional) {
          state.optional.revision = revision;
          state.optional.phase = phaseKey(current(seat)!.game!);
        }
        const { self, information, actions, log } = facts;
        return seat.decide({ self, information, actions, log, ...snapshot.state }, plan.task, call);
      },
      write: (answer, canPublish) => write(host, id, actionCommand(plan, answer as PlayerActionAnswer, id),
        game => match(game) && canPublish() && game.journalHead === seat.snapshot()?.game?.journalHead),
    }));
    state.checkDraft = undefined;
    abort.signal.removeEventListener('abort', stopDraft);
    if (result === 'accepted') {
      if (plan.voteId) { state.acceptedVote = true; state.resume = false; }
      return;
    }
    if (result === 'cancelled' && state.optional) state.optional.cancelled = true;
    if (deniedByPause) {
      state.resume = state.voteAttempt === 'initial' && !state.acceptedVote;
      return;
    }
    if (disposed || abort.signal.aborted || !forced(plan.task) || (plan.voteId && state.acceptedVote)) return;
    state.needsDefault = true;
    await runDefault(host, plan.key, state, abort);
  }
  function opportunity(host: Host, key: string) {
    let state = host.opportunities.get(key);
    if (!state) { state = { tried: false, reviewed: false, acceptedVote: false }; host.opportunities.set(key, state); }
    return state;
  }
  function offer(host: Host, plan: ActionPlan) {
    const state = opportunity(host, plan.key);
    if (state.active) return;
    if (state.needsDefault) {
      const abort = new AbortController();
      state.active = abort;
      track(runDefault(host, plan.key, state, abort).finally(() => { state.active = undefined; }));
      return;
    }
    if (plan.task.kind === 'vote') {
      const cursor = host.seat.publicCursor();
      const qualification = JSON.stringify([plan.task.canRaise, plan.task.deadVoteAvailable, plan.task.isDead]);
      if (state.tried && !state.resume) {
        if (state.reviewed || (state.cursor === cursor && state.qualification === qualification)) return;
        state.reviewed = true;
        state.voteAttempt = 'review';
      } else state.voteAttempt = 'initial';
      state.resume = false;
      state.cursor = cursor;
      state.qualification = qualification;
    } else if (!forced(plan.task)) {
      const revision = host.seat.revision();
      const phase = phaseKey(current(host.seat)!.game!);
      const first = state.optional;
      if (first) {
        if (!first.cancelled || first.generation === 2 || now() >= first.deadlineAt
          || (revision === first.revision && phase === first.phase)) return;
        first.generation = 2;
        first.cancelled = false;
      } else state.optional = { revision, phase, deadlineAt: Math.min(plan.deadlineAt ?? Infinity, now() + 30_000),
        generation: 1, cancelled: false };
    } else if (state.tried) return;
    state.tried = true;
    const abort = new AbortController();
    state.active = abort;
    track(runPlan(host, plan, state, abort).finally(() => { state.active = undefined; }));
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
  async function tick() {
    reconcilePending(liveReceiptReads);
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
        for (const plan of planPlayerActions(snapshot, host.seat.diedToday(), now())) offer(host, plan);
      } catch { if (!disposed) report('AI 玩家座位等待下次刷新'); }
    }));
    if (!disposed) delivery.tick();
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
