import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { createInMemoryStorySaveRepository } from '../src/memory/story-save-repository.js';
import { createPostgresStorySaveRepository } from '../src/postgres/repositories/story-save-repository.js';
import { createPostgresModeUsageRepository } from '../src/postgres/repositories/mode-usage-repository.js';
import { createInMemoryModeUsageRepository } from '../src/mode-usage.js';
import type { AdminActivity } from '../src/guest-usage.js';
import type { StorySave, StorySaveRepository } from '../src/story-save.js';
import { createPgliteTestDatabase } from '../src/testing/index.js';

const save = (id: string, version = 1, finished = false) => ({
  id, version, finished, name: '周末场', createdAt: 1000, updatedAt: 1000 + version,
  data: { seats: ['甲', '乙'], day: 2 },
}) satisfies StorySave;
const guest = { code: 'ABCDEF123456', mode: 'room' as const, createdAt: 1, lastSeen: 1, closed: null,
  gameId: null, roomId: null, seatCount: null, scriptName: null, phase: null };
const game = { gameId: 'one', day: '2026-12-21', startedAt: 2, source: 'room' as const, title: '桌游',
  roomId: '123456', identity: 'mixed' as const, seatCount: 5, codes: [guest.code], scriptName: '暗流涌动',
  roster: 'human' as const, storytellerType: 'human' as const, starterDisplayName: '游客' };

describe.each(['memory', 'postgres'])('%s story saves', adapter => {
  let database: Awaited<ReturnType<typeof createPgliteTestDatabase>>;
  let repository: StorySaveRepository;
  const usageRepository = () => adapter === 'postgres'
    ? createPostgresModeUsageRepository(database.db) : createInMemoryModeUsageRepository();
  beforeAll(async () => {
    if (adapter === 'postgres') {
      database = await createPgliteTestDatabase();
      await database.client.exec(`
        INSERT INTO accounts (id, username, email, display_name, password_hash, status, created_at)
        VALUES ('alice', 'alice', 'alice@example.com', 'Alice', 'test', 'active', 1000),
               ('bob', 'bob', 'bob@example.com', 'Bob', 'test', 'active', 1000)
      `);
    }
  }, 30_000);
  afterAll(async () => { await database?.client.close(); });
  beforeEach(async () => {
    if (adapter === 'postgres') {
      await database.client.exec('TRUNCATE story_saves, guest_visits, guest_entries, guest_games, admin_activity');
      repository = createPostgresStorySaveRepository(database.db);
    } else {
      repository = createInMemoryStorySaveRepository();
    }
  });

  if (adapter === 'postgres') it('并发累计每日次数，重新读取时不包含统计区间外的数据', async () => {
    const usage = createPostgresModeUsageRepository(database.db);
    await Promise.all([
      usage.increment('2026-12-20', 'guestSessions'),
      usage.increment('2026-12-21', 'guestDeals'),
      usage.increment('2026-12-21', 'guestDeals'),
    ]);
    expect(await createPostgresModeUsageRepository(database.db).since('2026-12-21')).toEqual([
      { day: '2026-12-21', metric: 'guestDeals', total: 2 },
    ]);
  });

  it('按日期累计进入请求，跨日会话只算一次，重启只中断仍在进行的局', async () => {
    const usage = usageRepository();
    await usage.saveVisit(guest, '2026-12-20');
    await usage.saveVisit(guest, '2026-12-20');
    await usage.saveVisit({ ...guest, lastSeen: 2 }, '2026-12-21');
    await usage.saveVisit({ ...guest, lastSeen: 3 });
    await usage.startGame(game);
    await usage.startGame({ ...game, gameId: 'two' });
    await usage.endGame('two', 4, 'good');
    await usage.endGame('two', 5);
    await usage.recover(6);
    const period = { first: '2026-12-20', last: '2026-12-21' };
    const rows = await usage.visits({ ...period, mode: 'room', limit: 5, offset: 0 });
    expect(rows).toMatchObject({ total: 1, items: [{ code: guest.code, requests: 3, closed: 'restart' }] });
    const report = await usage.report(period, 0);
    expect(report.room).toMatchObject({ sessions: 1, requests: 3, starts: 2, running: 0, finished: 1, interrupted: 1, active: 0 });
    expect(report.days['2026-12-20']?.room).toMatchObject({ sessions: 1, requests: 2 });
    expect((await usage.games({ limit: 2, query: 'abcdef', identity: 'mixed' })).map(row => row.gameId)).toEqual(['two', 'one']);
    expect(await usage.game('two')).toMatchObject({ winner: 'good', endedAt: 4, status: 'finished' });
    expect(await usage.games({ limit: 1, after: { at: 2, gameId: 'two' } })).toMatchObject([{ status: 'interrupted', endedAt: 6 }]);
  });

  it('仅联系不算活跃，跨日操作计入当天会话且不增加进入次数', async () => {
    const usage = usageRepository();
    const today = '2026-12-21';
    const period = { first: today, last: today };
    const midnight = Date.parse('2026-12-20T16:00:00Z');
    await usage.saveVisit(guest, '2026-12-20');
    await usage.saveVisit({ ...guest, lastSeen: midnight });
    expect((await usage.report(period, midnight)).room).toMatchObject({ active: 0, sessions: 0 });
    const action = { ...guest, lastSeen: midnight, lastActionAt: midnight, lastAction: '投票' };
    await usage.saveVisit(action, undefined, today);
    await usage.saveVisit(action, undefined, today);
    await usage.saveVisit({ ...action, lastSeen: midnight + 500_000 });
    expect((await usage.report(period, midnight)).room).toMatchObject({ active: 1, sessions: 1, requests: 0 });
    expect((await usage.report(period, midnight + 1)).room.active).toBe(0);
    expect(await usage.visits({ ...period, mode: 'room', limit: 1, offset: 0 })).toMatchObject({
      total: 1, items: [{ lastActionAt: midnight, lastAction: '投票', requests: 0 }],
    });
    await usage.saveVisit(action, today, today);
    await usage.saveVisit({ ...action, closed: 'exit' }, undefined, today);
    expect((await usage.report({ ...period, first: '2026-12-20' }, midnight)).room)
      .toMatchObject({ active: 0, sessions: 1, requests: 2 });
  });

  it('按开局日和对局编号统计各状态，精确筛选房号和游客编号', async () => {
    const usage = usageRepository();
    await usage.startGame(game);
    await usage.startGame(game);
    await usage.startGame({ ...game, gameId: 'two', codes: ['MiXeD', guest.code] });
    await usage.startGame({ ...game, gameId: 'three', day: '2026-12-22' });
    await usage.startGame({ ...game, gameId: 'four', roomId: '1234567', day: '2026-12-20' });
    await usage.endGame('two', 9, 'evil');
    const query = { limit: 10, first: game.day, last: game.day, roomId: game.roomId };
    expect(await usage.games({ ...query, limit: 1, offset: 1 })).toMatchObject([{ gameId: 'one' }]);
    const report = await usage.report({ first: '2026-12-21', last: '2026-12-22' }, 0);
    expect(report.room).toMatchObject({ starts: 3, running: 2, finished: 1, interrupted: 0 });
    expect(report.days['2026-12-21']?.room).toMatchObject({ starts: 2, running: 1, finished: 1 });
    expect(report.days['2026-12-22']?.room).toMatchObject({ starts: 1, running: 1, finished: 0 });
    expect((await usage.games(query)).map(row => row.gameId)).toEqual(['two', 'one']);
    expect(await usage.games({ ...query, code: 'mixed' })).toMatchObject([{ gameId: 'two' }]);
    expect(await usage.games({ ...query, code: 'mix' })).toEqual([]);
    expect(await usage.games({ limit: 10, roomId: '1234567' })).toMatchObject([{ gameId: 'four' }]);
  });

  it('先筛选再按实例合并和分页，同毫秒按写入顺序倒排，独立清理过期操作', async () => {
    const usage = usageRepository();
    const row: AdminActivity = { at: 10, mode: 'room', spaceId: 'old', roomId: game.roomId, gameId: 'one',
      codes: ['MiXeD', guest.code], actor: null, kind: 'event', phase: '白天', label: '提名', title: '桌游', seatCount: 5 };
    const query = { spaces: false, limit: 10, offset: 0 };
    expect(await usage.history(query)).toEqual({ total: 0, items: [] });
    await usage.appendActivity(row);
    await usage.appendActivity({ ...row, at: 11, label: '投票' });
    await usage.appendActivity({ ...row, at: 11, label: '处决' });
    await usage.appendActivity({ ...row, at: 12, gameId: 'two', codes: [guest.code], label: '发牌' });
    await usage.appendActivity({ ...row, at: 13, spaceId: 'new', gameId: null, label: '建房' });
    await usage.appendActivity({ ...row, at: 14, mode: 'live-storytelling', spaceId: 'story', codes: [], roomId: null, gameId: null });
    const page = await usage.history({ ...query, spaces: true, roomId: game.roomId, code: 'mixed', limit: 1, offset: 1 });
    expect(page).toMatchObject({ total: 2, items: [{ spaceId: 'old', gameId: 'one', label: '处决', id: expect.any(Number) }] });
    expect(await usage.history({ ...query, spaces: true, guestsOnly: true })).toMatchObject({
      total: 2, items: [{ spaceId: 'new' }, { spaceId: 'old', label: '发牌' }],
    });
    expect(await usage.history({ ...query, code: 'mix' })).toEqual({ total: 0, items: [] });
    expect(await usage.history({ ...query, mode: 'live-storytelling' })).toMatchObject({ total: 1, items: [{ spaceId: 'story' }] });
    expect(await usage.history({ ...query, spaceId: 'old', from: 11, until: 12 }))
      .toMatchObject({ total: 2, items: [{ label: '处决' }, { label: '投票' }] });
    expect(await usage.history({ ...query, gameId: 'one', offset: 3 })).toEqual({ total: 3, items: [] });
    await usage.prune(12);
    expect(await usage.history({ ...query, spaceId: 'old' })).toMatchObject({ total: 1, items: [{ gameId: 'two' }] });
  });

  it('isolates owners and snapshots, listing the latest changes first', async () => {
    const original = save('first');
    await repository.put('alice', original, 0);
    original.data.seats.pop();
    expect(await repository.remove('bob', 'first', 1)).toBe(false);
    expect(await repository.put('bob', save('first', 2), 1)).toBe('conflict');
    expect(await repository.put('bob', save('first'), 0)).toBe('saved');
    const [snapshot] = await repository.list('alice');
    expect(snapshot).toEqual(save('first'));
    (snapshot!.data as typeof original.data).seats.pop();
    expect(await repository.list('alice')).toEqual([save('first')]);
    await repository.put('alice', save('copy'), 0);
    const renamed = { ...save('first', 2), name: '周六晚' };
    expect(await repository.put('alice', renamed, 1)).toBe('saved');
    expect(await repository.list('alice')).toEqual([renamed, save('copy')]);
    expect(await repository.list('bob')).toEqual([save('first')]);
  });

  it('按账号和进度检索全站存档，先筛选再分页且不返回操作内容', async () => {
    const data = { gameId: 'real-id', scriptName: '周末剧本', seatCount: 8, phase: '第 1 夜', steps: ['private'] };
    await repository.put('alice', { ...save('first'), data }, 0);
    await repository.put('alice', { ...save('second', 1, true), data, updatedAt: 3000 }, 0);
    await repository.put('bob', { ...save('other'), data }, 0);
    const owner = async (id: string) => ({ username: id, displayName: id === 'alice' ? 'Alice' : 'Bob' });
    const page = await repository.listForAdmin({ query: 'ALICE', offset: 1, limit: 1 }, owner);
    expect(page).toMatchObject({ total: 2, owners: 1, items: [{ username: 'alice', id: 'first', seatCount: 8, phase: '第 1 夜' }] });
    expect(JSON.stringify(page)).not.toContain('private');
    expect(await repository.listForAdmin({ query: '@ALICE', offset: 0, limit: 5 }, owner)).toMatchObject({ total: 2, owners: 1 });
    expect(await repository.listForAdmin({ query: '@ali', offset: 0, limit: 5 }, owner)).toMatchObject({ total: 0 });
    expect(await repository.listForAdmin({ status: 'unfinished', query: '周末剧本', offset: 0, limit: 1 }, owner))
      .toMatchObject({ total: 2, owners: 2 });
  });

  it('rejects competing or stale writes and deletes, including updates after deletion', async () => {
    expect(await repository.put('alice', save('x', 2), 0)).toBe('conflict');
    expect(await repository.put('alice', save('x'), 0)).toBe('saved');
    expect(await repository.put('alice', save('x'), 0)).toBe('conflict');
    const results = await Promise.all(['甲', '乙'].map(name =>
      repository.put('alice', { ...save('x', 2), name }, 1)));
    expect(results.sort()).toEqual(['conflict', 'saved']);
    expect(await repository.remove('alice', 'x', 1)).toBe(false);
    expect(await repository.remove('alice', 'x', 2)).toBe(true);
    expect(await repository.put('alice', save('x', 3), 2)).toBe('conflict');
    expect(await repository.list('alice')).toEqual([]);
  });

  it('atomically limits unfinished saves per owner, including reopened games', async () => {
    for (let i = 0; i < 19; ++i) await repository.put('alice', save(String(i)), 0);
    const results = await Promise.all(['a', 'b'].map(id => repository.put('alice', save(id), 0)));
    expect(results.sort()).toEqual(['limit', 'saved']);
    expect(await repository.put('bob', save('new'), 0)).toBe('saved');
    expect(await repository.put('alice', save('0', 2), 1)).toBe('saved');
    expect(await repository.put('alice', save('done', 1, true), 0)).toBe('saved');
    expect(await repository.put('alice', save('done', 2), 1)).toBe('limit');
    expect(await repository.put('alice', save('0', 3, true), 2)).toBe('saved');
    expect(await repository.put('alice', save('done', 2), 1)).toBe('saved');
    expect((await repository.list('alice')).filter(item => !item.finished)).toHaveLength(20);
  });
});
