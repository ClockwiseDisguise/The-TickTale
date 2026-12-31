import { describe, expect, it } from 'vitest';
import { grimoireEntryAllowed, tableRoles, type JournalEntry } from '@ticktale/core';
import { projectGrimoireLog } from '../../../../packages/room/src/grimoire-log';
import { historicalCardSnapshot } from '../../src/features/game/table-extras/history';
import { playerSnapshot } from '../fixtures/snapshots';
import { journalEntry } from '../fixtures/journal';
import { journalSeats } from '../../src/features/game/journal/journalSeats';
import { journalGroups } from '../../src/features/game/journal/journalGroups';
import { summarizeJournal } from '../../src/features/game/journal/journalSummary';
import { renderJournalEntry } from '../../src/features/game/journal/journalRendering';
import { presentationForRole, roleReadOnlyPrompt } from '../../src/features/game/actions/rolePresentation';
import type { NightAction } from '../../src/features/game/model';

const seatNames = new Map([[6, '青禾'], [2, '松月']]);
const summary = (entries: JournalEntry[], storyteller = false) =>
  summarizeJournal(entries, { storyteller, seatNames, selfSeat: storyteller ? undefined : 6 }).map(row => row.text).join('');

describe('旅行者和传奇的授权记录', () => {
  it.each(['beggar', 'gangster', 'jiaohuazi', 'cacklejack'])('%s 以同一个目标生成声明、单席回顾及魔典遮挡', tag => {
    const entry = journalEntry(1, { type: 'public.claim', seat: 6, claim: { type: 'custom', tag, text: '2' } });
    for (const text of [summary([entry]), summary([entry], true), renderJournalEntry(entry, n => n + '号 ' + seatNames.get(n))]) {
      expect(text).toContain('2号 松月');
      expect(text).not.toContain(tag);
    }
    expect(journalSeats([entry])).toEqual([2, 6]);
    expect(grimoireEntryAllowed(entry, new Set([2, 6]))).toBe(true);
    expect(projectGrimoireLog([entry], [6, 2].map(seat => ({ seat, role: seat === 2 ? null : tag,
      alive: true, drunk: false, poisoned: false, perceivedRole: null, deadVoteAvailable: true, alignment: null })))).toEqual([]);
  });

  it.each(['matron', 'duchess', 'doomsayer'])('%s 公开行动不输出程序标识或虚构目标', tag => {
    const entry = journalEntry(1, { type: 'public.claim', seat: 6, claim: { type: 'custom', tag } });
    expect(summary([entry])).not.toContain(tag);
    expect(summary([entry])).toContain('你');
    expect(journalSeats([entry])).toEqual([6]);
  });

  it('同号换人前的实收身份与行动不能套用新人的身份、昵称或颜色', () => {
    const identity = (seq: number, role: string, alignment: 'good' | 'evil') => journalEntry(seq, {
      type: 'information.received', recipientSeat: 6, channel: 'setup', displayRole: role,
      actualMessage: { type: 'identity', role, alignment },
    }, { day: 1 });
    const entries = [identity(1, 'bureaucrat', 'good'),
      journalEntry(2, { type: 'nomination.made', nominator: 6, nominee: 2 }, { day: 1, phase: 'day' }),
      identity(3, 'thief', 'evil')];
    const groups = journalGroups(entries, [{ number: 6, name: '新人', revealedRole: 'thief', revealedFaction: 'evil' }],
      { storyteller: true, settlement: true });
    const row = groups.flatMap(g => g.rows).find(r => r.text.includes('提名'))!;
    expect(row.text).toContain('官员');
    expect(row.text).not.toMatch(/新人|窃贼/);
    expect(row.factions.get(6)).not.toBe('evil');
  });

  it('公开换座检查双方，旧访客的记录不跟随同号新人进入魔典或个人日志', () => {
    const swap = journalEntry(1, { type: 'ability.announced', text: '6号与2号换座。',
      fact: { key: 'table.swap', seat: 6, value: 2 } }, { audience: { kind: 'public' } });
    const leave = journalEntry(2, { type: 'ability.announced', text: '6号旅行者已离席。',
      fact: { key: 'table.leave', seat: 6, value: '青禾' } }, { audience: { kind: 'public' } });
    const players = [6, 2].map(seat => ({ seat, role: 'soldier', alive: true,
      drunk: false, poisoned: false, perceivedRole: null, deadVoteAvailable: true, alignment: null }));
    expect(projectGrimoireLog([swap], players)).toHaveLength(1);
    expect(projectGrimoireLog([swap], [players[0]!])).toHaveLength(0);
    expect(projectGrimoireLog([swap, leave], players)).toHaveLength(0);
    const rows = journalGroups([swap, leave], [{ number: 6, name: '新玩家' }], { storyteller: false, selfSeat: 6 });
    const text = rows.flatMap(group => group.rows).map(row => row.text).join('');
    expect(text).toContain('6号 青禾');
    expect(text).not.toMatch(/新玩家|你/);
    const snapshot = playerSnapshot({ journal: [swap, leave], seats: [{ id: 'visitor-2', playerId: 'new',
      number: 6, name: '新玩家', online: true, alive: true, deadVoteUsed: false, avatar: 'new.png' }] });
    const [before] = historicalCardSnapshot(snapshot, swap.id).seats;
    expect(before?.name).toBe('青禾');
    expect(before?.avatar).toBeUndefined();
    expect(snapshot.seats[0]?.name).toBe('新玩家');
  });

  it('只有同一赠票者和接收者的相邻公告才折叠，未生效的声明不写成成功', () => {
    const claim = journalEntry(1, { type: 'public.claim', seat: 6, claim: { type: 'custom', tag: 'beggar', text: '2' } });
    const result = (target: number) => journalEntry(2, { type: 'ability.announced', text: '已赠送。',
      fact: { key: 'voteTokenDonated', seat: 6, value: target } }, { audience: { kind: 'public' } });
    const rows = summarizeJournal([claim, result(2)], { selfSeat: 6, seatNames });
    expect(rows).toHaveLength(1);
    expect(rows[0]?.entries).toHaveLength(2);
    expect(rows[0]?.text).toContain('赠给了2号 松月');
    expect(summary([claim, result(3)])).toContain('提出');
    expect(summary([claim])).not.toContain('赠给了');
  });

  it('每个扩展角色都有独立展示定义，已完成的回顾不用待处理问题', () => {
    for (const role of tableRoles) {
      expect(presentationForRole(role.id)?.name, role.id).toBe(role.name);
      const action: NightAction = { id: 'review', cardId: 'entry', roleId: role.id, status: 'done',
        stage: 'complete', mode: 'M1', cardStage: 'settled', actorId: 'v', targets: ['2'], roleTargets: [],
        targetCount: 1, roleCount: 0, eligiblePlayers: [], eligibleRoles: [], trigger: '请确认这次选择。' };
      expect(roleReadOnlyPrompt(action, 'storyteller'), role.id).not.toMatch(/请确认|请选择/);
    }
  });
});
