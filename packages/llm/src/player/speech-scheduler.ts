import type { AbortSignalLike } from '../client/chat-completion.js';
import { parseSpeech, prepareSpeech } from './chat.js';
import { speechTiming, sampleSpeechTime } from './speech-timing.js';
import { integer, text } from './validation.js';
import type { PlayerSpeechIntent, PlayerSpeechOpportunity } from './types.js';
import type { PlayerSpeechFailure, PlayerSpeechScheduler, PlayerSpeechSchedulerOptions, PlayerSpeechState,
  PlayerSpeechTrigger, ScheduledPlayerSpeech, SpeechTimeRange } from './speech-scheduler-types.js';

interface Controller { readonly signal: AbortSignalLike; abort(): void }
const runtime = globalThis as unknown as { AbortController: new () => Controller };
interface Job {
  readonly id: string;
  readonly playerId: string;
  readonly opportunity: PlayerSpeechOpportunity;
  readonly trigger: PlayerSpeechTrigger;
  readonly expiresAt: number;
  readonly phaseKey: string;
  readonly slot: string;
  readonly order: number;
  notBefore: number;
  revision?: string;
  controller?: Controller;
  intent?: PlayerSpeechIntent;
}

const publicChannel = 'public';
const directChannel = (left: string, right: string) => JSON.stringify(['direct', ...[left, right].sort()]);
const phaseKey = (state: PlayerSpeechState) => JSON.stringify([state.context.day, state.context.phase, state.context.stage ?? null]);

/** One scheduler per game. The host supplies authorized state and drives tick(). */
export function createPlayerSpeechScheduler(options: PlayerSpeechSchedulerOptions): PlayerSpeechScheduler {
  const gameId = text(options.gameId, 200);
  const now = options.now ?? Date.now;
  const random = options.random ?? Math.random;
  const timing = speechTiming(options.timing ?? {});
  const sample = (range: SpeechTimeRange) => sampleSpeechTime(range, random);
  const jobs = new Map<string, Job>();
  const seen = new Map<string, string>();
  const quietUntil = new Map<string, number>();
  const publicCooldown = new Map<string, number>();
  const directCooldown = new Map<string, number>();
  let publicReadyAt = 0;
  let typingQuietUntil = 0;
  let sequence = 0;
  let disposed = false;

  function readState(playerId: string): PlayerSpeechState | undefined {
    const state = options.getState(playerId);
    if (!state) return;
    if (state.context.gameId !== gameId || state.context.playerId !== playerId) throw new Error('发言状态与对局或玩家不匹配');
    text(state.revision, 200);
    return state;
  }
  function reset(job: Job, discardDraft = false) {
    if (discardDraft && (job.controller || job.intent)) { try { options.onDiscard?.(); } catch { /* Observers cannot alter the queue. */ } }
    const controller = job.controller;
    job.controller = undefined;
    job.intent = undefined;
    job.revision = undefined;
    controller?.abort();
  }
  function remove(job: Job, discarded = false) {
    jobs.delete(job.id); reset(job);
    if (discarded) { try { options.onDiscard?.(); } catch { /* Observers cannot alter the queue. */ } }
  }
  function fail(job: Job, reason: PlayerSpeechFailure['reason']) {
    remove(job);
    try { options.onFailure?.({ id: job.id, playerId: job.playerId, reason }); }
    catch { /* Failure observers cannot interrupt the remaining queue. */ }
  }
  function channels(job: Job): readonly string[] {
    const opportunity = job.opportunity;
    if (opportunity.kind === 'public') return [publicChannel];
    const peers = opportunity.kind === 'reply' ? [opportunity.peerId] : opportunity.peerIds;
    return peers.map(peer => directChannel(job.playerId, peer));
  }
  function start(job: Job, state: PlayerSpeechState) {
    const controller = new runtime.AbortController();
    job.controller = controller;
    job.revision = state.revision;
    const current = () => !disposed && jobs.get(job.id) === job && job.controller === controller && !controller.signal.aborted;
    try {
      const pending = options.player.speak(state.context, job.opportunity, { signal: controller.signal, deadlineAt: job.expiresAt });
      void Promise.resolve(pending).then(result => {
        if (!current()) return;
        try {
          if (result.gameId !== gameId || result.playerId !== job.playerId || result.requestId !== job.opportunity.id) throw new Error('调用身份不匹配');
          const intent = parseSpeech(result.intent, job.opportunity);
          job.controller = undefined;
          job.intent = intent;
        } catch { fail(job, 'invalid-result'); }
      }, () => { if (current()) fail(job, 'model-failed'); });
    } catch { if (current()) fail(job, 'model-failed'); }
  }

  return {
    schedule(request) {
      if (disposed) throw new Error('发言调度器已关闭');
      const playerId = text(request.playerId, 200);
      const eventKey = JSON.stringify([playerId, text(request.opportunity.id, 200)]);
      const previous = seen.get(eventKey);
      if (previous) return previous;
      const at = integer(now(), 0);
      const expiresAt = integer(request.expiresAt, 0);
      if (expiresAt <= at) throw new RangeError('发言机会已经过期');
      if (!Object.hasOwn(timing.delaysMs, request.trigger)) throw new RangeError('未知发言触发类型');
      const state = readState(playerId);
      if (!state) throw new Error('玩家当前不可发言');
      const opportunity = prepareSpeech(state.context, request.opportunity);
      if (request.trigger === 'reply' && opportunity.kind !== 'reply') throw new Error('私聊回复触发需要指定原会话');
      const conversation = opportunity.kind === 'public' ? publicChannel
        : opportunity.kind === 'reply' ? [opportunity.peerId] : [...opportunity.peerIds].sort();
      const slot = JSON.stringify([playerId, conversation]);
      const notBefore = at + sample(timing.delaysMs[request.trigger]);
      // A newer opportunity replaces an unsent message in the same conversation.
      for (const old of jobs.values()) if (old.slot === slot) remove(old, true);
      const order = ++sequence;
      const id = `speech-${order}`;
      jobs.set(id, { id, playerId, opportunity, trigger: request.trigger, expiresAt, phaseKey: phaseKey(state), slot, order, notBefore });
      seen.set(eventKey, id);
      return id;
    },
    noteHumanTyping() { if (!disposed) typingQuietUntil = now() + 5000; },
    noteHumanMessage(message) {
      if (disposed) return;
      const sender = text(message.senderId, 200);
      let channel = publicChannel;
      if (message.recipientId !== undefined) {
        const recipient = text(message.recipientId, 200);
        if (recipient === sender) throw new Error('私聊双方不能相同');
        channel = directChannel(sender, recipient);
      }
      quietUntil.set(channel, integer(now(), 0) + timing.humanPauseMs);
      for (const job of jobs.values()) if (channels(job).includes(channel)) reset(job, true);
    },
    tick() {
      if (disposed) return [];
      const ready: ScheduledPlayerSpeech[] = [];
      const ordered = [...jobs.values()].sort((left, right) => timing.priority[left.trigger] - timing.priority[right.trigger] || left.order - right.order);
      for (const job of ordered) {
        if (jobs.get(job.id) !== job) continue;
        let at = integer(now(), 0);
        if (at >= job.expiresAt) { remove(job, true); continue; }
        let state: PlayerSpeechState | undefined;
        try { state = readState(job.playerId); }
        catch { fail(job, 'state-unavailable'); continue; }
        at = integer(now(), 0);
        if (at >= job.expiresAt) { remove(job, true); continue; }
        if (!state || phaseKey(state) !== job.phaseKey) { remove(job, true); continue; }
        if (job.opportunity.kind === 'public' && job.trigger !== 'defense' && at < typingQuietUntil) continue;
        if (job.revision !== undefined && job.revision !== state.revision) {
          reset(job, true);
          job.notBefore = Math.max(job.notBefore, at + sample(timing.delaysMs[job.trigger]));
        }
        if (channels(job).some(channel => at < (quietUntil.get(channel) ?? 0))) continue;
        if (!job.controller && !job.intent) { start(job, state); continue; }
        const intent = job.intent;
        if (!intent || at < job.notBefore) continue;
        if (intent.kind === 'silent') { remove(job); continue; }
        if (intent.kind === 'public') {
          if (at < publicReadyAt || at < (publicCooldown.get(job.playerId) ?? 0)) continue;
          const gap = sample(timing.publicGapMs), cooldown = sample(timing.publicCooldownMs);
          publicReadyAt = at + gap;
          publicCooldown.set(job.playerId, at + cooldown);
        } else {
          const channel = directChannel(job.playerId, intent.peerId);
          if (at < (directCooldown.get(channel) ?? 0)) continue;
          directCooldown.set(channel, at + sample(timing.directCooldownMs));
        }
        ready.push({ id: job.id, trigger: job.trigger, revision: state.revision,
          result: { gameId, playerId: job.playerId, requestId: job.opportunity.id, intent } });
        remove(job);
      }
      return ready;
    },
    cancel(id) {
      const job = jobs.get(id);
      if (!job) return false;
      remove(job, true);
      return true;
    },
    dispose() {
      disposed = true;
      for (const job of jobs.values()) remove(job, true);
      seen.clear(); quietUntil.clear(); publicCooldown.clear(); directCooldown.clear();
    },
  };
}
