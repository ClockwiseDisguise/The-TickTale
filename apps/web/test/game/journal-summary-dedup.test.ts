import { expect, it } from 'vitest';
import { summarizeJournal } from '../../src/features/game/journal/journalSummary';
import { journalEntry } from '../fixtures/journal';

it.each([true, false])('shows a single death for an execution, then keeps a later revival (settlement: %s)', settlement => {
  const metadata = { phase: 'day' as const, day: 1 };
  const rows = summarizeJournal([
    journalEntry(1, { type: 'death.resolved', seat: 6, outcome: 'killed', sourceSeat: 5, tags: ['execution'], preventedBy: [] }, metadata),
    journalEntry(2, { type: 'life.announced', seat: 6, alive: false }, metadata),
    journalEntry(3, { type: 'execution.resolved', seat: 6, died: true }, metadata),
    journalEntry(4, { type: 'life.announced', seat: 6, alive: true }, metadata),
  ], { storyteller: true, settlement });
  expect(rows.map(row => row.text)).toEqual([expect.stringContaining('处决'), expect.stringMatching(/复活|存活/)]);
});

it.each([true, false])('combines legacy bluff selection and delivery (action start: %s)', withStart => {
  const action = { actionId: 'summoner-bluffs', actorSeat: 13 };
  const entries = [
    ...(withStart ? [journalEntry(1, { type: 'action.started', role: 'summoner', abilityKey: 'bluffs', mode: 'actual' }, action)] : []),
    journalEntry(2, { type: 'ruling.made', role: 'summoner', abilityKey: 'decision', rule: 'freeform', answer: ['pixie', 'acrobat', 'courtier'] }, action),
    journalEntry(3, { type: 'information.received', recipientSeat: 13, channel: 'setup', actualMessage: { type: 'demonBluffs', bluffs: ['pixie', 'acrobat', 'courtier'] } }, { actionId: action.actionId }),
  ];
  const rows = summarizeJournal(entries, { storyteller: true });
  expect(rows).toHaveLength(1);
  expect(rows[0]!.text).toContain('伪装角色');
  expect(rows[0]!.text).not.toMatch(/说书人为|选定了/);
  expect(rows[0]!.entries).toHaveLength(entries.length);
});

it('combines an implicit ability confirmation with its receipt even when the old receipt has no actor', () => {
  const entries = [
    journalEntry(1, { type: 'ruling.made', role: 'alchemist', abilityKey: 'decision', rule: 'freeform', answer: true }, { actionId: 'alchemist-learn', actorSeat: 9 }),
    journalEntry(2, { type: 'information.received', recipientSeat: 9, displayRole: 'alchemist', channel: 'ability', actualMessage: { type: 'roleInPlay', role: 'witch' } }, { actionId: 'alchemist-learn' }),
  ];
  const rows = summarizeJournal(entries, { storyteller: true });
  expect(rows).toHaveLength(1);
  expect(rows[0]!.text).toContain('女巫');
  expect(rows[0]!.text).not.toContain('裁定');
  expect(rows[0]!.entries).toHaveLength(2);
});

it.each([
  ['king', { type: 'kingKnown' as const, player: { seat: 1 } }],
  ['boffin', { type: 'abilityGrant' as const, role: 'monk', direction: 'received' as const }],
])('combines %s cross-seat delivery with its administrative confirmation', (role, actualMessage) => {
  const action = { actionId: `notice-${role}`, actorSeat: 1 };
  const entries = [
    journalEntry(1, { type: 'action.started', role, abilityKey: 'notice', mode: 'actual' }, action),
    journalEntry(2, { type: 'ruling.made', role, abilityKey: 'notice', rule: 'freeform', answer: true }, action),
    journalEntry(3, { type: 'information.received', recipientSeat: 5, channel: 'ability', actualMessage }, { actionId: action.actionId }),
    journalEntry(4, { type: 'action.resolved', role, abilityKey: 'notice', outcome: 'effective' }, action),
  ];
  const rows = summarizeJournal(entries, { storyteller: true });
  expect(rows).toHaveLength(1);
  expect(rows[0]!.text).toContain('5号');
  expect(rows[0]!.text).not.toMatch(/5号国王|5号科学怪人/);
  expect(rows[0]!.text).not.toMatch(/已完成|说书人确认/);
  expect(rows[0]!.entries).toHaveLength(4);
});

it('retains poisoning consequences when a cross-seat warning shares the action', () => {
  const action = { actionId: 'widow-poison', actorSeat: 1 };
  const entries = [
    journalEntry(1, { type: 'action.started', role: 'widow', abilityKey: 'poison', mode: 'actual' }, action),
    journalEntry(2, { type: 'choice.made', chooserSeat: 1, displayRole: 'widow', choiceKind: 'player', selection: { seats: [2] } }, action),
    journalEntry(3, { type: 'effect.changed', role: 'widow', sourceSeat: 1, targetSeat: 2, kind: 'poisoned', state: 'active', effectId: 'widow-poison' }, action),
    journalEntry(4, { type: 'information.received', recipientSeat: 5, channel: 'ability', actualMessage: { type: 'roleInPlay', role: 'widow' } }, { actionId: action.actionId }),
    journalEntry(5, { type: 'action.resolved', role: 'widow', abilityKey: 'poison', outcome: 'effective', targetSeat: 2 }, action),
  ];
  const rows = summarizeJournal(entries, { storyteller: true });
  expect(rows).toHaveLength(1);
  expect(rows[0]!.text).toContain('对2号的毒已施加');
  expect(rows[0]!.text).toContain('5号得知');
  expect(rows[0]!.text).not.toContain('5号寡妇');
  expect(rows[0]!.entries).toHaveLength(5);
});

it('retains every recipient message when an action has both its own receipt and a side notice', () => {
  const action = { actionId: 'own-and-side', actorSeat: 1 };
  const entries = [
    journalEntry(1, { type: 'action.started', role: 'widow', abilityKey: 'notice', mode: 'actual' }, action),
    journalEntry(2, { type: 'information.received', recipientSeat: 1, channel: 'ability', actualMessage: { type: 'roleInPlay', role: 'monk' } }, { actionId: action.actionId }),
    journalEntry(3, { type: 'information.received', recipientSeat: 5, channel: 'ability', actualMessage: { type: 'roleInPlay', role: 'widow' } }, { actionId: action.actionId }),
  ];
  const rows = summarizeJournal(entries, { storyteller: true });
  expect(rows).toHaveLength(1);
  expect(rows[0]!.text).toContain('僧侣');
  expect(rows[0]!.text).toContain('寡妇');
  expect(rows[0]!.text).toContain('5号');
  expect(rows[0]!.entries).toHaveLength(3);
});

it('does not label a foreign recipient as the source role when they receive multiple messages', () => {
  const action = { actionId: 'multiple-gift-notices', actorSeat: 1 };
  const entries = [
    journalEntry(1, { type: 'action.started', role: 'boffin', abilityKey: 'grantAbility', mode: 'actual' }, action),
    journalEntry(2, { type: 'information.received', recipientSeat: 5, channel: 'ability', actualMessage: { type: 'abilityGrant', role: 'monk', direction: 'received' } }, { actionId: action.actionId }),
    journalEntry(3, { type: 'information.received', recipientSeat: 5, channel: 'ability', actualMessage: { type: 'abilityState', active: true } }, { actionId: action.actionId }),
  ];
  const rows = summarizeJournal(entries, { storyteller: true });
  expect(rows).toHaveLength(1);
  expect(rows[0]!.text).toContain('5号得知');
  expect(rows[0]!.text).toContain('僧侣');
  expect(rows[0]!.text).not.toContain('5号科学怪人');
  expect(rows[0]!.entries).toHaveLength(3);
});

it('does not show successful system bookkeeping without any delivered information', () => {
  const action = { actionId: 'system-recognition', actorSeat: 3 };
  const entries = [
    journalEntry(1, { type: 'action.started', role: 'system-evil-information', abilityKey: 'recognition:initial', mode: 'actual', system: true }, action),
    journalEntry(2, { type: 'action.resolved', role: 'system-evil-information', abilityKey: 'recognition:initial', outcome: 'effective' }, action),
  ];
  expect(summarizeJournal(entries, { storyteller: true })).toEqual([]);
  expect(summarizeJournal(entries.slice(1), { storyteller: true }, entries)).toEqual([]);
  const pending = summarizeJournal(entries.slice(0, 1), { storyteller: true });
  expect(pending[0]!.text).toContain('邪恶互认');
  expect(pending[0]!.text).not.toMatch(/system-|recognition:initial/);
  expect(summarizeJournal([journalEntry(3, { type: 'action.resolved', role: 'system-evil-information', abilityKey: 'recognition:initial', outcome: 'effective' })], { storyteller: true })).toEqual([]);
});

it('removes a covered confirmation across a public boundary without moving the receipt before that boundary', () => {
  const action = { actionId: 'late-receipt', actorSeat: 9 };
  const entries = [
    journalEntry(1, { type: 'ruling.made', role: 'alchemist', abilityKey: 'decision', rule: 'freeform', answer: true }, action),
    journalEntry(2, { type: 'ability.announced', text: '公开消息' }),
    journalEntry(3, { type: 'information.received', recipientSeat: 9, displayRole: 'alchemist', channel: 'ability', actualMessage: { type: 'roleInPlay', role: 'witch' } }, action),
  ];
  const rows = summarizeJournal(entries, { storyteller: true });
  expect(rows).toHaveLength(2);
  expect(rows[0]!.text).toBe('公开消息。');
  expect(rows[1]!.text).toContain('女巫');
  expect(rows[1]!.entries.map(entry => entry.id)).toEqual(['j3']);
});

it('keeps two independent actions even when their displayed choices are identical', () => {
  const entries = [1, 2].flatMap((number, index) => [
    journalEntry(index * 2 + 1, { type: 'choice.made', chooserSeat: 6, displayRole: 'witch', choiceKind: 'player', selection: { seats: [5] } }, { actionId: `curse-${number}`, actorSeat: 6 }),
    journalEntry(index * 2 + 2, { type: 'action.resolved', role: 'witch', abilityKey: 'curse', outcome: 'effective' }, { actionId: `curse-${number}`, actorSeat: 6 }),
  ]);
  const rows = summarizeJournal(entries, { storyteller: true });
  expect(rows).toHaveLength(2);
  expect(rows[0]!.text).toBe(rows[1]!.text);
});

it('places the red herring setup before the divination summary from the same action', () => {
  const action = { actionId: 'fortune-divination', actorSeat: 1 };
  const entries = [
    journalEntry(1, { type: 'action.started', role: 'fortuneteller', abilityKey: 'divination', mode: 'actual' }, action),
    journalEntry(2, { type: 'ruling.made', role: 'fortuneteller', abilityKey: 'divination', rule: 'choosePlayer', answer: [2] }, action),
    journalEntry(3, { type: 'setup.applied', role: 'fortuneteller', abilityKey: 'divination', rule: 'redHerring', targetSeat: 2 }, action),
    journalEntry(4, { type: 'choice.made', chooserSeat: 1, displayRole: 'fortuneteller', choiceKind: 'player', selection: { seats: [3, 4] } }, action),
    journalEntry(5, { type: 'information.received', recipientSeat: 1, displayRole: 'fortuneteller', channel: 'ability', actualMessage: { type: 'demonAmongTwo', players: [{ seat: 3 }, { seat: 4 }], yes: false } }, action),
    journalEntry(6, { type: 'action.resolved', role: 'fortuneteller', abilityKey: 'divination', outcome: 'effective' }, action),
  ];
  const rows = summarizeJournal(entries, { storyteller: true });
  expect(rows).toHaveLength(2);
  expect(rows[0]!.text).toContain('占卜干扰项');
  expect(rows[1]!.text).toContain('占卜3号和4号');
  expect(rows.flatMap(row => row.entries).map(entry => entry.id).sort()).toEqual(entries.map(entry => entry.id).sort());
});

it.each([['witch', 'curse'], ['fearmonger', 'fear'], ['devilsadvocate', 'protect-execution'], ['poisoner', 'poison']])(
  'does not repeat a successful %s choice with an administrative completion', (role, abilityKey) => {
    const action = { actionId: `choice-${role}`, actorSeat: 6 };
    const entries = [
      journalEntry(1, { type: 'action.started', role, abilityKey, mode: 'actual' }, action),
      journalEntry(2, { type: 'choice.made', chooserSeat: 6, displayRole: role, choiceKind: 'player', selection: { seats: [5] } }, action),
      journalEntry(3, { type: 'ruling.made', role, abilityKey, rule: 'freeform', answer: true }, action),
      journalEntry(4, { type: 'action.resolved', role, abilityKey, outcome: 'effective', targetSeat: 5 }, action),
    ];
    const [row] = summarizeJournal(entries, { storyteller: true });
    expect(row!.text).toContain('5号');
    expect(row!.text).not.toMatch(/已完成|说书人确认/);
    expect(row!.entries).toHaveLength(4);
  });

it('keeps failures, delayed effects, genuine madness rulings and separate actions', () => {
  const entries = [
    journalEntry(1, { type: 'choice.made', chooserSeat: 6, displayRole: 'witch', choiceKind: 'player', selection: { seats: [5] } }, { actionId: 'first', actorSeat: 6 }),
    journalEntry(2, { type: 'action.resolved', role: 'witch', abilityKey: 'curse', outcome: 'ineffective', reason: 'impaired', targetSeat: 5 }, { actionId: 'first', actorSeat: 6 }),
    journalEntry(3, { type: 'choice.made', chooserSeat: 6, displayRole: 'pukka', choiceKind: 'player', selection: { seats: [5] } }, { actionId: 'second', actorSeat: 6 }),
    journalEntry(4, { type: 'action.resolved', role: 'pukka', abilityKey: 'poison', outcome: 'scheduled', targetSeat: 5 }, { actionId: 'second', actorSeat: 6 }),
    journalEntry(5, { type: 'ruling.made', role: 'cerenovus', abilityKey: 'madness', rule: 'freeform', answer: true }, { actionId: 'third', actorSeat: 3 }),
  ];
  const rows = summarizeJournal(entries, { storyteller: true });
  expect(rows).toHaveLength(3);
  expect(rows[0]!.text).toContain('无效');
  expect(rows[1]!.text).toContain('后续夜晚结算');
  expect(rows[2]!.text).toContain('处决');
});
