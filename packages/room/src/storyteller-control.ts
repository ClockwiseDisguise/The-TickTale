import type { DecisionGateway, PendingDecision } from '@ticktale/core';

type AutomationStatus = 'accepted' | 'rejected' | 'cancelled' | 'unknown';
export type AutomatedDecision = (decision: PendingDecision,
  observeSettlement?: (listener: (status: AutomationStatus) => void) => void) => Promise<unknown>;

export type StorytellerMode = 'human' | 'automated';
export interface StorytellerControlView {
  readonly mode: StorytellerMode;
  readonly version: number;
  readonly available: boolean;
  readonly status: 'idle' | 'waiting' | 'failed';
}

/** Control-plane work never queues behind the engine command awaiting its answer. */
export function createStorytellerControl(gateway: DecisionGateway,
  decide: AutomatedDecision | undefined, changed: () => void) {
  let mode: StorytellerMode = 'human';
  let version = 0;
  let disposed = false;
  let failed = false;
  const attempted = new Set<string>();
  const active = new Set<string>();
  const eligible = (decision: PendingDecision) => decision.kind === 'storyteller' && decision.ownerSeat === undefined
    || !!decision.group && decision.ownerSeat === 0;
  return {
    get view(): StorytellerControlView {
      return { mode, version, available: !!decide, status: failed ? 'failed' : active.size ? 'waiting' : 'idle' };
    },
    setMode(next: StorytellerMode) {
      if (disposed || (next !== 'human' && next !== 'automated') || (next === 'automated' && !decide)) throw new Error('Storyteller mode unavailable');
      if (mode === next) return;
      mode = next; version++; failed = false; attempted.clear(); active.clear(); changed();
    },
    fail() { version++; failed = true; active.clear(); changed(); },
    retry() {
      if (disposed || mode !== 'automated' || !decide || !failed) throw new Error('No failed automated decision to retry');
      version++;
      failed = false;
      attempted.clear();
      active.clear();
      changed();
    },
    pump() {
      if (disposed || failed || mode !== 'automated' || !decide) return;
      for (const decision of gateway.pending().filter(eligible)) {
        if (attempted.has(decision.id)) continue;
        attempted.add(decision.id); active.add(decision.id);
        const generation = version;
        const current = () => !disposed && !failed && generation === version && mode === 'automated'
          && gateway.pending().some(pending => pending.id === decision.id && eligible(pending));
        void Promise.resolve().then(async () => {
          if (!current()) return;
          let observer: ((status: AutomationStatus) => void) | undefined;
          let status: AutomationStatus = 'unknown';
          try {
            const answer = await decide(decision, listener => { observer = listener; });
            if (!current()) { status = 'cancelled'; return; }
            try { gateway.answer(decision.id, answer); status = 'accepted'; }
            catch (error) {
              // An onSettled observer can throw after the gateway consumed the answer.
              if (current()) status = 'rejected';
              throw error;
            }
          } finally {
            try { observer?.(status); } catch { /* Observation cannot change gateway outcomes. */ }
          }
        }).catch(() => { if (current()) failed = true; }).finally(() => {
          if (!disposed && generation === version) { active.delete(decision.id); changed(); }
        });
      }
      const pending = new Set(gateway.pending().map(decision => decision.id));
      for (const id of attempted) if (!pending.has(id as PendingDecision['id'])) attempted.delete(id);
    },
    dispose() { disposed = true; version++; active.clear(); attempted.clear(); },
  };
}
