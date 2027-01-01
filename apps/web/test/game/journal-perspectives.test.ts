import { expect, it } from 'vitest';
import { journalEntry } from '../fixtures/journal';
import { journalGroups } from '../../src/features/game/journal/journalGroups';
import { summarizeJournal } from '../../src/features/game/journal/journalSummary';
import { renderJournalEntry } from '../../src/features/game/journal/journalRendering';

const seatNames = new Map([[1, '朝露'], [2, '松月'], [3, '青禾'], [4, '长安']]);
const seatRoles = new Map([[1, 'monk'], [2, 'imp'], [3, 'chef'], [4, 'fortuneteller']]);
const host = { storyteller: true, seatNames, seatRoles };
const protect = { actionId: 'guard', actorSeat: 1 };
const hit = { actionId: 'attack', actorSeat: 2 };
const guard = journalEntry(1, { type: 'choice.made', chooserSeat: 1, displayRole: 'monk', choiceKind: 'player', selection: { seats: [3] } }, protect);
const attack = journalEntry(4, { type: 'choice.made', chooserSeat: 2, displayRole: 'imp', choiceKind: 'player', selection: { seats: [3] } }, hit);

it('分别记录选择、守护生效和守护挡下袭击，混合记录不会补全私人结果', () => {
  const entries = [
    guard,
    journalEntry(2, { type: 'privateState.changed', ownerSeat: 1, role: 'monk', key: 'protection', targetSeat: 3, state: 'active' }, protect),
    journalEntry(3, { type: 'action.resolved', role: 'monk', abilityKey: 'protection', outcome: 'effective', targetSeat: 3 }, protect),
    attack,
    journalEntry(5, { type: 'attack.declared', role: 'imp', abilityInstanceId: 'imp', abilityKey: 'kill', sourceRole: 'imp',
      mode: 'actual', night: 2, batchId: 'batch', kind: 'attack', targets: [3] }, hit),
    journalEntry(6, { type: 'death.resolved', sourceSeat: 2, seat: 3, outcome: 'prevented', tags: ['demon-ability'],
      preventedBy: [{ seat: 1, role: 'monk' }] }, hit),
  ];
  const player = (selfSeat?: number) => summarizeJournal(entries, { selfSeat, seatNames, seatRoles }).map(row => row.text);
  expect(player(1)).toEqual(['你选择守护3号 青禾。']);
  expect(player(2)).toEqual(['你选择袭击3号 青禾。']);
  expect(player(3)).toEqual([]);
  expect(player()).toEqual([]);
  for (const settlement of [false, true]) {
    const rows = summarizeJournal(entries, { ...host, settlement });
    expect(rows.map(row => row.text)).toEqual([
      '1号 朝露（僧侣）守护了3号 青禾（厨师）。',
      '3号 青禾（厨师）遭2号 松月（小恶魔）袭击，因1号 朝露（僧侣）的守护免于死亡。',
    ]);
    expect(rows.flatMap(row => row.entries)).toEqual(entries);
  }
});

it('只合并同次查验和实际回执，同一条重放只记一次，独立行动仍各自保留', () => {
  const choice = journalEntry(1, { type: 'choice.made', chooserSeat: 4, displayRole: 'fortuneteller', choiceKind: 'player',
    selection: { seats: [4, 2] } }, { actionId: 'first', actorSeat: 4 });
  const receipt = journalEntry(2, { type: 'information.received', recipientSeat: 4, displayRole: 'fortuneteller', channel: 'ability',
    actualMessage: { type: 'demonAmongTwo', players: [{ seat: 2 }, { seat: 4 }], yes: false } }, { actionId: 'first', actorSeat: 4 });
  const view = { selfSeat: 4, seatNames };
  const next = { ...receipt, id: 'next', actionId: 'second', seq: 3 };
  const rows = summarizeJournal([choice, receipt, { ...receipt }, next], view);
  expect(rows.map(r => r.text)).toEqual(['你查验了自己和2号 松月，得知其中没有恶魔。', '你得知，2号 松月和4号 长安中没有恶魔。']);
  expect(rows.flatMap(r => r.entries)).toEqual([choice, receipt, next]);
  expect(summarizeJournal([choice, next], view).map(r => r.text)).toEqual(['你选择查验自己和2号 松月。', rows[1]!.text]);
});

it('公开和个人视角不沿历史或角色配色还原隐藏身份、计票和他人选择', () => {
  const tally = journalEntry(7, { type: 'vote.settled', nominator: 1, nominee: 2, votes: 2, threshold: 3, tied: false,
    invalidated: false, result: 'rejected', visibility: 'blind' }, { audience: { kind: 'truth' } });
  const notice = journalEntry(8, { type: 'vote.completed', nominator: 1, nominee: 2, visibility: 'blind' });
  const entries = [guard, attack, tally, notice];
  const seats = [{ number: 2, name: '松月', revealedRole: 'imp', revealedFaction: 'evil' as const }];
  const groups = journalGroups(entries, seats, { storyteller: false, settlement: true, seatNames, seatRoles });
  expect(groups[0]!.rows).toHaveLength(1);
  const row = groups[0]!.rows[0]!;
  expect(row.entries).toEqual([notice]);
  expect(row.text).toBe('1号 朝露提名2号 松月。投票结束，计票结果保密。');
  expect(row.factions.size).toBe(0);
  expect(summarizeJournal([notice], { selfSeat: 1, seatNames }, entries)[0]!.text).toBe('你提名2号 松月。投票结束，计票结果保密。');
});

it('公告、选项和事件详情共用带昵称的座号，玩家原话不做替换', () => {
  const entries = [
    journalEntry(1, { type: 'ability.announced', text: '哈迪寂亚选择了3号，请保持安静并选择生或死。' }),
    journalEntry(2, { type: 'group-choice.resolved', groupId: 'life', seat: 3, visibility: 'public', value: 'live', optionLabel: '选择生' }),
    journalEntry(3, { type: 'group-choice.resolved', groupId: 'pick', seat: 3, visibility: 'public', value: 2, optionLabel: '2号' }),
    journalEntry(4, { type: 'public.claim', seat: 3, claim: { type: 'statement', text: '2号和4号都没举手。' } }),
  ];
  const lines = summarizeJournal(entries, { seatNames }).map(row => row.text);
  expect(lines).toEqual(['哈迪寂亚选择了3号 青禾，请保持安静并选择生或死。', '3号 青禾选择生。', '3号 青禾选择2号 松月。', '3号 青禾声明「2号和4号都没举手。」']);
  expect(entries.map(entry => renderJournalEntry(entry, seat => `${seat}号 ${seatNames.get(seat)}`))).toEqual(lines);
});

it('毒效只抵消对应的一次状态变化，不推断解毒，也不吞掉同席后续的醉酒', () => {
  const batch = { actionId: 'poison', actorSeat: 2 };
  const active = journalEntry(1, { type: 'effect.changed', sourceSeat: 2, targetSeat: 3, role: 'poisoner', kind: 'poisoned', state: 'active', effectId: 'first' }, batch);
  const poisoned = journalEntry(2, { type: 'status.changed', seat: 3, before: { drunk: false, poisoned: false }, after: { drunk: false, poisoned: true } }, batch);
  const drunk = journalEntry(3, { type: 'status.changed', seat: 3, before: { drunk: false, poisoned: true }, after: { drunk: true, poisoned: true } }, batch);
  const end = journalEntry(4, { type: 'effect.changed', sourceSeat: 2, targetSeat: 3, role: 'poisoner', kind: 'poisoned', state: 'ended', effectId: 'first' });
  const rows = summarizeJournal([active, poisoned, drunk, end], { storyteller: true, seatNames });
  expect(rows.map(r => r.text)).toEqual(['2号 松月（投毒者）使3号 青禾中毒。3号 青禾醉酒。', '3号 青禾不再受2号 松月（投毒者）的毒效影响。']);
});

it('守鸦人仅在可见死亡之后用“死后”，相克唤醒和个人记录不补充死讯', () => {
  const choice = journalEntry(2, { type: 'choice.made', chooserSeat: 1, displayRole: 'ravenkeeper', choiceKind: 'player', selection: { seats: [3] } }, protect);
  const info = journalEntry(3, { type: 'information.received', recipientSeat: 1, displayRole: 'ravenkeeper', channel: 'ability',
    actualMessage: { type: 'playerRole', player: { seat: 3 }, role: 'witch' } }, protect);
  const dead = journalEntry(1, { type: 'life.changed', seat: 1, alive: false });
  const view = { storyteller: true, seatNames };
  const history = [dead, choice, info];
  expect(summarizeJournal([choice, info], view)[0]!.text).toBe('1号 朝露（守鸦人）查验了3号 青禾，得知对方是女巫。');
  expect(summarizeJournal([choice, info], view, history)[0]!.text).toBe('1号 朝露（守鸦人）死后查验了3号 青禾，得知对方是女巫。');
  expect(summarizeJournal(history, { selfSeat: 1, seatNames }).map(row => row.text)).toEqual(['你查验了3号 青禾，得知对方是女巫。']);
});

it('保留不同来源的状态、其他目标复活和独立收件，不拿同席效果确认选择', () => {
  const entries = [
    guard,
    journalEntry(2, { type: 'effect.changed', role: 'poisoner', sourceSeat: 2, targetSeat: 3, kind: 'poisoned', state: 'active', effectId: 'p' }, protect),
    journalEntry(3, { type: 'life.changed', seat: 4, alive: true }, protect),
    journalEntry(4, { type: 'action.resolved', role: 'monk', abilityKey: 'protection', outcome: 'effective' }, protect),
  ];
  expect(summarizeJournal(entries, { storyteller: true, seatNames })[0]!.text)
    .toBe('1号 朝露（僧侣）选择守护3号 青禾。2号 松月（投毒者）使3号 青禾中毒。4号 长安复活。');
  const other = journalEntry(5, { type: 'information.received', recipientSeat: 1, displayRole: 'empath', channel: 'ability',
    actualMessage: { type: 'evilNeighborCount', count: 0 } }, protect);
  expect(summarizeJournal([guard, other], { selfSeat: 1, seatNames })[0]!.text)
    .toBe('你选择守护3号 青禾。你得知，相邻的存活玩家中没有邪恶玩家。');
});

it('选择诅咒和诅咒生效分视角表达，延后发动的毒不预告死亡', () => {
  for (const role of ['witch', 'pukka']) {
    const entries = [journalEntry(1, { type: 'choice.made', displayRole: role, chooserSeat: 2, choiceKind: 'player', selection: { seats: [3] } }, hit)];
    if (role === 'witch') {
      entries.push(journalEntry(2, { type: 'action.resolved', role, abilityKey: 'curse', outcome: 'effective', targetSeat: 3 }, hit));
    } else {
      entries.push(journalEntry(2, { type: 'effect.changed', role, sourceSeat: 2, targetSeat: 3, kind: 'poisoned', state: 'active', effectId: 'p' }, hit),
        journalEntry(3, { type: 'action.resolved', role, abilityKey: 'poison', outcome: 'scheduled', targetSeat: 3 }, hit));
    }
    const player = summarizeJournal(entries, { selfSeat: 2, seatNames });
    const shown = summarizeJournal(entries, { storyteller: true, seatNames });
    expect(player.map(r => r.text)).toEqual([role === 'witch' ? '你选择诅咒3号 青禾。' : '你选择向3号 青禾投毒。']);
    expect(shown.map(r => r.text)).toEqual([role === 'witch' ? '2号 松月（女巫）诅咒了3号 青禾。' : '2号 松月（普卡）使3号 青禾中毒。']);
  }
});
