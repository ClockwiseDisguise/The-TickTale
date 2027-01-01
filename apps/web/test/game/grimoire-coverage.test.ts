import { describe, expect, it } from 'vitest';
import { officialCharacters } from '@ticktale/characters';
import type { JournalEntry } from '@ticktale/core';
import { projectGrimoireLog } from '../../../../packages/room/src/grimoire-log';
import { journalGroups } from '../../src/features/game/journal/journalGroups';
import { grimoireGroups, type ViewedBook } from '../../src/features/grimoire/grimoireEntries';
import { journalEntry } from '../fixtures/journal';

function grant(role: string, raw: JournalEntry[], hidden?: number): ViewedBook {
  const players = [role, 'soldier', 'spy'].map((id, i) => ({
    seat: i + 1, role: i + 1 === hidden ? null : id, alignment: null, perceivedRole: null,
    alive: true, poisoned: false, drunk: false, deadVoteAvailable: true,
  }));
  return { state: 'viewing', actorSeat: 3, id: 'test', players, timeline: projectGrimoireLog(raw, players) };
}

function sentences(book: ViewedBook, filter?: number) {
  return grimoireGroups(book, [], filter).flatMap(g => g.rows.map(r => r.text));
}

// 通用格式兼容性。每个注册角色使用相同的输入，不假设该角色实际发动时一定需要选人。
describe('全角色魔典日志兼容性', () => {
  it.each(officialCharacters)('$id 的获准行动沿用原文，目标能查到，私下信息不进入魔典', ({ id }) => {
    const choice = journalEntry(1, { type: 'choice.made', chooserSeat: 1, displayRole: id,
      choiceKind: 'player', selection: { seats: [2] } }, { actorSeat: 1 });
    const receipt = journalEntry(2, { type: 'information.received', channel: 'ability',
      recipientSeat: 1, actualMessage: { type: 'playerRole', player: { seat: 2 }, role: 'imp' } });
    const raw = [choice, receipt];
    const original = structuredClone(raw);
    const book = grant(id, raw);
    const seats = book.players.map(p => ({ number: p.seat, revealedRole: p.role ?? undefined }));
    const expected = journalGroups([choice], seats, { storyteller: true }).flatMap(g => g.rows.map(r => r.text));
    expect(expected).toHaveLength(1);
    expect(sentences(book)).toEqual(expected);
    expect(sentences(book, 2)).toEqual(expected);
    expect(sentences(book, 3)).toEqual([]);
    expect(JSON.stringify(book.timeline)).not.toContain('actualMessage');
    expect(raw).toEqual(original);
  });
});

it('歌伶公告关联所有公开观众，私下报名和被遮挡的观众名单不进入魔典', () => {
  const announcement = '2号和3号成为歌伶的观众。';
  const rows = [
    journalEntry(1, { type: 'group-choice.resolved', groupId: 'private', visibility: 'sealed', seat: 2, value: 'secret' }),
    journalEntry(2, { type: 'ability.announced', text: announcement, fact: { key: 'geling.audience', seat: 1, value: [2, 3] } }),
  ];
  const book = grant('geling', rows);
  expect(book.timeline).toHaveLength(1);
  for (const seat of [1, 2, 3]) expect(sentences(book, seat).join('')).toContain('1号（歌伶）选定2号（士兵）、3号（间谍）为观众。');
  expect(grant('geling', rows, 2).timeline).toEqual([]);
});

it('精神病患者公开点名的目标同时参与关联查询和遮挡校验', () => {
  const rows = [journalEntry(1, { type: 'public.claim', seat: 1, claim: { type: 'custom', tag: 'psychopath', text: '2' } })];
  const book = grant('psychopath', rows);
  expect(sentences(book, 2).join('')).toContain('公开选择杀害2号');
  expect(grant('psychopath', rows, 2).timeline).toEqual([]);
});

it('炸弹人的公开指认关联被指座位，不向无权查看该席的魔典发送指认', () => {
  const rows = [journalEntry(1, { type: 'group-choice.resolved', groupId: 'point', visibility: 'public', seat: 1, value: 2 })];
  const book = grant('boomdandy', rows);
  expect(sentences(book, 2)).toHaveLength(1);
  expect(grant('boomdandy', rows, 2).timeline).toEqual([]);
});
