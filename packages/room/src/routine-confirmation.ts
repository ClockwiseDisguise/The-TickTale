import type { DecisionGateway, PendingDecision } from '@ticktale/core';

/** Captures policy when a question opens; changing settings never answers an old question. */
export function createRoutineConfirmationControl(gateway: DecisionGateway, changed: () => void, initial = true) {
  let confirmRoutineActions = initial;
  let disposed = false;
  let failed = false;
  const automated = new Set<string>();
  return {
    get confirmRoutineActions() { return confirmRoutineActions; },
    get failed() { return failed; },
    set(value: boolean) {
      if (typeof value !== 'boolean') throw new TypeError('confirmRoutineActions must be boolean');
      confirmRoutineActions = value;
      changed();
    },
    owns(id: string) { return automated.has(id); },
    opened(decision: PendingDecision) {
      const question = decision.question as { confirmationPolicy?: string; form?: { type?: string } };
      if (disposed || failed || confirmRoutineActions || decision.kind !== 'storyteller'
        || decision.ownerSeat !== undefined || question.confirmationPolicy !== 'routine'
        || question.form?.type !== 'confirmation') return;
      automated.add(decision.id);
      // The wrapper has to finish registering the opened decision before it is answered.
      void Promise.resolve().then(() => {
        if (disposed || !gateway.pending().some(pending => pending.id === decision.id)) return;
        gateway.answer(decision.id, { confirmed: true });
      }).catch(() => { failed = true; }).finally(changed);
    },
    dispose() { disposed = true; automated.clear(); },
  };
}
