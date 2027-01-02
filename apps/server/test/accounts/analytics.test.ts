import { expect, it } from 'vitest';
import type { AccountId, GameId, RoleId, RoomId } from '@ticktale/core';
import type { GameArchiveStart } from '@ticktale/accounts';
import { createInMemoryGameArchiveRepository } from '@ticktale/persistence';
import { analyzeGames, filteredGames } from '../../src/application/records/analytics.js';
import { dateRange } from '../../src/application/records/mode-usage.js';

const from = Date.parse('2027-01-01T00:00:00+08:00');
const minute = 60_000;
const now = from + 8 * 60 * minute;
const owner = 'host' as AccountId;
const guest = 'guest-two' as AccountId;
function start(id: string, at: number): GameArchiveStart {
  return { gameId: id as GameId, title: null, source: 'room', roomId: '123456' as RoomId,
    startedAt: at, roster: 'mixed', storytellerType: 'human', guestArchive: true,
    participants: [
      { actorId: owner, kind: 'storyteller', actorType: 'human', accountId: owner, seat: null, displayName: null },
      { actorId: guest, kind: 'player', actorType: 'human', accountId: guest, seat: 1, displayName: null },
      { actorId: 'ai', kind: 'player', actorType: 'ai', accountId: null, seat: 2, displayName: null },
    ] };
}
const deal = { scriptName: '暗流涌动', seatCount: 7, guest: { identity: 'mixed' as const, codes: ['CODE'] } };

it('跨日、挂机、重复动作和未记录分开处理，进度与明细使用相同条件', async () => {
  const repo = createInMemoryGameArchiveRepository();
  for (const [id, at] of [['A', from], ['B', from + minute], ['C', from + 2 * minute], ['D', from - 86400000],
    ['E', from - minute], ['F', from + 86400000]] as const) {
    const row = start(id, at);
    await repo.start(row);
    if (id !== 'C') await repo.update(row.gameId, { deal });
  }
  const game = 'A' as GameId;
  await repo.update(game, { depth: { day: 2, night: true, nominations: 1, votes: 1, executions: 1, alive: 3, reachedThree: true },
    participants: [guest, 'ai'].map(actorId => ({ actorId, role: 'imp' as RoleId })), voiceMembers: 2 });
  for (const minutes of [1, 42, 42]) await repo.update(game, { action: { key: String(minutes), at: from + minutes * minute } });
  await repo.update(game, { status: 'interrupted', endedAt: now, interruptionReason: 'restart' });
  const summary = await analyzeGames(repo, { period: 'today' }, now);
  expect(summary).toMatchObject({ total: 2, previous: { total: 1 }, people: 2, guestPeople: 1, accountPeople: 1,
    frequencies: [0,2,0,0], measured: 1, medianMinutes: 42, deep: 1, openThree: 1, finished: 0, nominated: 1,
    voicedSample: 1, voiceGames: 1, voiceMembers: 2, roles: [{ name: 'imp', total: 1 }], identities: { mixed: 2 } });
  expect(summary.activities.map(r => r.total)).toEqual([0,0,1,1]);
  const { until } = dateRange({ fromDate: '2027-01-01', toDate: '2027-01-01' }, now)!;
  const results = await filteredGames(repo, { from, until, limit: 10, identity: 'mixed' },
    { dealt: true, span: 'long', activity: 'multiple', minDay: 2, alive: 3, stage: 'openThree', role: 'imp' });
  expect(results.items).toMatchObject([{ gameId: 'A', deal: { activity: { bins: { 0: 1, 8: 1 } } } }]);
  expect(() => dateRange({ fromDate: '2026-10-01', toDate: '2027-01-01' }, now)).toThrow();
});

it('跨过整页不匹配记录后仍按同毫秒的编号稳定翻页', async () => {
  const repo = createInMemoryGameArchiveRepository();
  for (let i = 0; i < 104; i++) {
    const game = start(String(i).padStart(3,'0'), from);
    await repo.start(game);
    if (i < 3) await repo.update(game.gameId, { deal });
  }
  const first = await filteredGames(repo, { limit: 2 }, { dealt: true });
  const next = await filteredGames(repo, { limit: 2, after: first.nextCursor! }, { dealt: true });
  expect([...first.items, ...next.items].map(g => g.gameId)).toEqual(['002','001','000']);
  expect(next.nextCursor).toBeNull();
});
