import { randomUUID } from 'node:crypto';
import { detectVisibleRiskFlags, type PlayerActionAnswer, type PlayerActionTask, type PlayerContext } from '@ticktale/llm/player';
import type { GameDto, SnapshotDto } from '@ticktale/protocol';
import type { PlayerTiming } from './player-timing.js';
import { shortcutVoteAnswer, voteTask, type ActionPlan } from './room-ai-actions.js';
import { nominationKey } from './room-ai-channels.js';
import { playerScriptRoleIds } from './room-ai-player-reference.js';
import type { RoomActionSeat } from './room-ai-players.js';
import { createTurnAudit, type CancelReason, type TurnAudit, type TurnObserver } from './turn-audit.js';
import type { TurnReceipt } from './room-ai-turns.js';

type Ballot = Extract<PlayerActionTask, { kind: 'vote' }>;
type Active = SnapshotDto & { game: GameDto & { self: NonNullable<GameDto['self']> } };

export function withCourtRisks(context: PlayerContext, task: PlayerActionTask, snapshot: SnapshotDto, nearDeadline: boolean) {
  if (task.kind !== 'vote' && task.kind !== 'nominate') return task;
  const riskAlerts = detectVisibleRiskFlags(context, task, playerScriptRoleIds(snapshot), nearDeadline);
  return riskAlerts.length ? { ...task, riskAlerts } : task;
}

/** Eligibility is absolute. A previous nomination cannot override a newly disclosed lethal risk. */
export function safeShortcut(seat: RoomActionSeat, snapshot: SnapshotDto | undefined, plan: ActionPlan, lateNomination: boolean, timing?: PlayerTiming) {
  const answer = shortcutVoteAnswer(snapshot, plan, timing);
  if (!snapshot || answer?.kind !== 'vote' || plan.task.kind !== 'vote' || !plan.task.canRaise
    || (!answer.raised && plan.task.nominee === seat.seat)) return answer;
  const context = { ...seat.facts(), ...seat.turns.read().state };
  if (!detectVisibleRiskFlags(context, plan.task, playerScriptRoleIds(snapshot), lateNomination).length) return answer;
}

function latestDefense(context: PlayerContext, nominee: number) {
  return context.currentCourtSpeeches?.findLast(entry => entry.from === nominee)?.id;
}

interface Draft {
  audit?: TurnAudit;
  key: string;
  abort: AbortController;
  task: Ballot;
  defenseId?: string;
  risks: readonly string[];
  release(): void;
  ballot?: ActionPlan;
  result: Promise<'accepted' | 'discarded' | 'cancelled'>;
}

type Effect = TurnReceipt | 'unknown' | 'rejected';

/**
 * Keep the parsed answer and uncommitted strategy in the existing seat coordinator.
 * Its prepare barrier opens only for a matching, writable, authoritative ballot.
 */
export function createVotePrefetchController(timing: PlayerTiming, now: () => number, trace?: TurnObserver) {
  const drafts = new Map<number, Draft>();
  const attempts = new Map<number, string>();
  const starts = new Map<number, {
    key: string; at: number;
    scan?: { revision: string; defenseId?: string; risks: readonly string[] };
  }>();

  function cancel(seat: number, reason: CancelReason = 'phase_changed') {
    const draft = drafts.get(seat);
    drafts.delete(seat);
    draft?.audit?.cancel(reason);
    draft?.abort.abort(reason);
  }

  function update(seat: RoomActionSeat, snapshot: Active | undefined, io: {
    current(): Active | undefined;
    matches(plan: ActionPlan, game?: GameDto): boolean;
    lookup(id: string): Promise<Effect>;
    write(id: string, plan: ActionPlan, answer: PlayerActionAnswer, valid: (game: GameDto) => boolean): Promise<Effect>;
    settle(id: string, observation: Promise<'accepted' | 'discarded' | 'unknown'>): Draft['result'];
    track(work: Promise<void>): void;
  }, lateNomination: boolean) {
    const game = snapshot?.game;
    const key = game && nominationKey(game);
    const old = drafts.get(seat.seat);
    if (old && (!game || !key || key !== old.key || game.phase !== 'day' ||
      (game.dayStage !== 'debate' && game.dayStage !== 'vote') || game.pendingDeclaration || game.pendingDeclarationReview ||
      (game.dayStage === 'vote' && (!game.voting || game.voting.writePaused ||
        game.voting.order.indexOf(seat.seat) < game.voting.cursor)))) {
      const vote = game?.voting;
      cancel(seat.seat, vote && vote.order.indexOf(seat.seat) < vote.cursor ? 'cursor_passed' : 'phase_changed');
    }

    if (!snapshot || !game || !key || game.phase !== 'day' || game.dayStage !== 'debate' || !game.pendingNomination ||
      !game.phaseDeadline || game.phaseDeadline <= now() || game.pendingDeclaration || game.pendingDeclarationReview ||
      attempts.get(seat.seat) === key) return;
    const { nominee } = game.pendingNomination;
    const order = game.players.map(player => player.seat).sort((a, b) => a - b);
    const position = (order.indexOf(seat.seat) - order.indexOf(nominee) - 1 + order.length) % order.length;
    if (position >= timing.votePrefetchSeats) return;
    if (starts.get(seat.seat)?.key !== key) starts.set(seat.seat, { key, at: now() });
    if (!seat.turns.canStartOptional()) return;
    const task = voteTask(game, game.pendingNomination);
    if (!task.canRaise || task.maxVotes === 0) return;
    const shortcut = shortcutVoteAnswer(snapshot, { key, task }, timing);
    if (shortcut?.kind === 'vote' && !shortcut.raised && task.nominee === seat.seat) return;
    const start = starts.get(seat.seat)!;
    const revision = seat.revision();
    if (start.scan?.revision !== revision) {
      const context = { ...seat.facts(), ...seat.turns.read().state };
      start.scan = { revision, defenseId: latestDefense(context, nominee),
        risks: detectVisibleRiskFlags(context, task, playerScriptRoleIds(snapshot), lateNomination) };
    }
    const { risks, defenseId } = start.scan;
    if (shortcut && !risks.length) return;
    const nearDeadline = game.phaseDeadline - now() <= timing.votePrefetchLeadMs;
    if (!defenseId && !nearDeadline && (!risks.length || now() - start.at < 6_000)) return;
    const id = randomUUID();
    const abort = new AbortController();
    let release!: () => void;
    const gate = new Promise<void>(resolve => { release = resolve; });
    const deadlineAt = game.phaseDeadline + (position + 1) * (snapshot.setup.times?.vote ?? 5) * 1000;
    const audit = createTurnAudit({ requestId: id, seat: seat.seat, day: game.dayNumber, stage: 'debate',
      task: { ...task, prefetched: true }, orderIndex: position, now, trace });
    const draft: Draft = { key, task, audit, abort, release, risks, defenseId, result: Promise.resolve('discarded') };
    attempts.set(seat.seat, key);
    drafts.set(seat.seat, draft);
    const valid = (view?: GameDto) => {
      const active = view ?? io.current()?.game;
      if (!active || nominationKey(active) !== key || active.phase !== 'day' || active.pendingDeclaration ||
        active.pendingDeclarationReview || active.voting?.writePaused) return false;
      if (draft.ballot) return io.matches(draft.ballot, view);
      return active.dayStage === 'debate' || active.dayStage === 'vote';
    };
    const observation = seat.turns.run({
      audit, requestId: id, requestTask: 'vote', priority: 'optional', task, deadlineAt, signal: abort.signal,
      refresh: () => seat.refresh(), valid: () => valid(), lookup: () => io.lookup(id),
      generate(state, call) {
        const { revision: _, ...facts } = seat.facts();
        const current = { ...facts, ...state.state };
        draft.defenseId = latestDefense(current, nominee);
        const visible = withCourtRisks(current, { ...task, prefetched: true }, snapshot, lateNomination) as Ballot;
        draft.risks = visible.riskAlerts ?? [];
        audit?.task(visible);
        return seat.decide(current, visible, call);
      },
      async prepare(_, signal) {
        if (signal.aborted) return;
        signal.addEventListener('abort', release, { once: true });
        try { await gate; } finally { signal.removeEventListener('abort', release); }
      },
      write: (answer, canPublish) => io.write(id, draft.ballot!, answer as PlayerActionAnswer,
        view => canPublish() && valid(view)),
    });
    draft.result = io.settle(id, observation);
    io.track(draft.result.then(() => {
      if (drafts.get(seat.seat) === draft) drafts.delete(seat.seat);
    }));
  }

  function consume(seat: RoomActionSeat, snapshot: Active, plan: ActionPlan, lateNomination: boolean) {
    const draft = drafts.get(seat.seat);
    const vote = snapshot.game.voting;
    if (!draft || draft.ballot || !vote || plan.task.kind !== 'vote') return;
    const context = { ...seat.facts(), ...seat.turns.read().state };
    const risks = detectVisibleRiskFlags(context, plan.task, playerScriptRoleIds(snapshot), lateNomination);
    if (nominationKey(snapshot.game) !== draft.key || JSON.stringify(draft.task) !== JSON.stringify(plan.task) ||
      risks.some(risk => !draft.risks.includes(risk))) {
      cancel(seat.seat, 'prefetch_superseded');
      return;
    }
    const changed = draft.defenseId !== latestDefense(context, vote.nominee);
    const review = changed && vote.order.indexOf(seat.seat) > vote.cursor && (plan.deadlineAt ?? 0) - now() >= 7_000;
    draft.ballot = plan;
    draft.release();
    return { abort: draft.abort, result: draft.result, review };
  }

  return { update, consume, cancel, dispose() { for (const seat of drafts.keys()) cancel(seat, 'disposed'); } };
}
