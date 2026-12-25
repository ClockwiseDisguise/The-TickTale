import { expect, it } from 'vitest';
import { summarizeJournal } from '../../src/features/game/journal/journalSummary';
import { journalEntry } from '../fixtures/journal';

const host = { storyteller: true, settlement: true, seatCount: 15 };

it('确认限的行动后先记录悟道者换角，再以新身份记录群毒', () => {
  const batch = { actionId: 'batch', actorSeat: 14 };
  const change = { actionId: 'change', actorSeat: 3 };
  const entries = [
    journalEntry(1, { type: 'action.started', role: 'xaan', abilityKey: 'poison-townsfolk', mode: 'actual' }, batch),
    journalEntry(2, { type: 'ruling.made', role: 'xaan', abilityKey: 'poison-townsfolk', rule: 'freeform', answer: true }, batch),
    journalEntry(3, { type: 'action.started', role: 'wudaozhe', abilityKey: 'enlighten', mode: 'actual', parentActionId: batch.actionId }, change),
    journalEntry(4, { type: 'identity.changed', seat: 3, before: 'wudaozhe', after: 'chef' }, change),
    journalEntry(5, { type: 'effect.changed', role: 'xaan', sourceSeat: 14, targetSeat: 3, kind: 'poisoned', state: 'active', effectId: 'poison' }, batch),
  ];
  const text = summarizeJournal(entries, host).map(row => row.text).join('');
  expect(text).toMatch(/由悟道者变为厨师.*3号（厨师）.*毒/);
});

it('狸猫改指后记录实际交换条件与随后发生的换角', () => {
  const action = { actionId: 'prince', actorSeat: 4 };
  const entries = [
    journalEntry(1, { type: 'choice.made', chooserSeat: 4, displayRole: 'limao', choiceKind: 'player', selection: { seats: [7] } }, action),
    journalEntry(2, { type: 'rule.applied', role: 'limao', abilityKey: 'prince', rule: 'choiceRedirected',
      targetSeat: 7, redirect: { choiceSeq: 1, chooserSeat: 4, seat: 8, sourceRole: 'qianke', sourceSeat: 6 } }, action),
    journalEntry(3, { type: 'action.resolved', role: 'limao', abilityKey: 'prince', outcome: 'scheduled', targetSeat: 8 }, action),
    journalEntry(4, { type: 'identity.changed', seat: 4, before: 'limao', after: 'huntsman' }, { actionId: 'exchange' }),
  ];
  const text = summarizeJournal(entries, host).map(row => row.text).join('');
  expect(text).toMatch(/原选7号.*改为8号.*交换.*变为巡山人/);
  expect(text).not.toContain('尚待结算');
});

it('合并换角通知后仍用选择时的角色指称目标，后续事件才用新身份', () => {
  const action = { actionId: 'rescue', actorSeat: 8 };
  const entries = [
    journalEntry(1, { type: 'action.started', role: 'huntsman', abilityKey: 'rescue', mode: 'actual' }, action),
    journalEntry(2, { type: 'choice.made', chooserSeat: 8, displayRole: 'huntsman', choiceKind: 'player', selection: { seats: [11] } }, action),
    journalEntry(3, { type: 'identity.changed', seat: 11, before: 'damsel', after: 'investigator' }, action),
    journalEntry(4, { type: 'information.received', channel: 'setup', recipientSeat: 11, actualMessage: { type: 'identity', role: 'investigator', alignment: 'good' } }, { actionId: 'rescue' }),
    journalEntry(5, { type: 'nomination.made', nominator: 11, nominee: 8 }),
  ];
  const rows = summarizeJournal(entries, host);
  expect(rows[0]!.text).toContain('选择了11号（落难少女）');
  expect(rows[0]!.text).toContain('由落难少女变为调查员（已获知新身份）');
  expect(rows[1]!.text).toContain('11号（调查员）');
});

it('使节改指的实发信息只在主持视角说明实际目标，不重复讲原选', () => {
  const action = { actionId: 'learn', actorSeat: 8 };
  const entries = [
    journalEntry(1, { type: 'action.started', role: 'langzhong', abilityKey: 'information', mode: 'actual' }, action),
    journalEntry(2, { type: 'choice.made', chooserSeat: 8, displayRole: 'langzhong', choiceKind: 'player', selection: { seats: [15] } }, action),
    journalEntry(3, { type: 'rule.applied', role: 'langzhong', abilityKey: 'information', rule: 'choiceRedirected',
      targetSeat: 15, redirect: { choiceSeq: 2, chooserSeat: 8, seat: 9, sourceRole: 'shijie', sourceSeat: 9 } }, action),
    journalEntry(4, { type: 'information.received', channel: 'ability', recipientSeat: 8, displayRole: 'langzhong', actualMessage: { type: 'langzhongWord', word: '替身' } }, action),
  ];
  const text = summarizeJournal(entries, { ...host, seatRoles: new Map([[9, 'shijie']]) })[0]!.text;
  expect(text.match(/15号/g)).toHaveLength(1);
  expect(text).toMatch(/原选15号.*改为9号.*9号.*提示词.*替身/);
  const player = summarizeJournal(entries.filter(e => e.audience.kind === 'seat'), { selfSeat: 8 })[0]!.text;
  expect(player).toMatch(/15号.*替身/);
  expect(player).not.toMatch(/9号|使节/);
});

it('鸩先施毒再杀人，摘要按实际顺序展示', () => {
  const action = { actionId: 'poisonKill', actorSeat: 1 };
  const entries = [
    journalEntry(1, { type: 'action.started', role: 'zhen', abilityKey: 'poisonKill', mode: 'actual' }, action),
    journalEntry(2, { type: 'choice.made', chooserSeat: 1, displayRole: 'zhen', choiceKind: 'role', selection: { role: 'langzhong' } }, action),
    journalEntry(3, { type: 'effect.changed', role: 'zhen', sourceSeat: 1, targetSeat: 8, kind: 'poisoned', state: 'active', effectId: 'poison' }, action),
    journalEntry(4, { type: 'death.resolved', sourceSeat: 1, seat: 8, outcome: 'killed', tags: [] }, action),
  ];
  expect(summarizeJournal(entries, host)[0]!.text).toMatch(/选择了郎中.*8号.*毒.*8号.*死亡/);
});

it('方士的夜数和锦衣卫的代死结果保留在回顾中', () => {
  const choose = { actionId: 'choose', actorSeat: 7 };
  const guard = { actionId: 'guard', actorSeat: 2, day: 1 };
  const entries = [
    journalEntry(1, { type: 'action.started', role: 'fangshi', abilityKey: 'chooseNight', mode: 'actual' }, choose),
    journalEntry(2, { type: 'group-choice.resolved', seat: 7, groupId: 'n', visibility: 'sealed', value: '2' }, choose),
    journalEntry(3, { type: 'action.resolved', role: 'fangshi', abilityKey: 'chooseNight', outcome: 'scheduled' }, choose),
    journalEntry(4, { type: 'action.resolved', role: 'jinyiwei', abilityKey: 'protect', outcome: 'scheduled', targetSeat: 4 }, guard),
    journalEntry(5, { type: 'action.resolved', role: 'jinyiwei', abilityKey: 'sacrifice', outcome: 'effective', targetSeat: 4 }, { ...guard, actionId: 'save' }),
  ];
  const text = summarizeJournal(entries, host).map(row => row.text).join('');
  expect(text).toMatch(/第2夜.*4号.*代.*死/);
  expect(text).not.toMatch(/尚待结算|已选择。/);
});
