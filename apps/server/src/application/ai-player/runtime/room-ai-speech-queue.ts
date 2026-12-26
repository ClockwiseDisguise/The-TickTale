import type { PlayerCallOptions, PlayerTurnResult, SpeechAnswer } from '@ticktale/llm/player';
import { playerTiming, type PlayerTiming } from './player-timing.js';
import type { TurnReceipt } from './room-ai-turns.js';
import { sampleSpeechTime, speechOrder } from './speech-timing.js';
import type { SpeechCompletion, SpeechRequest } from './speech-types.js';
import type { CancelReason } from './turn-audit.js';

type Failure = 'cancelled' | 'expired' | 'failed';
type Job = {
  request: SpeechRequest;
  channel: string;
  notBefore: number;
  controller: AbortController;
  phase: 'waiting' | 'running' | 'prepared' | 'committing' | 'tail';
  signal?: PlayerCallOptions['signal'];
  unblock?: () => void;
  draft?: PlayerTurnResult<SpeechAnswer>;
  failure?: Failure;
  first?: TurnReceipt;
  lastSeq?: number;
  bubble: number;
  committingAt?: number;
  channelReleased?: boolean;
  timer?: ReturnType<typeof setTimeout>;
};

const publicChannel = 'public';
const directChannel = (left: string, right: string) => JSON.stringify([left, right].sort());
const courtSpeech = (job: Job) => job.request.task.trigger === 'prosecute' || job.request.task.trigger === 'defense';

export function createRoomSpeechQueue(options: {
  now?: () => number;
  random?: () => number;
  timing?: PlayerTiming;
  onReceiptTimeout?: (requestId: string, playerId: string, operationId: string) => void;
  onComplete?: (event: SpeechCompletion) => void;
} = {}) {
  const { now = Date.now, random = Math.random, timing = playerTiming, onComplete } = options;
  const jobs = new Map<string, Job>();
  const receipts = new Map<string, Job>();
  const seenOpportunities = new Set<string>();
  const seenRequests = new Set<string>();
  const channelQuiet = new Map<string, number>();
  const releasedSeats = new Set<string>();
  const privateReadyAt = new Map<string, number>();
  const publishing = new Map<string, Job>();
  let publicReadyAt = 0;
  let disposed = false;
  let resolveDrain!: () => void;
  const drained = new Promise<void>(resolve => { resolveDrain = resolve; });

  function finishDrain() {
    if (!disposed || jobs.size) return;
    seenOpportunities.clear();
    seenRequests.clear();
    channelQuiet.clear();
    releasedSeats.clear();
    privateReadyAt.clear();
    resolveDrain();
  }

  function complete(job: Job, kind: Failure | 'accepted', receipt?: TurnReceipt) {
    const { playerId, opportunityId, requestId, task, requestTask, deadlineAt } = job.request;
    if (!jobs.delete(requestId)) return;
    if (job.channelReleased) releasedSeats.delete(playerId);
    clearTimeout(job.timer);
    receipts.delete(operation(job));
    if (publishing.get(job.channel) === job) publishing.delete(job.channel);
    job.unblock?.();
    const identity = { playerId, opportunityId, requestId, task, requestTask, deadlineAt };
    const draft = job.draft;
    let event: SpeechCompletion;
    if (kind === 'expired') event = { ...identity, kind, waitingForChannel: job.phase === 'waiting' || job.phase === 'prepared' };
    else if (kind !== 'accepted') event = { ...identity, kind };
    else if (draft && 'silent' in draft.answer) {
      event = { ...identity, kind: 'silent', result: { ...draft, answer: draft.answer } };
    } else if (draft && 'say' in draft.answer && receipt && job.lastSeq !== undefined) {
      if (!job.channelReleased) {
        if (job.channel === publicChannel) {
          const gap = task.trigger === 'opening' ? timing.openingGapMs : timing.publicGapMs;
          publicReadyAt = now() + sampleSpeechTime(gap, random);
        } else privateReadyAt.set(job.channel, now() + sampleSpeechTime(timing.directCooldownMs, random));
      }
      event = { ...identity, kind: 'speech-ready', result: { ...draft, answer: draft.answer }, receipt, lastSeq: job.lastSeq };
    } else event = { ...identity, kind: 'failed' };
    try { onComplete?.(structuredClone(event)); } catch { /* Observers cannot change scheduling. */ }
    finishDrain();
  }

  function stop(job: Job, kind: Failure, reason?: CancelReason) {
    if (job.first) return;
    job.failure ??= kind;
    if (reason) job.request.audit?.cancel(reason);
    job.controller.abort();
    // Once handed to SeatTurns, only that owner can decide whether a late write was accepted.
    if (job.phase === 'waiting') {
      job.request.audit?.finish(job.failure === 'failed' ? 'discarded' : 'cancelled');
      complete(job, job.failure);
    }
  }

  function valid(job: Job) {
    if (job.controller.signal.aborted) return false;
    if (now() >= job.request.deadlineAt) {
      job.failure ??= 'expired';
      job.request.audit?.cancel('deadline_exceeded');
      return false;
    }
    if (!job.request.valid()) {
      job.failure ??= 'cancelled';
      job.request.audit?.cancel('phase_changed');
      return false;
    }
    return true;
  }

  function paused(job: Job, at: number) {
    return !courtSpeech(job) && !job.request.debouncedHumanWake && at < (channelQuiet.get(job.channel) ?? 0);
  }

  function canSend(job: Job) {
    const at = now();
    if (job.request.readyToPublish?.() === false) return false;
    if (courtSpeech(job) && job.request.deadlineAt - at <= timing.courtSpeechMinRemainingMs) return true;
    if (at < job.notBefore || paused(job, at)) return false;
    return job.channel === publicChannel
      ? at >= publicReadyAt
      : at >= (privateReadyAt.get(job.channel) ?? 0);
  }

  function release(job: Job) {
    if (!job.unblock || publishing.has(job.channel) || !canSend(job)) return;
    publishing.set(job.channel, job);
    job.phase = 'running';
    job.unblock();
  }

  function prepare(job: Job, signal: AbortSignal): Promise<void> {
    job.phase = 'prepared';
    return new Promise(resolve => {
      const wake = () => {
        signal.removeEventListener('abort', wake);
        job.unblock = undefined;
        resolve();
      };
      job.unblock = wake;
      if (signal.aborted) wake();
      else {
        signal.addEventListener('abort', wake, { once: true });
        release(job);
      }
    });
  }

  function settle(job: Job, outcome: 'accepted' | 'discarded' | 'unknown') {
    if (jobs.get(job.request.requestId) !== job || job.first || outcome === 'unknown') return;
    if (outcome === 'accepted') complete(job, 'accepted');
    else complete(job, job.failure ?? (now() >= job.request.deadlineAt ? 'expired' : job.signal?.aborted ? 'cancelled' : 'failed'));
  }

  function operation(job: Job) {
    return job.bubble === 0 ? job.request.requestId : `${job.request.requestId}.${job.bubble + 1}`;
  }

  function beginWrite(job: Job, operationId: string) {
    job.phase = 'committing';
    job.committingAt = now();
    receipts.set(operationId, job);
  }

  function checkReceiptTimeout(job: Job) {
    if (job.channelReleased || job.committingAt === undefined) return;
    if (now() - job.committingAt < timing.receiptUnknownTimeoutMs && !(courtSpeech(job) && now() >= job.request.deadlineAt)) return;
    // Only yield scheduling. The original seat, request and write remain owned until a definitive receipt.
    job.channelReleased = true;
    releasedSeats.add(job.request.playerId);
    if (publishing.get(job.channel) === job) publishing.delete(job.channel);
    try { options.onReceiptTimeout?.(job.request.requestId, job.request.playerId, operation(job)); }
    catch { /* A warning observer cannot affect ownership. */ }
  }

  function endBurst(job: Job) {
    if (job.first && job.request.turns.observe(job.first)) complete(job, 'accepted', job.first);
  }

  function advance(job: Job) {
    job.bubble++;
    if (disposed || job.channelReleased || !job.draft || !('say' in job.draft.answer) || job.bubble >= job.draft.answer.say.length) {
      endBurst(job);
      return;
    }
    waitForTail(job);
  }

  function waitForTail(job: Job) {
    if (disposed || job.channelReleased) return endBurst(job);
    job.phase = 'tail';
    const answer = job.draft!.answer;
    if (!('say' in answer)) return;
    const nextText = answer.say[job.bubble]!;
    const delay = Math.min(timing.bubbleMaxDelayMs, sampleSpeechTime(timing.bubbleGapMs, random) + [...nextText].length * timing.bubbleCharMs);
    job.notBefore = now() + delay;
    job.timer = setTimeout(() => sendTail(job), delay);
    job.timer.unref();
  }

  function observe(job: Job, receipt: TurnReceipt) {
    if (receipts.get(receipt.operationId) !== job) return false;
    if (!job.first) {
      if (!job.request.turns.holdReceipt(receipt)) return false;
      job.first = structuredClone(receipt);
    } else {
      const first = job.first;
      if (receipt.accepted !== true || receipt.gameId !== first.gameId || receipt.playerId !== first.playerId
        || receipt.channel !== first.channel || receipt.peerAccountId !== first.peerAccountId
        || !receipt.entryId || !Number.isSafeInteger(receipt.seq) || receipt.seq! < 1) return false;
    }
    job.lastSeq = receipt.seq!;
    receipts.delete(receipt.operationId);
    advance(job);
    return true;
  }

  async function lookupTail(job: Job, id: string) {
    try {
      const effect = await job.request.lookup(id);
      if (receipts.get(id) !== job) return 'accepted' as const;
      if (effect === 'rejected') { endBurst(job); return 'discarded' as const; }
      if (typeof effect !== 'string' && observe(job, effect)) return 'accepted' as const;
    } catch { /* Keep the operation available for a later receipt. */ }
    return 'unknown' as const;
  }

  async function sendTail(job: Job) {
    if (job.phase !== 'tail' || jobs.get(job.request.requestId) !== job || now() < job.notBefore) return;
    clearTimeout(job.timer);
    const answer = job.draft!.answer;
    if (!('say' in answer)) return;
    let preflightUnavailable = false;
    function allowed() {
      if (disposed || job.channelReleased) return false;
      try { return job.request.tailValid(); }
      catch { preflightUnavailable = true; return false; }
    }
    if (!allowed()) return preflightUnavailable ? waitForTail(job) : endBurst(job);
    const id = operation(job);
    beginWrite(job, id);
    try {
      const effect = await job.request.write(answer.say[job.bubble]!, allowed, id);
      if (receipts.get(id) !== job) return;
      if (effect === 'retry' || (effect === 'rejected' && preflightUnavailable)) {
        receipts.delete(id);
        return waitForTail(job);
      }
      if (effect === 'rejected') return endBurst(job);
      if (typeof effect !== 'string' && observe(job, effect)) return;
    } catch { /* A write may have succeeded before its acknowledgement failed. */ }
    await lookupTail(job, id);
  }

  function firstEffect(job: Job, effect: Awaited<ReturnType<SpeechRequest['write']>>) {
    if (typeof effect === 'string') return effect === 'retry' ? 'rejected' : effect;
    observe(job, effect);
    // The queue submits the verified first receipt to the coordinator when the burst ends.
    return 'unknown' as const;
  }

  function start(job: Job) {
    const { request } = job;
    job.phase = 'running';
    void request.turns.run({
      requestId: request.requestId,
      requestTask: request.requestTask,
      audit: request.audit,
      priority: courtSpeech(job) ? 'defense' : 'optional',
      task: request.task,
      chat: request.route,
      deadlineAt: request.deadlineAt,
      signal: job.controller.signal,
      refresh: () => request.refresh(),
      valid: () => valid(job),
      async generate(snapshot, call) {
        job.signal = call.signal;
        // Keep provider hooks and AbortSignals out of the immutable draft and completion event.
        const { gameId, playerId, requestId, answer, update, styleAngle } = await request.generate(snapshot, call);
        const result = structuredClone({ gameId, playerId, requestId, answer, update, ...(styleAngle && { styleAngle }) });
        const single = courtSpeech(job) || request.task.channel === 'evil' ||
          (request.task.channel === 'direct' && request.task.trigger === 'proactive');
        const draft = single && 'say' in result.answer
          ? { ...result, answer: { ...result.answer, say: result.answer.say.slice(0, 1) } } : result;
        if (!job.controller.signal.aborted && !call.signal?.aborted) job.draft = draft;
        return draft;
      },
      async prepare(answer, signal) {
        if ('say' in answer) await prepare(job, signal);
      },
      async write(answer, canPublish) {
        if (!('say' in answer)) return 'rejected';
        beginWrite(job, request.requestId);
        const effect = await request.write(answer.say[0]!, () => {
          if (job.channelReleased || !canPublish()) {
            if (job.channelReleased || now() >= request.deadlineAt) request.audit?.cancel('deadline_exceeded');
            return false;
          }
          if (canSend(job)) return true;
          request.audit?.cancel(paused(job, now()) || request.task.channel === 'direct' ? 'human_interrupt' : 'phase_changed');
          return false;
        }, request.requestId);
        return firstEffect(job, effect);
      },
      async lookup() {
        return firstEffect(job, await request.lookup(request.requestId));
      },
    }).then(outcome => settle(job, outcome));
  }

  function noteMessage(channel: string) {
    if (!disposed) channelQuiet.set(channel, now() + timing.humanPauseMs);
  }

  return {
    schedule(input: SpeechRequest) {
      if (disposed || input.deadlineAt <= now() || input.task.channel !== input.route.channel) return false;
      const eventKey = JSON.stringify([input.playerId, input.opportunityId]);
      if (seenOpportunities.has(eventKey) || seenRequests.has(input.requestId)) return false;
      const request = { ...input, task: structuredClone(input.task), route: structuredClone(input.route) };
      const channel = request.route.channel === 'direct' ? directChannel(input.playerId, request.route.peerAccountId) : request.route.channel;
      const notBefore = now() + sampleSpeechTime(timing.speechDelaysMs[request.task.trigger], random);
      seenOpportunities.add(eventKey);
      seenRequests.add(request.requestId);
      jobs.set(request.requestId, { request, channel, notBefore, phase: 'waiting', bubble: 0, controller: new AbortController() });
      return true;
    },
    tick() {
      if (disposed) return;
      const ordered = [...jobs.values()].sort((left, right) => speechOrder[left.request.task.trigger] - speechOrder[right.request.task.trigger]);
      for (const job of ordered) {
        if (!jobs.has(job.request.requestId)) continue;
        if (job.phase === 'committing') { checkReceiptTimeout(job); continue; }
        try {
          if (job.phase === 'tail') { void sendTail(job); continue; }
          if (!valid(job)) stop(job, job.failure ?? 'cancelled');
          else if (job.phase === 'waiting' && !paused(job, now())) start(job);
          else release(job);
        } catch { stop(job, 'failed'); }
      }
    },
    waitingForReceipt: (playerId: string) => releasedSeats.has(playerId),
    hasDraft: (requestId: string) => jobs.get(requestId)?.draft !== undefined,
    cancel(requestId: string, reason: CancelReason = 'phase_changed') {
      const job = jobs.get(requestId);
      if (!job) return false;
      stop(job, 'cancelled', reason);
      return true;
    },
    noteHumanMessage(sender?: string, peer?: string) {
      noteMessage(sender && peer ? directChannel(sender, peer) : publicChannel);
    },
    noteEvilMessage() { noteMessage('evil'); },
    noteHumanTyping(_sender?: string, _peer?: string) { /* Compatibility with existing typing notifications. */ },
    observe(receipt: TurnReceipt) {
      const job = receipts.get(receipt.operationId);
      return job ? observe(job, receipt) : false;
    },
    pendingReceipts() {
      return [...receipts.keys()];
    },
    async reconcile(requestId: string) {
      const job = receipts.get(requestId);
      if (!job) return undefined;
      if (job.first) return lookupTail(job, requestId);
      const outcome = await job.request.turns.reconcile(requestId);
      settle(job, outcome);
      return job.first ? 'accepted' : outcome;
    },
    dispose() {
      if (disposed) return drained;
      disposed = true;
      for (const job of jobs.values()) {
        // A started write may have appended; leave its receipt path alive until settlement.
        if (job.phase === 'tail') endBurst(job);
        else if (job.phase !== 'committing') stop(job, 'cancelled', 'disposed');
      }
      finishDrain();
      return drained;
    },
  };
}
