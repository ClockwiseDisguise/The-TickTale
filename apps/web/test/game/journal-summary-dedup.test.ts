import { expect, it } from 'vitest';
import { summarizeJournal } from '../../src/features/game/journal/journalSummary';
import { journalEntry } from '../fixtures/journal';

it.each([true, false])('keeps the exchange separate from the demon attack and never discloses its source to the chooser (%s)', storyteller => {
  const action = { actorSeat: 4, actionId: 'swap' };
  const choice = journalEntry(2, { type: 'choice.made', chooserSeat: 8, displayRole: 'ojo', choiceKind: 'player',
    grantedByOther: true, choiceOperation: 'exchange', selection: { seats: [1, 2] } }, { ...action, actorSeat: 8, audience: {kind:'seat',seat:8} });
  const entries = storyteller ? [
    journalEntry(1, { type: 'action.started', role: 'barber', abilityKey: 'exchange', mode: 'actual' }, action), choice,
  ] : [choice];
  const text = summarizeJournal(entries, storyteller ? { storyteller } : { selfSeat: 8 }).map(row => row.text).join('');
  expect(text).toContain('交换');
  expect(text).not.toMatch(/袭击|杀害/);
  expect(text.includes('理发师')).toBe(storyteller);
});

it('records the display actually opened even when the normal grimoire was replaced', () => {
  const action = { actorSeat: 4, actionId: 'display' };
  const rows = summarizeJournal([
    journalEntry(1, { type: 'action.started', role: 'spy', abilityKey: 'grimoire', mode: 'actual' }, action),
    journalEntry(2, { type: 'grimoire.display', state: 'authorized', recipientSeat: 4 }),
    journalEntry(3, { type: 'action.resolved', role: 'spy', abilityKey: 'grimoire', outcome: 'ineffective' }, action),
    journalEntry(4, { type: 'grimoire.display', state: 'opened', recipientSeat: 4 }),
  ], { storyteller: true });
  expect(rows.map(row => row.text)).toEqual(['4号查看了魔典。']);
});

it('does not forecast another night for an observation and joins matching deaths only', () => {
  const watch = { actorSeat: 3, actionId: 'observation' };
  const attack = { actorSeat: 8, actionId: 'attack' };
  const rows = summarizeJournal([
    journalEntry(1, { type: 'choice.made', chooserSeat: 3, displayRole: 'acrobat', choiceKind: 'player', selection: { seats: [2] } }, watch),
    journalEntry(2, { type: 'action.resolved', role: 'acrobat', abilityKey: 'observe', outcome: 'scheduled' }, watch),
    journalEntry(3, { type: 'choice.made', chooserSeat: 8, displayRole: 'po', choiceKind: 'player', selection: { seats: [1, 2, 4] } }, attack),
    ...[1, 2, 4].map((seat, i) => journalEntry(4+i, { type: 'death.resolved', sourceSeat: 8, seat, outcome: 'killed', tags: ['demon-ability'] }, attack)),
  ], { storyteller: true });
  expect(rows[0]!.text).not.toMatch(/后续|结算/);
  expect(rows[1]!.text.match(/死亡/g)).toHaveLength(1);
});

it('orders the linked deaths by life transitions even when the nested death settles first', () => {
  const rows = summarizeJournal([
    journalEntry(1, { type: 'life.changed', seat: 2, alive: false }),
    journalEntry(2, { type: 'life.changed', seat: 1, alive: false }),
    journalEntry(3, { type: 'death.resolved', seat: 1, sourceSeat: 1, hostSeat: 2, outcome: 'killed', tags: ['pierce'] }),
    journalEntry(4, { type: 'death.resolved', seat: 2, sourceSeat: 5, outcome: 'killed', tags: [] }),
  ], { storyteller: true });
  expect(rows).toHaveLength(2);
  expect(rows[0]!.text).toMatch(/^2号/);
  expect(rows[1]!.text).toContain('宿主2号');
});

it('places an early scheduled action after the revival that makes its receipt possible', () => {
  const action = { actorSeat: 4, actionId: 'learn' };
  const rows = summarizeJournal([
    journalEntry(1, { type: 'action.started', role: 'chef', abilityKey: 'learn', mode: 'actual' }, action),
    journalEntry(2, { type: 'life.changed', seat: 4, alive: true }),
    journalEntry(3, { type: 'information.received', recipientSeat: 4, channel: 'ability', actualMessage: { type: 'evilNeighborPairs', count: 1 } }, action),
  ], { storyteller: true });
  expect(rows[0]!.text).toContain('复活');
  expect(rows[1]!.text).toContain('1');
});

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
  expect(rows[0]!.text).toContain('1号寡妇使2号中毒');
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
  expect(rows[1]!.text).toContain('查验了3号和4号');
  expect(rows.flatMap(row => row.entries).map(entry => entry.id).sort()).toEqual(entries.map(entry => entry.id).sort());
});

it('attributes the Snitch bluffs to their actual source and groups only identical deliveries', () => {
  const actionId = 'snitch-1';
  const start = journalEntry(1, { type: 'action.started', role: 'snitch', abilityKey: 'recognition', mode: 'actual' }, { actionId, actorSeat: 8 });
  const deliveries = [10, 11, 12].map((seat, i) => journalEntry(i + 2, { type: 'information.received', recipientSeat: seat,
    channel: 'ability', actualMessage: { type: 'demonBluffs', bluffs: [seat === 12 ? 'soldier' : 'knight', 'maid', 'chef'] } },
    { actionId, audience: { kind: 'seat', seat } }));
  const text = summarizeJournal([start, ...deliveries], { storyteller: true })[0]!.text;
  expect(text).toMatch(/8号告密者.*10号和11号.*骑士.*12号.*士兵/);
  expect(summarizeJournal([deliveries[0]!], { selfSeat: 10 })[0]!.text).not.toMatch(/告密者|8号|11号|12号|士兵/);
});

it.each([false, true])('summarizes a choice interrupted by its public announcement without leaking the target (settlement %s)', settlement => {
  const action = { actionId: 'fear-1', actorSeat: 11 };
  const role = 'fearmonger', abilityKey = 'fear';
  const notice = journalEntry(4, { type: 'ability.announced', text: '恐惧之灵选择了一名新玩家。' }, { audience: { kind: 'public' } });
  const entries = [
    journalEntry(1, { type: 'action.started', role, abilityKey, mode: 'actual' }, action),
    journalEntry(2, { type: 'choice.made', chooserSeat: 11, displayRole: role, choiceKind: 'player', selection: { seats: [5] } }, action),
    journalEntry(3, { type: 'ruling.made', role, abilityKey, rule: 'freeform', answer: true }, action),
    notice,
    journalEntry(5, { type: 'action.resolved', role, abilityKey, outcome: 'effective', targetSeat: 5 }, action),
  ];
  const rows = summarizeJournal(entries, { storyteller: true, settlement });
  expect(rows).toHaveLength(1);
  expect(rows[0]!.entries).toEqual(entries);
  const live = summarizeJournal([entries[1]!, notice], { storyteller: true });
  expect(live.map(row => row.text)).toEqual(rows.map(row => row.text));
  expect(rows[0]!.text).toMatch(/11号.*恐惧之灵.*选择了5号。$/);
  expect(summarizeJournal([notice], { selfSeat: 6 }).map(row => row.text)).toEqual(['恐惧之灵选定了新的目标。']);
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
  expect(rows[0]!.text).toBe('6号女巫因醉酒或中毒未能诅咒5号。');
  expect(rows[1]!.text).toContain('后续夜晚结算');
  expect(rows[2]!.text).toContain('处决');
});
