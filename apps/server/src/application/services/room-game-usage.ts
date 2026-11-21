import type { ModelRequestInfo, ModelRequestObserver } from '@ticktale/llm';

interface UsageTotals {
  requests: number;
  receipts: number;
  inputTokens: number;
  outputTokens: number;
}
interface UsageBucket extends UsageTotals, ModelRequestInfo { actorId: string; day: number }
export interface RoomGameUsageSummary extends UsageTotals {
  readonly build?: { readonly revision: string; readonly serverSha256: string; readonly webSha256: string;
    readonly knowledgeSha256: string; readonly presetsSha256: string; readonly sharedRoomEntry: boolean;
    readonly protocolVersion: number; readonly playerPromptVersion: number };
  readonly roomId: string;
  readonly gameId: string;
  readonly presets?: { readonly version: string; readonly hash: string; readonly knowledgeVersion: string };
  readonly playerAdmission?: Readonly<{ admitted: number; denied: number; queuedRequired: number; cancelledWaiting: number;
    estimatedInputTokens: number; maxOutputTokens: number; aiWhisperDays: number; aiWhisperAttempts: number }>;
  readonly reason: 'finished' | 'restart' | 'shutdown';
  readonly unknownUsageRequests: number;
  readonly pendingRequests: number;
  readonly coverage: number;
  readonly buckets: readonly UsageBucket[];
  readonly speech: Readonly<Record<'opportunities' | 'silent' | 'expired' | 'delivered', number>>;
  readonly humanQuestions: { asked: number; answered: number; unanswered: number; latencySamples: number; p50Ms: number | null; p90Ms: number | null };
  readonly deliveredGroups: number;
  readonly deliveredBubbles: number;
}

/** Per-session counters. Finalization bounds the wait for cancelled provider calls. */
export function createRoomGameUsage(roomId: string, gameId: string, report?: (summary: RoomGameUsageSummary) => void, presets?: RoomGameUsageSummary['presets'],
  playerAdmission?: () => NonNullable<RoomGameUsageSummary['playerAdmission']>) {
  const controller = new AbortController();
  const buckets = new Map<string, UsageBucket>();
  const speech = { opportunities: 0, silent: 0, expired: 0, delivered: 0 };
  let deliveredGroups = 0;
  const unanswered = new Map<string, number>();
  const latencies: number[] = [];
  let asked = 0, answered = 0;
  let pending = 0;
  let reason: RoomGameUsageSummary['reason'] | undefined;
  let emitted = false;
  let timer: ReturnType<typeof setTimeout> | undefined;

  function emit() {
    if (emitted || !reason) return;
    emitted = true;
    clearTimeout(timer);
    const totals: UsageTotals = { requests: 0, receipts: 0, inputTokens: 0, outputTokens: 0 };
    for (const bucket of buckets.values()) {
      totals.requests += bucket.requests;
      totals.receipts += bucket.receipts;
      totals.inputTokens += bucket.inputTokens;
      totals.outputTokens += bucket.outputTokens;
    }
    const sorted = [...latencies].sort((a, b) => a - b);
    const percentile = (fraction: number) => sorted.length ? sorted[Math.ceil(fraction * sorted.length) - 1]! : null;
    const summary: RoomGameUsageSummary = { roomId, gameId, reason, ...totals, ...(presets ? { presets } : {}), ...(playerAdmission ? {playerAdmission: playerAdmission()} : {}),
      unknownUsageRequests: totals.requests - totals.receipts, pendingRequests: pending,
      coverage: totals.requests ? totals.receipts / totals.requests : 1,
      buckets: [...buckets.values()].map(bucket => ({ ...bucket })), speech: { ...speech },
      humanQuestions: { asked, answered, unanswered: asked - answered, latencySamples: sorted.length, p50Ms: percentile(0.5), p90Ms: percentile(0.9) },
      deliveredGroups, deliveredBubbles: speech.delivered };
    try { report?.(summary); } catch { /* Diagnostics cannot interrupt game shutdown. */ }
  }
  const observe = (actorId: string, day: number): ModelRequestObserver => info => {
    if (reason || emitted) return () => {};
    const key = JSON.stringify([actorId, day, info.model, info.task, info.attempt]);
    let bucket = buckets.get(key);
    if (!bucket) {
      bucket = { ...info, actorId, day, requests: 0, receipts: 0, inputTokens: 0, outputTokens: 0 };
      buckets.set(key, bucket);
    }
    bucket.requests++;
    pending++;
    let complete = false;
    return receipt => {
      if (complete || emitted) return;
      complete = true;
      pending--;
      if (receipt.usage) {
        bucket.receipts++;
        bucket.inputTokens += receipt.usage.inputTokens;
        bucket.outputTokens += receipt.usage.outputTokens;
      }
      if (reason && pending === 0) emit();
    };
  };
  return {
    observe,
    noteHumanQuestion(id: string, at: number) {
      if (reason || unanswered.has(id)) return;
      asked++; unanswered.set(id, at);
      if (unanswered.size > 512) unanswered.delete(unanswered.keys().next().value!);
    },
    noteHumanResponse(id: string, at: number) {
      const begin = unanswered.get(id);
      if (begin === undefined || reason) return;
      unanswered.delete(id); answered++;
      latencies.push(Math.max(0, at - begin));
      if (latencies.length > 512) latencies.shift();
    },
    signal: controller.signal,
    noteSpeech(event: keyof typeof speech | 'delivered-group') {
      if (emitted) return;
      if (event === 'delivered-group') deliveredGroups++;
      else speech[event]++;
    },
    finish(value: RoomGameUsageSummary['reason']) {
      if (reason) return;
      reason = value;
      controller.abort();
      if (!pending) { emit(); return; }
      timer = setTimeout(emit, 1000);
    },
  };
}
export type RoomGameUsage = ReturnType<typeof createRoomGameUsage>;
