import { expect, it } from 'vitest';
import type { DecisionId, JournalEntry, PendingDecision } from '@ticktale/core';
import { createRoleInteractionState } from '../src/role-interaction-state.js';
import { createActionCardState } from '../src/action-card-state.js';
import { actionCardSchema } from '@ticktale/protocol';

function choice(id = 'choice'): PendingDecision {
  return { id: id as DecisionId, kind: 'choose', ownerSeat: 1, question: { type: 'choosePlayer', roleId: 'ravenkeeper' } };
}
it.each(['parallel', 'sequential'] as const)('identifies only parallel response windows for the storyteller (%s)', mode => {
  const cards = createActionCardState(() => 'witch');
  const decision = { ...choice(), group: { id: 'window-17', seats: [1, 2], mode, visibility: 'sealed' as const } };
  cards.opened(decision, { phase: 'night', day: 1 });
  cards.answered(decision, [2]);
  const host = actionCardSchema.parse(cards.project({ kind: 'storyteller' })[0]);
  if (mode === 'parallel') expect(host).toHaveProperty('storytellerDetails.parallelChoiceId', decision.group.id);
  else expect(host).not.toHaveProperty('storytellerDetails.parallelChoiceId');
  expect(actionCardSchema.parse(cards.project({ kind: 'player', seat: 1 })[0])).not.toHaveProperty('storytellerDetails');
});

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

it('retains the disclosed source on a standalone Alchemist information receipt', () => {
  const cards = createActionCardState(() => 'alchemist');
  cards.observe(delivery(1, { type: 'information.received', recipientSeat: 1, channel: 'ability', displayRole: 'alchemist',
    actualMessage: { type: 'roleInPlay', role: 'witch' } }, { actionId: undefined, actorSeat: 1 }));
  expect(cards.project({ kind: 'storyteller' })[0]).toMatchObject({ displayRoleId: 'alchemist', actorSeat: 1,
    storytellerDetails: { sourceRoleId: 'alchemist', sourceSeat: 1, recipientSeat: 1 } });
});

it('preserves a known acquired choice role and the owner identity when the card was created', () => {
  let identity = 'philosopher';
  const cards = createActionCardState(() => identity);
  cards.opened({ ...choice(), question: { type: 'choosePlayer', roleId: 'monk' } }, { phase: 'night', day: 1 });
  identity = 'other';
  const card = cards.project({ kind: 'player', seat: 1 })[0]!;
  expect(card).toMatchObject({ displayRoleId: 'monk', ownerRoleId: 'philosopher' });
  expect(actionCardSchema.parse(card)).toMatchObject({ ownerRoleId: 'philosopher' });
});

it('preserves a storyteller action owner before a later character change', () => {
  let identity = 'monk';
  const cards = createActionCardState(() => identity);
  cards.observe(delivery(1, { type: 'action.started', abilityKey: 'protection', role: 'monk', mode: 'actual' }, { actorSeat: 1 }));
  identity = 'philosopher';
  cards.observe(delivery(2, acceptedChoiceEvent, { actorSeat: 1 }));
  expect(cards.project({ kind: 'storyteller' })[0]).toMatchObject({ ownerRoleId: 'monk' });
});

it('uses the recorded source identity when a self-transformation is observed later', () => {
  const cards = createActionCardState(() => 'imp');
  cards.observe(delivery(1, { type: 'action.started', abilityKey: 'takeover', role: 'scarlet-woman', sourceRole: 'alchemist', mode: 'actual' }, { actorSeat: 1 }));
  cards.observe(delivery(2, { type: 'action.resolved', abilityKey: 'takeover', role: 'scarlet-woman', outcome: 'effective' }, { actorSeat: 1 }));
  expect(cards.project({ kind: 'storyteller' })[0]).toMatchObject({ ownerRoleId: 'alchemist' });
});

it('marks only initial identity receipts as a separate setup action without changing player delivery', () => {
  const cards = createActionCardState(() => 'washerwoman');
  const event = { type: 'information.received' as const, recipientSeat: 1, channel: 'setup' as const,
    actualMessage: { type: 'identity' as const, role: 'washerwoman', alignment: 'good' as const } };
  const initial = delivery(1, event, { day: 0, actionId: undefined });
  cards.observe(initial); cards.delivered(initial);
  expect(cards.project({ kind: 'player', seat: 1 })).toEqual([]);
  const transformed = delivery(2, { ...event, actualMessage: { ...event.actualMessage, role: 'imp', alignment: 'evil' } }, { day: 0, actionId: 'later-transformation' });
  cards.observe(transformed); cards.delivered(transformed);
  expect(cards.project({ kind: 'storyteller' }).map(card => card.viewer === 'storyteller' ? card.storytellerDetails.questionType : undefined)).toEqual(['initialIdentity', undefined]);
  expect(cards.project({ kind: 'player', seat: 1 })).toMatchObject([{ viewer: 'player', content: { type: 'information', message: { type: 'identity', role: 'imp', alignment: 'evil' } } }]);
});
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

it('retains each accepted step and third-party delivery without exposing truth IDs or hidden progress', () => {
  const cards = createActionCardState(() => 'imp');
  cards.observe(delivery(0, { type:'action.started', role:'barber', abilityKey:'exchange', mode:'actual' },
    { audience: {kind:'truth'}, actorSeat: 5, actionId:'secret-barber-action' }));
  cards.opened({ id: 'barber-choice' as DecisionId, kind: 'choose', ownerSeat: 1, question: {
    type: 'choosePlayer', actorSeat: 1, roleId: 'imp', grantedByOther: true, choiceOperation: 'exchange',
    presentation: { actionId: 'secret-barber-action', groupId: 'hidden-order', stepIndex: 0 },
  } }, { phase: 'night', day: 1 });
  const makeChoice = (seq: number, stepIndex: number, target: number) => delivery(seq,
    { ...acceptedChoiceEvent, displayRole: 'barber', grantedByOther: true, choiceOperation: 'exchange', selection: { seats: [target] } }, {
      actionId: 'secret-barber-action', presentation: { actionId: 'secret-barber-action', groupId: 'hidden-order', stepIndex },
    });
  for (const [seq, target] of [[1, 2], [2, 3], [3, 4]]) {
    const entry = makeChoice(seq!, seq! - 1, target!);
    cards.observe(entry); cards.delivered(entry);
  }
  const thirdParty = delivery(4, { type: 'information.received', recipientSeat: 1, channel: 'ability',
    actualMessage: { type: 'nightwatchmanKnown', player: { seat: 5 } } }, { actionId: 'secret-nightwatchman', actorSeat: 5 });
  cards.observe(thirdParty); cards.delivered(thirdParty);
  const own = cards.project({ kind: 'player', seat: 1 });
  expect(own.map(card => card.content)).toEqual([
    { type: 'selection', seats: [2], roles: [] }, { type: 'selection', seats: [3], roles: [] },
    { type: 'selection', seats: [4], roles: [] }, { type: 'information', message: { type: 'nightwatchmanKnown', player: { seat: 5 } } },
  ]);
  expect(own.slice(0, 3).map(card => card.displayRoleId)).toEqual(['imp', 'imp', 'imp']);
  expect(own.slice(0, 3).every(card => card.grantedByOther)).toBe(true);
  expect(own.slice(0, 3).every(card => card.choiceOperation === 'exchange')).toBe(true);
  expect(own[3]?.grantedByOther).toBeUndefined();
  expect(own[3]?.displayRoleId).toBeUndefined();
  expect(JSON.stringify(own)).not.toMatch(/secret-|hidden-order|barber|storytellerDetails|questionKind|questionType/);
  expect(cards.project({ kind: 'storyteller' })[0]).toMatchObject({
    actorSeat: 1, displayRoleId: 'barber',
    grantedByOther: true, choiceOperation: 'exchange',
    storytellerDetails: { questionKind: 'choose', questionType: 'choosePlayer' },
  });
  expect(cards.project({ kind: 'storyteller' }).at(-1)).toMatchObject({ actorSeat: 5, storytellerDetails: { recipientSeat: 1 } });
  own.forEach(card => expect(actionCardSchema.safeParse(card).success).toBe(true));
  cards.complete('N2', 100);
  expect(cards.project({ kind: 'player', seat: 1 }).map(card => card.stage)).toEqual(['completed', 'completed', 'completed', 'delivered']);
  expect(cards.project({ kind: 'player', seat: 2 })).toEqual([]);
});

it('settles a standalone ruling and attributes a prevented death to its protection source', () => {
  const cards = createActionCardState(() => 'imp');
  const presentation = { actionId: 'attack', groupId: 'night-attack', stepIndex: 0 };
  const decision: PendingDecision = { id: 'registration' as DecisionId, kind: 'storyteller', question: {
    actorSeat: 3, roleId: 'recluse', type: 'registerPlayer', presentation,
  } };
  cards.opened(decision, { phase: 'night', day: 1 });
  cards.observe(delivery(1, { type: 'ruling.made', abilityKey: 'register', role: 'recluse', rule: 'registerPlayer', answer: { alignment: 'good' } },
    { audience: { kind: 'truth' }, actionId: 'attack', presentation }));
  cards.observe(delivery(2, { type: 'death.resolved', seat: 1, outcome: 'prevented', sourceSeat: 5, tags: ['demon'],
    preventedBy: [{ seat: 2, role: 'monk' }] }, { audience: { kind: 'truth' }, actorSeat: 5, actionId: 'attack', presentation: { ...presentation, stepIndex: 1 } }));
  const result = cards.project({ kind: 'storyteller' });
  expect(result[0]).toMatchObject({ stage: 'settled', canSubmit: false });
  expect(result[0]).not.toHaveProperty('decisionId');
  expect(result[1]).toMatchObject({ actorSeat: 2, displayRoleId: 'monk', content: { key: 'history.protected', targets: [1] } });
  result.forEach(card => expect(actionCardSchema.safeParse(card).success).toBe(true));
  expect(cards.project({ kind: 'player', seat: 1 })).toEqual([]);
});

it.each([['informationPlan','value'],['informationPlanFilter','review']] as const)('classifies %s in its typed action-card family', (type, family) => {
  const cards = createActionCardState(() => 'chef');
  cards.opened({id:'typed-plan' as DecisionId,kind:'storyteller',question:{type:'freeform',form:{type},
    actorSeat:1,roleId:'chef',presentation:{actionId:'plan-action',groupId:'night',stepIndex:0}}}, {phase:'night',day:1});
  expect(cards.project({kind:'storyteller'})).toMatchObject([{family,canSubmit:true,
    storytellerDetails:{questionKind:'storyteller',questionType:type}}]);
  expect(cards.project({kind:'player',seat:1})).toEqual([]);
});

it('keeps the target in a storyteller-only result without a separate choice step', () => {
  const cards = createActionCardState(() => 'hermit');
  const source = { actionId: 'declaration', actorSeat: 1, audience: { kind: 'truth' as const } };
  cards.observe(delivery(1, { type: 'action.started', role: 'klutz', abilityKey: 'claim', mode: 'actual' }, source));
  cards.observe(delivery(2, { type: 'action.resolved', role: 'klutz', abilityKey: 'claim', outcome: 'effective', targetSeat: 3 }, source));
  expect(cards.project({ kind: 'storyteller' })).toMatchObject([{ ownerRoleId: 'hermit', content: { type: 'status', targets: [3] } }]);
  expect(cards.project({ kind: 'player', seat: 1 })).toEqual([]);
});

it('keeps an information override on the host card after a private ruling, including when the journal is revealed', () => {
  const cards = createActionCardState(() => 'artist');
  const message = { type: 'artistAnswer' as const, question: '是吗？', answer: 'no' as const };
  const judged = { ...message, answer: 'yes' as const };
  const decision = { id: 'artist' as DecisionId, kind: 'storyteller', question: {
    type: 'freeform', actorSeat: 1, roleId: 'artist', form: { type: 'subjectiveInformation' },
    presentation: { actionId: 'visit', groupId: 'day', stepIndex: 0 }, reference: { informationOverride: 'private' },
  } };
  cards.opened(decision, { phase: 'day', day: 1 });
  cards.answered(decision, { reference: judged, message });
  cards.observe(delivery(1, { type: 'information.rulingRecorded', role: 'artist', abilityKey: 'information',
    policy: 'unrestricted', reference: { reference: judged, message } },
  { phase: 'day', audience: { kind: 'truth' }, actorSeat: 1, actionId: 'visit' }));
  const sent = delivery(2, { type: 'information.received', recipientSeat: 1, displayRole: 'artist',
    channel: 'ability', actualMessage: message }, { phase: 'day', actorSeat: 1, actionId: 'visit' });
  cards.observe(sent);
  cards.delivered(sent);
  expect(cards.project({ kind: 'storyteller' })[0]).toMatchObject({
    storytellerDetails: { reference: { informationOverride: 'private', reference: judged, message } },
  });
  for (const revealed of [false, true]) {
    const player = cards.project({ kind: 'player', seat: 1, revealed });
    expect(player).toMatchObject([{ content: { type: 'information', message } }]);
    expect(JSON.stringify(player)).not.toMatch(/informationOverride|private|yes|storytellerDetails/);
  }
});

it('retains the actual affected seats and recorded facts for automatic passive results', () => {
  const cards = createActionCardState(() => 'minstrel');
  const source = { actionId: 'passive-action', actorSeat: 1, audience: { kind: 'truth' as const } };
  cards.observe(delivery(1, { type: 'action.started', role: 'minstrel', abilityKey: 'drunkenness', mode: 'actual' }, source));
  for (const seat of [2, 3]) cards.observe(delivery(seat, { type: 'effect.changed', effectId: `e${seat}`, targetSeat: seat, sourceSeat: 1, role: 'minstrel', kind: 'drunk', state: 'active' }, source));
  cards.observe(delivery(4, { type: 'action.resolved', role: 'minstrel', abilityKey: 'drunkenness', outcome: 'effective' }, source));
  expect(cards.project({ kind: 'storyteller' })).toMatchObject([{ content: { type: 'status', targets: [2, 3] },
    storytellerDetails: { relatedEvents: [{ targetSeat: 2 }, { targetSeat: 3 }] } }]);
  cards.observe(delivery(5, { type: 'effect.changed', effectId: 'lifecycle', targetSeat: 3, sourceSeat: 5, role: 'minstrel', kind: 'drunk', state: 'ended' },
    { actionId: 'lifecycle-without-action-start', audience: { kind: 'truth' } }));
  expect(cards.project({ kind: 'storyteller' }).at(-1)).toMatchObject({ actorSeat: 5, displayRoleId: 'minstrel' });
  expect(cards.project({ kind: 'player', seat: 2 })).toEqual([]);
});

it.each([
  { type: 'informationPlan', form: { type: 'informationPlan', plan: { id: 'plan', revision: 2, options: [{ id: 'no', message: { type: 'demonAmongTwo', players: [{ seat: 2 }, { seat: 3 }], yes: false } }] } },
    answer: { planId: 'plan', revision: 2, optionId: 'no' }, message: { type: 'demonAmongTwo', players: [{ seat: 2 }, { seat: 3 }], yes: false } },
  { type: 'savantInformation', form: { type: 'savantInformation' }, answer: { type: 'savantStatements', statements: ['甲', '乙'], truths: [true, false] }, message: { type: 'savantStatements', statements: ['甲', '乙'] } },
  { type: 'fishermanAdvice', form: { type: 'fishermanAdvice' }, answer: { type: 'fishermanAdvice', advice: '先讨论公开信息。', helpsTeamWin: true }, message: { type: 'fishermanAdvice', advice: '先讨论公开信息。' } },
])('records the accepted $type message separately from private answer evidence', ({ form, answer, message }) => {
  const cards = createActionCardState(() => 'fortuneteller');
  const pending = { id: 'message' as DecisionId, kind: 'storyteller', question: { type: 'freeform', form,
    actorSeat: 1, roleId: 'fortuneteller', presentation: { actionId: 'message-action', groupId: 'night', stepIndex: 0 } } };
  cards.opened(pending, { phase: 'night', day: 1 }); cards.answered(pending, answer);
  expect(cards.project({ kind: 'storyteller' })).toMatchObject([{ content: { type: 'information', message }, stage: 'accepted' }]);
  expect(cards.project({ kind: 'player', seat: 1 })).toEqual([]);
});
