import type { AbortSignalLike, ModelAttemptReservation, ModelAttemptWeight } from '@ticktale/llm';
import type { PlayerRequestTask } from '@ticktale/llm/player';
import { playerTiming, type PlayerTiming } from './player-timing.js';

interface Conversation {
  readonly from: string;
  readonly to: string;
  readonly first: string;
  reply?: string;
  attempts: number;
}

/** One reservation per physical attempt, shared by the providers of one game. */
export function createRoomAiBudget(timing: PlayerTiming = playerTiming) {
  const conversations = new Map<number, Conversation[]>();
  const huddles = new Map<number, Set<string>>();
  const optionalByDay = new Map<number, { requests: number; tokens: number }>();
  const requiredPublic = new Map<string, number>();
  const waiting = new Set<() => void>();
  const stats = { admitted: 0, denied: 0, queuedRequired: 0, cancelledWaiting: 0, estimatedInputTokens: 0, maxOutputTokens: 0 };
  let inFlight = 0;
  let optionalInFlight = 0;
  let publicInFlight = 0;
  let whisperInFlight = 0;
  let nominationInFlight = false;

  const publicKey = (actor: string, requestId: string) => JSON.stringify([actor, requestId]);
  function conversationOf(actor: string, day: number, requestId: string) {
    return conversations.get(day)?.find(row =>
      (row.from === actor && row.first === requestId) || (row.to === actor && row.reply === requestId));
  }
  function isOptional(actor: string, day: number, task: PlayerRequestTask, requestId: string) {
    return task === 'ai-private-chat' || (task === 'human-private-chat' && !!conversationOf(actor, day, requestId))
      || (task === 'public-chat' && requiredPublic.get(publicKey(actor, requestId)) !== day);
  }
  function reject(): false {
    stats.denied++;
    return false;
  }
  function hasCapacity(task: PlayerRequestTask) {
    return inFlight < timing.maxConcurrentRequests && (task !== 'nomination' || !nominationInFlight);
  }
  function reserve(actor: string, day: number, task: PlayerRequestTask, requestId: string, weight: ModelAttemptWeight): ModelAttemptReservation {
    const optional = isOptional(actor, day, task, requestId);
    const group = task === 'ai-private-chat' && huddles.get(day)?.has(publicKey(actor, requestId));
    const whisper = optional && !group && (task === 'human-private-chat' || task === 'ai-private-chat');
    const publicChat = task === 'public-chat';
    const spent = optionalByDay.get(day) ?? { requests: 0, tokens: 0 };
    const estimate = weight.estimatedInputTokens + weight.maxOutputTokens;
    if (optional && (optionalInFlight >= timing.optionalConcurrentRequests || spent.requests >= timing.optionalRequestsPerDay
      || spent.tokens + estimate > timing.optionalTokensPerDay)) return reject();
    if (!hasCapacity(task)) return reject();

    let conversation: Conversation | undefined;
    if (whisper) {
      if (!canAdmitWhisper()) return reject();
      conversation = conversationOf(actor, day, requestId);
      if (!conversation || conversation.attempts >= timing.directRequestsPerConversation) return reject();
      conversation.attempts++;
    }

    inFlight++;
    if (publicChat) publicInFlight++;
    if (whisper) whisperInFlight++;
    if (task === 'nomination') nominationInFlight = true;
    stats.admitted++;
    stats.estimatedInputTokens += weight.estimatedInputTokens;
    stats.maxOutputTokens += weight.maxOutputTokens;
    if (optional) {
      optionalInFlight++;
      spent.requests++;
      spent.tokens += estimate;
      optionalByDay.set(day, spent);
    }

    let released = false;
    return status => {
      if (released) return;
      released = true;
      if (status === 'unused') {
        stats.admitted--;
        stats.estimatedInputTokens -= weight.estimatedInputTokens;
        stats.maxOutputTokens -= weight.maxOutputTokens;
        if (conversation) conversation.attempts--;
        if (optional) {
          spent.requests--;
          spent.tokens -= estimate;
        }
      }
      inFlight--;
      if (optional) optionalInFlight--;
      if (publicChat) publicInFlight--;
      if (whisper) whisperInFlight--;
      if (task === 'nomination') nominationInFlight = false;
      // A nomination waiting for its dedicated slot cannot block another required task.
      for (const ready of waiting) {
        if (inFlight >= timing.maxConcurrentRequests) break;
        ready();
      }
    };
  }

  function canOpenWhisper(day: number) {
    return (conversations.get(day)?.length ?? 0) < timing.directConversationsPerDay;
  }

  function availableOptionalSlots() {
    return Math.max(0, Math.min(timing.optionalConcurrentRequests - optionalInFlight, timing.maxConcurrentRequests - inFlight));
  }

  function canAdmitWhisper() {
    if (whisperInFlight >= timing.directMaxConcurrent) return false;
    const available = availableOptionalSlots();
    return available > 1 || (timing.optionalConcurrentRequests === 1 && available === 1 && publicInFlight === 0);
  }

  return {
    reserve,
    canOpenWhisper,
    canAdmitWhisper,
    availableOptionalSlots,
    registerRequiredPublic(actor: string, day: number, requestId: string) {
      requiredPublic.set(publicKey(actor, requestId), day);
    },
    registerHuddle(day: number, actor: string, requestId: string) {
      const requests = huddles.get(day) ?? new Set<string>();
      if (requests.size >= 2) return false;
      requests.add(publicKey(actor, requestId));
      huddles.set(day, requests);
      return true;
    },
    openWhisper(day: number, from: string, to: string, requestId: string) {
      if (from === to || !canOpenWhisper(day)) return false;
      const rows = conversations.get(day) ?? [];
      if (rows.some(row => (row.from === from && row.to === to) || (row.from === to && row.to === from))) return false;
      rows.push({ from, to, first: requestId, attempts: 0 });
      conversations.set(day, rows);
      return true;
    },
    replyWhisper(day: number, from: string, to: string, requestId: string) {
      const conversation = conversations.get(day)?.find(row => row.from === to && row.to === from &&
        !row.reply && row.attempts < timing.directRequestsPerConversation);
      if (!conversation) return false;
      conversation.reply = requestId;
      return true;
    },
    admit(actor: string, day: number, task: PlayerRequestTask, requestId: string, weight: ModelAttemptWeight, signal: AbortSignalLike) {
      if (signal.aborted) return false;
      if (hasCapacity(task) || isOptional(actor, day, task, requestId)) return reserve(actor, day, task, requestId, weight);

      stats.queuedRequired++;
      return new Promise<ModelAttemptReservation>(resolve => {
        function remove() {
          waiting.delete(ready);
          signal.removeEventListener?.('abort', cancel);
        }
        function cancel() {
          remove();
          stats.cancelledWaiting++;
          resolve(false);
        }
        function ready() {
          if (signal.aborted) return cancel();
          if (!hasCapacity(task)) return;
          remove();
          resolve(reserve(actor, day, task, requestId, weight));
        }
        waiting.add(ready);
        signal.addEventListener?.('abort', cancel, { once: true });
      });
    },
    statistics() {
      const rows = [...conversations.values()].flat();
      return { ...stats, aiWhisperDays: conversations.size, aiWhisperAttempts: rows.reduce((sum, row) => sum + row.attempts, 0) };
    },
  };
}

export type RoomAiBudget = ReturnType<typeof createRoomAiBudget>;
