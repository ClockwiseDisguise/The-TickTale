import type { ModelRequestInfo, ModelRequestObserver } from '@ticktale/llm';

interface UsageTotals {
  requests: number;
  receipts: number;
  inputTokens: number;
  outputTokens: number;
}
interface UsageBucket extends UsageTotals, ModelRequestInfo {}
export interface SoloGameUsageSummary extends UsageTotals {
  readonly soloId: string;
  readonly reason: 'finished' | 'restart' | 'shutdown';
  readonly unknownUsageRequests: number;
  readonly pendingRequests: number;
  readonly coverage: number;
  readonly buckets: readonly UsageBucket[];
  readonly speech: Readonly<Record<'opportunities' | 'silent' | 'expired' | 'delivered', number>>;
  readonly deliveredGroups: number;
  readonly deliveredBubbles: number;
}

/** Per-session counters. Finalization bounds the wait for cancelled provider calls. */
export function createSoloGameUsage(soloId: string, report?: (summary: SoloGameUsageSummary) => void) {
  const controller = new AbortController();
  const buckets = new Map<string, UsageBucket>();
  const speech = { opportunities: 0, silent: 0, expired: 0, delivered: 0 };
  let deliveredGroups = 0;
  let pending = 0;
  let reason: SoloGameUsageSummary['reason'] | undefined;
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
    const summary: SoloGameUsageSummary = { soloId, reason, ...totals,
      unknownUsageRequests: totals.requests - totals.receipts, pendingRequests: pending,
      coverage: totals.requests ? totals.receipts / totals.requests : 1,
      buckets: [...buckets.values()].map(bucket => ({ ...bucket })), speech: { ...speech },
      deliveredGroups, deliveredBubbles: speech.delivered };
    try { report?.(summary); } catch { /* Diagnostics cannot interrupt game shutdown. */ }
  }
  const onRequest: ModelRequestObserver = info => {
    if (emitted) return () => {};
    const key = JSON.stringify([info.model, info.task, info.attempt]);
    let bucket = buckets.get(key);
    if (!bucket) {
      bucket = { ...info, requests: 0, receipts: 0, inputTokens: 0, outputTokens: 0 };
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
    onRequest,
    signal: controller.signal,
    noteSpeech(event: keyof typeof speech | 'delivered-group') {
      if (emitted) return;
      if (event === 'delivered-group') deliveredGroups++;
      else speech[event]++;
    },
    finish(value: SoloGameUsageSummary['reason']) {
      if (reason) return;
      reason = value;
      controller.abort();
      if (!pending) { emit(); return; }
      timer = setTimeout(emit, 1000);
    },
  };
}
export type SoloGameUsage = ReturnType<typeof createSoloGameUsage>;
