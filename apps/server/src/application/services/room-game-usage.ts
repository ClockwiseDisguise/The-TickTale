import type { ModelRequestInfo, ModelRequestObserver } from '@ticktale/llm';

interface UsageTotals {
  requests: number;
  receipts: number;
  inputTokens: number;
  outputTokens: number;
}
export type RoomSpeechOutcome = 'complete' | 'partial' | 'silent';
type SpeechCostOutcome = RoomSpeechOutcome | 'unconfirmed' | 'unlinked';

const emptyTotals = (): UsageTotals => ({ requests: 0, receipts: 0, inputTokens: 0, outputTokens: 0 });
function addTotals(target: UsageTotals, source: UsageTotals) {
  target.requests += source.requests;
  target.receipts += source.receipts;
  target.inputTokens += source.inputTokens;
  target.outputTokens += source.outputTokens;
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
  readonly speechCost: Readonly<Record<SpeechCostOutcome, Readonly<UsageTotals>>>;
  readonly deliveredGroups: number;
  readonly deliveredBubbles: number;
}

/** Per-session counters. Finalization bounds the wait for cancelled provider calls. */
export function createRoomGameUsage(roomId: string, gameId: string, report?: (summary: RoomGameUsageSummary) => void, presets?: RoomGameUsageSummary['presets'],
  playerAdmission?: () => NonNullable<RoomGameUsageSummary['playerAdmission']>) {
  const controller = new AbortController();
  const buckets = new Map<string, UsageBucket>();
  const chatCosts = new Map<string, { totals: UsageTotals; outcome: SpeechCostOutcome }>();
  const unlinkedChat = emptyTotals();
  function chatTotals(actorId: string, info: ModelRequestInfo, opportunityId?: string) {
    if (info.task !== 'public-chat' && info.task !== 'human-private-chat' && info.task !== 'ai-private-chat') return;
    if (!opportunityId) return unlinkedChat;
    const key = JSON.stringify([actorId, opportunityId]);
    let row = chatCosts.get(key);
    if (!row) {
      row = { totals: emptyTotals(), outcome: 'unconfirmed' };
      chatCosts.set(key, row);
    }
    return row.totals;
  }
  const speech = { opportunities: 0, silent: 0, expired: 0, delivered: 0 };
  let deliveredGroups = 0;
  const unanswered = new Map<string, number>();
  const recentlyAnswered = new Set<string>();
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
    const totals = emptyTotals();
    for (const bucket of buckets.values()) addTotals(totals, bucket);
    const speechCost = {complete: emptyTotals(), partial: emptyTotals(), silent: emptyTotals(), unconfirmed: emptyTotals(), unlinked: unlinkedChat};
    for (const row of chatCosts.values()) addTotals(speechCost[row.outcome], row.totals);
    chatCosts.clear();
    const sorted = [...latencies].sort((a, b) => a - b);
    const percentile = (fraction: number) => sorted.length ? sorted[Math.ceil(fraction * sorted.length) - 1]! : null;
    const summary: RoomGameUsageSummary = { roomId, gameId, reason, ...totals, ...(presets ? { presets } : {}), ...(playerAdmission ? {playerAdmission: playerAdmission()} : {}),
      unknownUsageRequests: totals.requests - totals.receipts, pendingRequests: pending,
      coverage: totals.requests ? totals.receipts / totals.requests : 1,
      buckets: [...buckets.values()].map(bucket => ({ ...bucket })), speech: { ...speech },
      humanQuestions: { asked, answered, unanswered: asked - answered, latencySamples: sorted.length, p50Ms: percentile(0.5), p90Ms: percentile(0.9) },
      speechCost, deliveredGroups, deliveredBubbles: speech.delivered };
    try { report?.(summary); } catch { /* Diagnostics cannot interrupt game shutdown. */ }
  }
  const observe = (actorId: string, day: number): ModelRequestObserver => (info, origin) => {
    if (reason || emitted) return () => {};
    const key = JSON.stringify([actorId, day, info.model, info.task, info.attempt]);
    let bucket = buckets.get(key);
    if (!bucket) {
      bucket = { ...info, actorId, day, requests: 0, receipts: 0, inputTokens: 0, outputTokens: 0 };
      buckets.set(key, bucket);
    }
    const chat = chatTotals(actorId, info, origin?.speechOpportunityId);
    const targets = chat ? [bucket, chat] : [bucket];
    for (const target of targets) target.requests++;
    pending++;
    let complete = false;
    return receipt => {
      if (complete || emitted) return;
      complete = true;
      pending--;
      if (receipt.usage) {
        for (const target of targets) {
          target.receipts++;
          target.inputTokens += receipt.usage.inputTokens;
          target.outputTokens += receipt.usage.outputTokens;
        }
      }
      if (reason && pending === 0) emit();
    };
  };
  return {
    observe,
    noteSpeechOutcome(actorId: string, opportunityId: string, outcome: RoomSpeechOutcome) {
      if (reason) return;
      const row = chatCosts.get(JSON.stringify([actorId, opportunityId]));
      if (!row || row.outcome === 'complete' || (row.outcome === 'partial' && outcome === 'silent')) return;
      row.outcome = outcome;
    },
    noteHumanQuestion(id: string, at: number) {
      if (reason || unanswered.has(id) || recentlyAnswered.has(id)) return;
      asked++; unanswered.set(id, at);
      if (unanswered.size > 512) unanswered.delete(unanswered.keys().next().value!);
    },
    noteHumanResponse(id: string, at: number) {
      const begin = unanswered.get(id);
      if (begin === undefined || reason) return;
      unanswered.delete(id); answered++;
      recentlyAnswered.add(id);
      if (recentlyAnswered.size > 512) recentlyAnswered.delete(recentlyAnswered.values().next().value!);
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
