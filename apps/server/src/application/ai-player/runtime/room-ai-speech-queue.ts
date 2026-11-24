import type { PlayerCallOptions, PlayerTurnResult, SpeechAnswer } from '@ticktale/llm/player';
import { playerTiming, type PlayerTiming } from './player-timing.js';
import type { TurnReceipt } from './room-ai-turns.js';
import { sampleSpeechTime, speechDelaysMs, speechOrder } from './speech-timing.js';
import type { SpeechCompletion, SpeechRequest } from './speech-types.js';

type Failure = 'cancelled' | 'expired' | 'failed';
type Job = {
  request: SpeechRequest;
  channel: string;
  notBefore: number;
  controller: AbortController;
  phase: 'waiting' | 'running' | 'committing';
  revision?: string;
  signal?: PlayerCallOptions['signal'];
  unblock?: () => void;
  draft?: PlayerTurnResult<SpeechAnswer>;
  failure?: Failure;
};

const publicChannel = 'public';
const directChannel = (left: string, right: string) => JSON.stringify([left, right].sort());

export function createRoomSpeechQueue(options: {
  now?: () => number;
  random?: () => number;
  timing?: PlayerTiming;
  onComplete?: (event: SpeechCompletion) => void;
} = {}) {
  const { now = Date.now, random = Math.random, timing = playerTiming, onComplete } = options;
  const jobs = new Map<string, Job>();
  const seenOpportunities = new Set<string>();
  const seenRequests = new Set<string>();
  const channelQuiet = new Map<string, number>();
  const typingQuiet = new Map<string, number>();
  const cooldown = new Map<string, number>();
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
    typingQuiet.clear();
    cooldown.clear();
    resolveDrain();
  }

  function complete(job: Job, kind: Failure | 'accepted', receipt?: TurnReceipt) {
    const { playerId, opportunityId, requestId, task, requestTask, deadlineAt } = job.request;
    if (!jobs.delete(requestId)) return;
    if (publishing.get(job.channel) === job) publishing.delete(job.channel);
    job.unblock?.();
    const identity = { playerId, opportunityId, requestId, task, requestTask, deadlineAt };
    const draft = job.draft;
    let event: SpeechCompletion;
    if (kind !== 'accepted') event = { ...identity, kind };
    else if (draft && 'silent' in draft.answer) {
      event = { ...identity, kind: 'silent', result: { ...draft, answer: draft.answer } };
    } else if (draft && 'say' in draft.answer && receipt) {
      if (job.channel === publicChannel) {
        publicReadyAt = now() + sampleSpeechTime(timing.publicGapMs, random);
        cooldown.set(playerId, now() + sampleSpeechTime(timing.publicCooldownMs, random));
      } else cooldown.set(job.channel, now() + sampleSpeechTime(timing.directCooldownMs, random));
      event = { ...identity, kind: 'speech-ready', result: { ...draft, answer: draft.answer }, receipt };
    } else event = { ...identity, kind: 'failed' };
    try { onComplete?.(structuredClone(event)); } catch { /* Observers cannot change scheduling. */ }
    finishDrain();
  }

  function stop(job: Job, kind: Failure) {
    job.failure ??= kind;
    job.controller.abort();
    // An active coordinator can already have adopted a silent result before its promise settles.
    if (job.phase === 'waiting') complete(job, job.failure);
  }

  function valid(job: Job) {
    if (job.controller.signal.aborted) return false;
    if (now() >= job.request.deadlineAt) {
      job.failure ??= 'expired';
      return false;
    }
    if (!job.request.valid() || (job.revision !== undefined && job.revision !== job.request.revision())) {
      job.failure ??= 'cancelled';
      return false;
    }
    return true;
  }

  function paused(job: Job, at: number) {
    const bypassTyping = job.channel === publicChannel && job.request.task.trigger === 'defense';
    return at < (channelQuiet.get(job.channel) ?? 0) || (!bypassTyping && at < (typingQuiet.get(job.channel) ?? 0));
  }

  function canSend(job: Job) {
    const at = now();
    if (at < job.notBefore || paused(job, at)) return false;
    return job.channel === publicChannel
      ? at >= publicReadyAt && at >= (cooldown.get(job.request.playerId) ?? 0)
      : at >= (cooldown.get(job.channel) ?? 0);
  }

  function release(job: Job) {
    if (!job.unblock || publishing.has(job.channel) || !canSend(job)) return;
    publishing.set(job.channel, job);
    job.unblock();
  }

  function prepare(job: Job, signal: AbortSignal): Promise<void> {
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
    if (jobs.get(job.request.requestId) !== job || outcome === 'unknown') return;
    if (outcome === 'accepted') complete(job, 'accepted');
    else complete(job, job.failure ?? (now() >= job.request.deadlineAt ? 'expired' : job.signal?.aborted ? 'cancelled' : 'failed'));
  }

  function observe(job: Job, receipt: TurnReceipt) {
    if (jobs.get(receipt.operationId) !== job || !job.request.turns.observe(receipt)) return false;
    complete(job, 'accepted', receipt);
    return true;
  }

  function start(job: Job) {
    const { request } = job;
    job.phase = 'running';
    void request.turns.run({
      requestId: request.requestId,
      requestTask: request.requestTask,
      priority: request.task.trigger === 'defense' ? 'defense' : 'optional',
      task: request.task,
      chat: request.route,
      deadlineAt: request.deadlineAt,
      signal: job.controller.signal,
      refresh: () => request.refresh(),
      valid: () => valid(job),
      async generate(snapshot, call) {
        job.signal = call.signal;
        job.revision = request.revision();
        const draft = structuredClone(await request.generate(snapshot, call));
        if (!job.controller.signal.aborted && !call.signal?.aborted) job.draft = draft;
        return draft;
      },
      async prepare(answer, signal) {
        if ('say' in answer) await prepare(job, signal);
      },
      async write(answer, canPublish) {
        if (!('say' in answer)) return 'rejected';
        job.phase = 'committing';
        const effect = await request.write(answer.say, () => canPublish() && canSend(job));
        if (typeof effect !== 'string') observe(job, effect);
        return effect;
      },
      async lookup() {
        const effect = await request.lookup();
        if (typeof effect !== 'string') observe(job, effect);
        return effect;
      },
    }).then(outcome => settle(job, outcome));
  }

  function pause(channel: string, forMs: number, windows: Map<string, number>) {
    if (!disposed) windows.set(channel, now() + forMs);
  }

  return {
    schedule(input: SpeechRequest) {
      if (disposed || input.deadlineAt <= now() || input.task.channel !== input.route.channel) return false;
      const eventKey = JSON.stringify([input.playerId, input.opportunityId]);
      if (seenOpportunities.has(eventKey) || seenRequests.has(input.requestId)) return false;
      const request = { ...input, task: structuredClone(input.task), route: structuredClone(input.route) };
      const channel = request.route.channel === 'public' ? publicChannel : directChannel(input.playerId, request.route.peerAccountId);
      const notBefore = now() + sampleSpeechTime(speechDelaysMs[request.task.trigger], random);
      seenOpportunities.add(eventKey);
      seenRequests.add(request.requestId);
      jobs.set(request.requestId, { request, channel, notBefore, phase: 'waiting', controller: new AbortController() });
      return true;
    },
    tick() {
      if (disposed) return;
      const ordered = [...jobs.values()].sort((left, right) => speechOrder[left.request.task.trigger] - speechOrder[right.request.task.trigger]);
      for (const job of ordered) {
        if (!jobs.has(job.request.requestId) || job.phase === 'committing') continue;
        try {
          if (!valid(job)) stop(job, job.failure ?? 'cancelled');
          else if (job.phase === 'waiting' && !paused(job, now())) start(job);
          else release(job);
        } catch { stop(job, 'failed'); }
      }
    },
    publicTyping: () => now() < (typingQuiet.get(publicChannel) ?? 0),
    cancel(requestId: string) {
      const job = jobs.get(requestId);
      if (!job) return false;
      stop(job, 'cancelled');
      return true;
    },
    noteHumanMessage(sender?: string, peer?: string) {
      pause(sender && peer ? directChannel(sender, peer) : publicChannel, timing.humanPauseMs, channelQuiet);
    },
    noteHumanTyping(sender?: string, peer?: string) {
      pause(sender && peer ? directChannel(sender, peer) : publicChannel, timing.typingPauseMs, typingQuiet);
    },
    observe(receipt: TurnReceipt) {
      const job = jobs.get(receipt.operationId);
      return job ? observe(job, receipt) : false;
    },
    pendingReceipts() {
      return [...jobs.values()].flatMap(job => job.phase === 'committing' ? [job.request.requestId] : []);
    },
    async reconcile(requestId: string) {
      const job = jobs.get(requestId);
      if (!job || job.phase !== 'committing') return undefined;
      const outcome = await job.request.turns.reconcile(requestId);
      settle(job, outcome);
      return outcome;
    },
    dispose() {
      if (disposed) return drained;
      disposed = true;
      for (const job of jobs.values()) {
        // A started write may have appended; leave its receipt path alive until settlement.
        if (job.phase !== 'committing') stop(job, 'cancelled');
      }
      finishDrain();
      return drained;
    },
  };
}
