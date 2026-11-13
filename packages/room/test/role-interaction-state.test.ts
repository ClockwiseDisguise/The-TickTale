import { expect, it } from 'vitest';
import type { DecisionId, JournalEntry, PendingDecision } from '@ticktale/core';
import { createRoleInteractionState } from '../src/role-interaction-state.js';

function choice(id = 'choice'): PendingDecision {
  return { id: id as DecisionId, kind: 'choose', ownerSeat: 1, question: { type: 'choosePlayer', roleId: 'ravenkeeper' } };
}
function delivery(seq: number, event: JournalEntry['event'], overrides: Partial<JournalEntry> = {}): JournalEntry {
  return { id: `entry-${seq}`, seq, day: 1, phase: 'night', category: 'ability',
    audience: { kind: 'seat', seat: 1 }, actionId: 'death-action', event, ...overrides };
}
const acceptedChoice = delivery(1, { type: 'choice.made', chooserSeat: 1, displayRole: 'ravenkeeper', choiceKind: 'player', selection: { seats: [2] } });
const receipt = delivery(2, { type: 'information.received', recipientSeat: 1, channel: 'ability', displayRole: 'ravenkeeper',
  actualMessage: { type: 'playerRole', player: { seat: 2 }, role: 'empath' } });
function submitted() {
  const ledger = createRoleInteractionState(() => 'ravenkeeper');
  ledger.opened(choice(), 2);
  ledger.answered(choice(), [2]);
  ledger.delivered(acceptedChoice);
  return ledger;
}

it.each([
  ['another action', { actionId: 'other-action' }],
  ['another recipient', { audience: { kind: 'seat', seat: 2 }, event: { ...receipt.event, recipientSeat: 2 } }],
  ['setup information', { event: { ...receipt.event, channel: 'setup' } }],
  ['another role', { event: { ...receipt.event, displayRole: 'empath' } }],
  ['another night', { day: 2 }],
] as const)('does not complete a submitted choice from %s', (_label, overrides) => {
  const ledger = submitted();
  ledger.delivered({ ...receipt, ...overrides } as JournalEntry);
  expect(ledger.project(false, 1)[0]!.state).toBe('submitted');
});

it('does not complete an old identity instance from a delayed own ability receipt', () => {
  const ledger = submitted();
  ledger.identityChanged(1);
  ledger.delivered(receipt);
  expect(ledger.project(false, 1)[0]!.state).toBe('submitted');
});

it('keeps received actions separate and ignores replayed earlier choice and receipt entries', () => {
  const ledger = submitted();
  ledger.delivered(receipt);
  ledger.opened(choice('second'), 2);
  ledger.answered(choice('second'), [3]);
  ledger.delivered(acceptedChoice);
  ledger.delivered(receipt);
  expect(ledger.project(false, 1)).toMatchObject([
    { state: 'received', targets: [2] }, { state: 'submitted', targets: [3] },
  ]);
  ledger.delivered({ ...acceptedChoice, seq: 3, actionId: 'second-action' });
  ledger.delivered({ ...receipt, seq: 4 });
  expect(ledger.project(false, 1)[1]!.state).toBe('submitted');
  ledger.delivered({ ...receipt, seq: 5, actionId: 'second-action' });
  expect(ledger.project(false, 1)[1]!.state).toBe('received');
});

it('does not bind a later choice to an earlier optional choice that was passed', () => {
  const ledger = createRoleInteractionState(() => 'ravenkeeper');
  ledger.opened(choice(), 2);
  ledger.answered(choice(), []);
  ledger.delivered(delivery(1, { type: 'choice.passed', chooserSeat: 1, displayRole: 'ravenkeeper', choiceKind: 'player' }));
  ledger.complete(2);
  ledger.opened(choice('second'), 2);
  ledger.answered(choice('second'), [2]);
  ledger.delivered({ ...acceptedChoice, seq: 2, actionId: 'second-action' });
  ledger.delivered({ ...receipt, seq: 3, actionId: 'second-action' });
  expect(ledger.project(false, 1)).toMatchObject([
    { state: 'completed', targets: [] }, { state: 'received', targets: [2] },
  ]);
});
