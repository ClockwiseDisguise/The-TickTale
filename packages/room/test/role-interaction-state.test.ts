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
const acceptedChoiceEvent: Extract<JournalEntry['event'], { type: 'choice.made' }> =
  { type: 'choice.made', chooserSeat: 1, displayRole: 'ravenkeeper', choiceKind: 'player', selection: { seats: [2] } };
const acceptedChoice = delivery(1, acceptedChoiceEvent);
const receiptEvent: Extract<JournalEntry['event'], { type: 'information.received' }> =
  { type: 'information.received', recipientSeat: 1, channel: 'ability', displayRole: 'ravenkeeper',
    actualMessage: { type: 'playerRole', player: { seat: 2 }, role: 'empath' } };
const receipt = delivery(2, receiptEvent);
function submitted() {
  const ledger = createRoleInteractionState(() => 'ravenkeeper');
  ledger.opened(choice(), 2);
  ledger.answered(choice(), [2]);
  ledger.delivered(acceptedChoice);
  return ledger;
}

it('keeps player action IDs independent of hidden progress and other seats', () => {
  const baseline = createRoleInteractionState(() => 'ravenkeeper');
  baseline.opened(choice(), 2);
  const variant = createRoleInteractionState(() => 'ravenkeeper');
  variant.opened({id: 'hidden' as DecisionId, kind: 'storyteller', question: {actorSeat: 2, roleId: 'recluse'}}, 2);
  variant.opened({...choice('other'), ownerSeat: 3}, 2);
  variant.opened(choice(), 2);
  expect(variant.project(false, 1)).toEqual(baseline.project(false, 1));
});

it('does not expose Storyteller bluffs through a later player choice in the same Lunatic action', () => {
  const ledger = createRoleInteractionState(() => 'pukka');
  ledger.progress({ id: 'lunatic', night: 1, actorSeat: 1, roleId: 'lunatic', state: 'running', order: 28 });
  const bluffs: PendingDecision = { id: 'bluffs' as DecisionId, kind: 'storyteller',
    question: { actorSeat: 1, roleId: 'lunatic', form: { type: 'bluffs' } } };
  ledger.opened(bluffs, 1);
  ledger.answered(bluffs, ['chef', 'monk', 'butler']);
  ledger.opened({ ...choice(), question: { type: 'choosePlayer', roleId: 'pukka' } }, 1);
  expect(ledger.project(false, 1)[0]?.roleTargets).toEqual([]);
  expect(ledger.project(true, null)[0]?.results).toEqual([['chef', 'monk', 'butler']]);
});

it('holds the submitted receipt through internal completion until released information or public completion', () => {
  const ledger = createRoleInteractionState(() => 'ravenkeeper');
  ledger.progress({id: 'internal:9', night: 2, actorSeat: 1, roleId: 'ravenkeeper', state: 'running', order: 100});
  ledger.opened(choice(), 2);
  ledger.answered(choice(), [2]);
  ledger.delivered(acceptedChoice);
  const submittedView = ledger.project(false, 1);
  ledger.progress({id: 'internal:9', night: 2, actorSeat: 1, roleId: 'ravenkeeper', state: 'completed', order: 100});
  expect(ledger.project(true, null)[0]?.state).toBe('completed');
  expect(ledger.project(false, 1)).toEqual(submittedView);
  ledger.delivered(receipt);
  expect(ledger.project(false, 1)[0]?.state).toBe('received');
  ledger.complete(2);
  expect(ledger.project(false, 1)[0]?.state).toBe('completed');
});

it('completes every visible receipt at the public phase boundary even if the internal action was skipped', () => {
  const ledger = createRoleInteractionState(() => 'ravenkeeper');
  ledger.progress({id: 'internal:9', night: 2, actorSeat: 1, roleId: 'ravenkeeper', state: 'running', order: 100});
  ledger.opened(choice(), 2);
  ledger.answered(choice(), [2]);
  ledger.progress({id: 'internal:9', night: 2, actorSeat: 1, roleId: 'ravenkeeper', state: 'skipped', order: 100});
  ledger.complete(2);
  expect(ledger.project(false, 1)[0]?.state).toBe('completed');
});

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

it('does not bind a delayed accepted choice to an identity that has already changed', () => {
  const ledger = createRoleInteractionState(() => 'ravenkeeper');
  ledger.opened(choice(), 2);
  ledger.answered(choice(), [2]);
  ledger.identityChanged(1);
  ledger.delivered(acceptedChoice);
  expect(ledger.complete(2)).toEqual([]);
});

it('correlates the offered ability role and exposes the stored perceived role in status records', () => {
  const ledger = createRoleInteractionState(() => 'monk');
  ledger.progress({ id: 'internal:9', night: 2, actorSeat: 1, roleId: 'washerwoman', state: 'running', order: 100 });
  ledger.opened(choice(), 2);
  ledger.answered(choice(), [2]);
  ledger.delivered(acceptedChoice);
  expect(ledger.delivered(receipt)).toMatchObject({ roleId: 'monk', state: 'received' });
  expect(ledger.complete(2)).toMatchObject([{ roleId: 'monk', state: 'completed' }]);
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
  ledger.delivered(delivery(3, { ...acceptedChoiceEvent, selection: { seats: [3] } }, { actionId: 'second-action' }));
  ledger.delivered(delivery(4, receipt.event));
  expect(ledger.project(false, 1)[1]!.state).toBe('submitted');
  ledger.delivered(delivery(5, { ...receiptEvent, actualMessage: { type: 'playerRole', player: { seat: 3 }, role: 'empath' } },
    { actionId: 'second-action' }));
  expect(ledger.project(false, 1)[1]!.state).toBe('received');
});

it('accepts distinct receipts with the same content after a higher raw sequence was delivered', () => {
  const ledger = submitted();
  expect(ledger.delivered(receipt)).toMatchObject({ id: 'role-action:1:1:received' });
  ledger.opened(choice('second'), 2);
  ledger.answered(choice('second'), [2]);
  ledger.delivered(delivery(20, { ...acceptedChoiceEvent, chooserSeat: 3 }, { audience: { kind: 'seat', seat: 3 } }));
  const secondAction = { actionId: 'second-action' };
  ledger.delivered(delivery(3, acceptedChoice.event, secondAction));
  expect(ledger.delivered(delivery(4, receipt.event, secondAction))).toMatchObject({ id: 'role-action:1:2:received' });
  expect(ledger.project(false, 1).map(action => action.state)).toEqual(['received', 'received']);
});

it('does not bind a later choice to an earlier optional choice that was passed', () => {
  const ledger = createRoleInteractionState(() => 'ravenkeeper');
  ledger.opened(choice(), 2);
  ledger.answered(choice(), []);
  ledger.delivered(delivery(1, { type: 'choice.passed', chooserSeat: 1, displayRole: 'ravenkeeper', choiceKind: 'player' }));
  ledger.complete(2);
  ledger.opened(choice('second'), 2);
  ledger.answered(choice('second'), [2]);
  ledger.delivered(delivery(2, acceptedChoice.event, { actionId: 'second-action' }));
  ledger.delivered(delivery(3, receipt.event, { actionId: 'second-action' }));
  expect(ledger.project(false, 1)).toMatchObject([
    { state: 'completed', targets: [] }, { state: 'received', targets: [2] },
  ]);
});
