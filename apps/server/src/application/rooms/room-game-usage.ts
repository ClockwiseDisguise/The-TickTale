import type { ModelRequestInfo, ModelRequestObserver } from '@ticktale/llm';
import type { SpeechCompletion } from '../ai-player/runtime/speech-types.js';

interface UsageTotals { requests: number; receipts: number; inputTokens: number; outputTokens: number }
type SpeechOutcome = 'delivered' | 'silent' | 'failed' | 'cancelled' | 'expired';
type SpeechCostOutcome = SpeechOutcome | 'unconfirmed' | 'unlinked';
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
    readonly knowledgeSha256: string; readonly playerBundleSha256: string; readonly playerProtocol: string; readonly protocolVersion: number };
  readonly roomId: string;
  readonly gameId: string;
  readonly playerBundle?: { readonly playerBundleSha256: string; readonly playerProtocol: string; readonly promptDigest: string; readonly contentDigest: string; readonly rulesDigest: string };
  readonly playerAdmission?: Readonly<{ admitted: number; denied: number; queuedRequired: number; cancelledWaiting: number;
    estimatedInputTokens: number; maxOutputTokens: number; aiWhisperDays: number; aiWhisperAttempts: number }>;
  readonly reason: 'finished' | 'restart' | 'shutdown';
  readonly unknownUsageRequests: number;
  readonly pendingRequests: number;
  readonly coverage: number;
  readonly buckets: readonly UsageBucket[];
  readonly speech: Readonly<Record<'opportunities' | SpeechOutcome, number>>;
  readonly speechCost: Readonly<Record<SpeechCostOutcome, Readonly<UsageTotals>>>;
}

export function createRoomGameUsage(roomId: string, gameId: string, report?: (summary: RoomGameUsageSummary) => void,
  playerBundle?: RoomGameUsageSummary['playerBundle'], playerAdmission?: () => NonNullable<RoomGameUsageSummary['playerAdmission']>) {
  const controller = new AbortController();
  const buckets = new Map<string, UsageBucket>();
  const chatCosts = new Map<string, UsageTotals>();
  const outcomes = new Map<string, SpeechOutcome>();
  const unlinked = emptyTotals();
  const speech = { opportunities: 0, delivered: 0, silent: 0, failed: 0, cancelled: 0, expired: 0 };
  let pending = 0;
  let settling = 0;
  let reason: RoomGameUsageSummary['reason'] | undefined;
  let emitted = false;
  let resolveDrain!: () => void;
  const drained = new Promise<void>(resolve => { resolveDrain = resolve; });
  function emit() {
    if (emitted || !reason || pending || settling) return;
    emitted = true;
    const totals = emptyTotals();
    for (const bucket of buckets.values()) addTotals(totals, bucket);
    const speechCost = { delivered: emptyTotals(), silent: emptyTotals(), failed: emptyTotals(), cancelled: emptyTotals(),
      expired: emptyTotals(), unconfirmed: emptyTotals(), unlinked };
    for (const [key, cost] of chatCosts) addTotals(speechCost[outcomes.get(key) ?? 'unconfirmed'], cost);
    const summary: RoomGameUsageSummary = { roomId, gameId, reason, ...totals, playerBundle, playerAdmission: playerAdmission?.(),
      unknownUsageRequests: totals.requests - totals.receipts, pendingRequests: pending,
      coverage: totals.requests ? totals.receipts / totals.requests : 1,
      buckets: [...buckets.values()].map(bucket => ({ ...bucket })), speech: { ...speech }, speechCost };
    try { report?.(summary); } catch { /* Telemetry is independent of physical request settlement. */ }
    resolveDrain();
  }
  const observe = (actorId: string, day: number): ModelRequestObserver => (info, origin) => {
    if (emitted) return () => {};
    const key = JSON.stringify([actorId, day, info.model, info.task, info.attempt]);
    let bucket = buckets.get(key);
    if (!bucket) {
      bucket = { ...info, actorId, day, ...emptyTotals() };
      buckets.set(key, bucket);
    }
    const targets: UsageTotals[] = [bucket];
    if (info.task === 'public-chat' || info.task === 'human-private-chat' || info.task === 'ai-private-chat') {
      const id = origin?.speechOpportunityId;
      if (id) {
        const key = JSON.stringify([actorId, id]);
        const costs = chatCosts.get(key) ?? emptyTotals();
        chatCosts.set(key, costs);
        targets.push(costs);
      } else targets.push(unlinked);
    }
    for (const target of targets) target.requests++;
    pending++;
    let complete = false;
    return receipt => {
      if (complete) return;
      complete = true;
      pending--;
      if (receipt.usage) for (const target of targets) {
        target.receipts++;
        target.inputTokens += receipt.usage.inputTokens;
        target.outputTokens += receipt.usage.outputTokens;
      }
      emit();
    };
  };
  return {
    observe, signal: controller.signal,
    trackSettlement(work: Promise<void>) {
      settling++;
      const complete = () => { settling--; emit(); };
      void work.then(complete, complete);
    },
    abort() { controller.abort(); },
    onSchedule() { speech.opportunities++; },
    onComplete(event: Pick<SpeechCompletion, 'playerId' | 'requestId' | 'kind'>) {
      const key = JSON.stringify([event.playerId, event.requestId]);
      if (outcomes.has(key)) return;
      const outcome = event.kind === 'speech-ready' ? 'delivered' : event.kind;
      outcomes.set(key, outcome);
      speech[outcome]++;
    },
    finish(value: RoomGameUsageSummary['reason']) {
      reason ??= value;
      controller.abort();
      emit();
      return drained;
    },
  };
}
export type RoomGameUsage = ReturnType<typeof createRoomGameUsage>;
