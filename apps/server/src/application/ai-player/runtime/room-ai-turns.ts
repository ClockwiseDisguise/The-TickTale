/**
 * One instance owns one game seat. Waiting, generating and prepared drafts are
 * preemptible. From the final refreshed validation through external acceptance and
 * state commit the owner is exclusive. Never revalidate facts after acceptance:
 * an operation can publish its own fact before its acceptance promise settles.
 * Unknown writes keep ownership until a receipt or definitive rejection arrives.
 */
import type { LlmExecutionStatus } from '@ticktale/accounts';
import type { SeatChatRoute } from '@ticktale/communication';
import {
  parseTurnOutput, type PlayerActionAnswer, type PlayerCallOptions, type PlayerRequestTask,
  type PlayerState, type PlayerStatePatch, type PlayerTask, type PlayerTurnResult, type SpeechAnswer, type StateScope,
} from '@ticktale/llm/player';
import type { TurnAudit } from './turn-audit.js';
import { createSeatStateStore, type SeatStateSnapshot } from './room-ai-state.js';

type Answer = SpeechAnswer | PlayerActionAnswer;
export interface TurnReceipt {
  readonly gameId: string;
  readonly playerId: string;
  readonly operationId: string;
  readonly accepted: true;
  readonly channel?: SeatChatRoute['channel'];
  readonly peerAccountId?: string;
  readonly entryId?: string;
  readonly seq?: number;
}
type Effect = TurnReceipt | 'rejected' | 'unknown';
type Outcome = 'accepted' | 'discarded' | 'unknown';
type Settlement = 'accepted' | 'discarded' | 'cancelled';
const priority = { optional: 0, defense: 1, mandatory: 2 } as const;

export interface SeatTurn {
  readonly audit?: TurnAudit;
  readonly requestId: string;
  readonly requestTask: PlayerRequestTask;
  readonly priority: keyof typeof priority;
  readonly task: PlayerTask;
  readonly chat?: SeatChatRoute;
  readonly deadlineAt?: number;
  resolveThinkingDeadline?(minimumMs: number): number;
  readonly signal?: AbortSignal;
  refresh(): Promise<void>;
  valid(): boolean;
  generate(snapshot: SeatStateSnapshot, call: PlayerCallOptions): Promise<PlayerTurnResult<Answer>>;
  /** Optional delivery delay before the commit boundary, still preemptible. */
  prepare?(answer: Answer, signal: AbortSignal): Promise<void>;
  write(answer: Answer, canPublish: () => boolean): Promise<Effect>;
  /** 'rejected' must be definitive. An inconclusive absence returns 'unknown'. */
  lookup(): Promise<Effect>;
}

export interface SeatEffect extends Pick<SeatTurn, 'audit' | 'requestId' | 'priority' | 'deadlineAt' | 'signal' | 'refresh' | 'valid' | 'lookup'> {
  write(canPublish: () => boolean): Promise<Effect>;
}

interface Job {
  turn: SeatTurn | SeatEffect;
  deadlineAt?: number;
  setDeadline(deadlineAt: number): void;
  controller: AbortController;
  phase: 'queued' | 'draft' | 'committing' | 'unknown' | 'delivering' | 'done';
  patch?: PlayerStatePatch;
  revision: number;
  settle(outcome: Outcome): void;
  settleFinal(outcome: Settlement): void;
  cleanup(): void;
}

export function createSeatTurns(options: {
  gameId: string; playerId: string; scope: StateScope; initialState: PlayerState; now?: () => number;
  day?: () => number;
  onSettlement?: (requestId: string, status: LlmExecutionStatus, evidence?: unknown) => void;
}) {
  const { gameId, playerId, now = Date.now } = options;
  const scope = structuredClone(options.scope);
  const store = createSeatStateStore(options.initialState, scope);
  const results = new Map<string, { observed: Promise<Outcome>; final: Promise<Settlement> }>();
  const queue: Job[] = [];
  let owner: Job | undefined;
  let disposed = false;

  function eligible(job: Job) {
    const { turn } = job;
    return owner === job && !disposed && !job.controller.signal.aborted
      && (job.deadlineAt === undefined || now() < job.deadlineAt) && turn.valid();
  }
  function pump() {
    if (disposed || owner) return;
    owner = queue.shift();
    if (owner) void execute(owner);
  }
  function finish(job: Job, outcome: Settlement, status?: LlmExecutionStatus, evidence?: unknown) {
    if (job.phase === 'done') return;
    if (outcome === 'accepted' && 'generate' in job.turn) store.commit(job.turn.requestId, job.revision, job.patch!);
    const execution = status ?? (outcome === 'cancelled'
      ? job.deadlineAt !== undefined && now() >= job.deadlineAt ? 'expired' : 'cancelled'
      : 'unknown');
    try { options.onSettlement?.(job.turn.requestId, execution, evidence); } catch { /* Observation cannot affect settlement. */ }
    job.phase = 'done';
    const audit = job.turn.audit;
    if (audit) {
      if (disposed) audit.cancel('disposed');
      else if (execution === 'expired') audit.cancel('deadline_exceeded');
      audit.finish(outcome);
    }
    job.cleanup();
    if (owner === job) owner = undefined;
    else {
      const index = queue.indexOf(job);
      if (index >= 0) queue.splice(index, 1);
    }
    const observed = outcome === 'cancelled' ? 'discarded' : outcome;
    const result = results.get(job.turn.requestId);
    if (result) result.observed = Promise.resolve(observed);
    job.settle(observed);
    job.settleFinal(outcome);
    queueMicrotask(pump);
  }
  function cancel(job: Job) {
    job.controller.abort();
    if (job.phase === 'draft' || job.phase === 'queued') finish(job, 'cancelled');
  }
  function matchesReceipt(job: Job, receipt: TurnReceipt): boolean {
    if (disposed || !receipt || receipt.accepted !== true
      || receipt.gameId !== gameId || receipt.playerId !== playerId || receipt.operationId !== job.turn.requestId) return false;
    const route = 'task' in job.turn && job.turn.task.kind === 'speech' ? job.turn.chat : undefined;
    if (receipt.channel !== route?.channel
      || receipt.peerAccountId !== (route?.channel === 'direct' ? route.peerAccountId : undefined)) return false;
    if (route && (!receipt.entryId || !Number.isSafeInteger(receipt.seq) || receipt.seq! < 1)) return false;
    return true;
  }
  function holdReceipt(receipt: TurnReceipt) {
    if (!owner || (owner.phase !== 'committing' && owner.phase !== 'unknown') || !matchesReceipt(owner, receipt)) return false;
    owner.phase = 'delivering';
    return true;
  }
  function observe(receipt: TurnReceipt): boolean {
    if (!owner || !['committing', 'unknown', 'delivering'].includes(owner.phase) || !matchesReceipt(owner, receipt)) return false;
    finish(owner, 'accepted', 'accepted', receipt);
    return true;
  }
  function applyEffect(job: Job, effect: Effect) {
    if (owner !== job || job.phase === 'delivering') return;
    if (effect === 'rejected') finish(job, 'discarded', 'rejected');
    else if (effect !== 'unknown') observe(effect);
  }
  async function lookup(job: Job): Promise<Outcome> {
    if (job.phase !== 'delivering') {
      let result: Effect = 'unknown';
      try { result = await job.turn.lookup(); } catch { /* Observation can also be unavailable. */ }
      applyEffect(job, result);
    }
    if (owner !== job) return results.get(job.turn.requestId)?.observed ?? 'discarded';
    if (job.phase === 'delivering') return 'unknown';
    job.phase = 'unknown';
    job.settle('unknown');
    return 'unknown';
  }
  async function execute(job: Job) {
    job.phase = 'draft';
    const { turn } = job;
    try {
      await turn.refresh();
      if (!eligible(job)) return finish(job, 'cancelled');
      if (!('generate' in turn)) {
        job.phase = 'committing';
        applyEffect(job, await turn.write(() => eligible(job)));
        if (owner === job) await lookup(job);
        return;
      }
      const before = store.read();
      job.revision = before.revision;
      const resolveThinkingDeadline = turn.resolveThinkingDeadline;
      const call = { gameId, playerId, requestId: turn.requestId, requestTask: turn.requestTask,
        ...(turn.audit && { onPrompt: turn.audit.prompt }),
        get deadlineAt() { return job.deadlineAt; }, signal: job.controller.signal,
        ...(resolveThinkingDeadline && { requestThinkingWindow(minimumMs: number) {
          if (job.phase === 'draft' && eligible(job)) job.setDeadline(resolveThinkingDeadline(minimumMs));
        } }) };
      const turnScope = options.day ? { ...scope, day: options.day() } : scope;
      turn.audit?.start();
      const result = await turn.generate(structuredClone(before), call);
      turn.audit?.answer(result.answer, result.styleAngle);
      if (!eligible(job)) return finish(job, 'cancelled');
      if (result.gameId !== gameId || result.playerId !== playerId || result.requestId !== turn.requestId)
        return finish(job, 'discarded');
      const parsed = parseTurnOutput(structuredClone({ update: result.update, answer: result.answer }), turn.task, before.state, turnScope);
      job.patch = parsed.update;
      if (turn.prepare) await turn.prepare(structuredClone(parsed.answer), job.controller.signal);
      if (!eligible(job)) return finish(job, 'cancelled');
      await turn.refresh();
      if (!eligible(job) || store.read().revision !== before.revision) return finish(job, 'cancelled');
      if ('silent' in parsed.answer || ('kind' in parsed.answer && parsed.answer.kind === 'skip'))
        return finish(job, 'accepted', 'silent', { kind: 'silent' in parsed.answer ? 'silent' : 'skip' });
      if (turn.task.kind === 'speech' && turn.chat?.channel !== turn.task.channel) return finish(job, 'discarded');
      job.phase = 'committing';
      let effect: Effect = 'unknown';
      try { effect = await turn.write(parsed.answer, () => eligible(job)); } catch { /* Reconcile before releasing ownership. */ }
      applyEffect(job, effect);
      if (owner === job) await lookup(job);
    } catch (failure) {
      if (job.phase === 'draft') {
        turn.audit?.failure(failure);
        const expired = job.deadlineAt !== undefined && now() >= job.deadlineAt;
        finish(job, 'discarded', expired ? 'expired' : undefined);
      } else if (owner === job) await lookup(job);
    }
  }

  function enqueue(turn: SeatTurn | SeatEffect): Promise<Outcome> {
    if (disposed) {
      turn.audit?.cancel('disposed');
      turn.audit?.finish('cancelled');
      return Promise.resolve('discarded');
    }
    const existing = results.get(turn.requestId);
    if (existing) return existing.observed;
    let settle!: (outcome: Outcome) => void;
    const promise = new Promise<Outcome>(resolve => { settle = resolve; });
    let settleFinal!: (outcome: Settlement) => void;
    const final = new Promise<Settlement>(resolve => { settleFinal = resolve; });
    results.set(turn.requestId, { observed: promise, final });
    let timer: ReturnType<typeof setTimeout> | undefined;
    const job: Job = { turn, deadlineAt: turn.deadlineAt, settle, settleFinal, phase: 'queued', revision: 0, controller: new AbortController(),
      setDeadline(deadlineAt) {
        clearTimeout(timer);
        job.deadlineAt = deadlineAt;
        timer = setTimeout(onAbort, Math.max(0, deadlineAt - now()));
      },
      cleanup() { clearTimeout(timer); turn.signal?.removeEventListener('abort', onAbort); } };
    const onAbort = () => {
      if (turn.signal?.reason === 'disposed') turn.audit?.cancel('disposed');
      cancel(job);
    };
    if (turn.signal?.aborted || (turn.deadlineAt !== undefined && turn.deadlineAt <= now())) {
      finish(job, 'cancelled');
      return promise;
    }
    turn.signal?.addEventListener('abort', onAbort, { once: true });
    if (turn.deadlineAt !== undefined) job.setDeadline(turn.deadlineAt);
    queue.push(job);
    queue.sort((a, b) => priority[b.turn.priority] - priority[a.turn.priority]);
    if (owner?.phase === 'draft' && priority[turn.priority] > priority[owner.turn.priority]) cancel(owner);
    pump();
    return promise;
  }
  return {
    read: store.read,
    canStartOptional: () => !disposed && !owner && queue.length === 0,
    run(input: SeatTurn) {
      return enqueue({ ...input, task: structuredClone(input.task), chat: structuredClone(input.chat) });
    },
    runEffect(input: SeatEffect) { return enqueue({ ...input }); },
    /** The first observation can be unknown. Only terminal ownership release resolves this promise. */
    settlement(requestId: string): Promise<Settlement> {
      return results.get(requestId)?.final ?? Promise.resolve('discarded');
    },
    /** A verified speech receipt keeps this seat until the final bubble is settled. */
    holdReceipt,
    observe,
    async reconcile(requestId: string): Promise<Outcome> {
      if (owner?.turn.requestId === requestId && ['committing', 'unknown', 'delivering'].includes(owner.phase))
        return lookup(owner);
      return results.get(requestId)?.observed ?? 'discarded';
    },
    dispose() {
      disposed = true;
      for (const job of [...queue, ...(owner ? [owner] : [])]) {
        job.controller.abort();
        finish(job, 'discarded');
      }
      results.clear();
      store.dispose();
    },
  };
}
