import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { createInMemoryStorySaveRepository } from '../src/memory/story-save-repository.js';
import { createPostgresStorySaveRepository } from '../src/postgres/repositories/story-save-repository.js';
import { createPostgresModeUsageRepository } from '../src/postgres/repositories/mode-usage-repository.js';
import { createInMemoryModeUsageRepository } from '../src/mode-usage.js';
import type { GameArchiveRepository } from '@ticktale/accounts';
import type { GameId, RoomId } from '@ticktale/core';
import { createInMemoryGameArchiveRepository, createPostgresGameArchiveRepository } from '../src/index.js';
import type { StorySave, StorySaveRepository } from '../src/story-save.js';
import { createPgliteTestDatabase } from '../src/testing/index.js';

const save = (id: string, version = 1, finished = false) => ({
  id, version, finished, name: '周末场', createdAt: 1000, updatedAt: 1000 + version,
  data: { seats: ['甲', '乙'], day: 2 },
}) satisfies StorySave;
const guest = { code: 'ABCDEF123456', mode: 'room' as const, createdAt: 1, lastSeen: 1, closed: null,
  gameId: null, roomId: null, seatCount: null, scriptName: null, phase: null };
const midnight = Date.parse('2026-12-21T00:00:00+08:00');
const asAdmin = { kind: 'admin' } as const;
const roomId = '123456' as RoomId;
const deal = { scriptName: '暗流涌动', seatCount: 5, guest: { identity: 'mixed' as const, codes: [guest.code] } };

describe.each(['memory', 'postgres'])('%s story saves', adapter => {
  let database: Awaited<ReturnType<typeof createPgliteTestDatabase>>;
  let repository: StorySaveRepository;
  let archive: GameArchiveRepository;
  async function start(id: string, at = midnight) {
    const gameId = id as GameId;
    await archive.start({ gameId, source: 'room', guestArchive: true, roster: 'human', storytellerType: 'human',
      startedAt: at - 1, roomId, title: '桌游', participants: [] });
    await archive.update(gameId, { deal, dealtAt: at, progress: '第 1 夜' });
    return gameId;
  }
  const usageRepository = () => adapter === 'postgres'
    ? createPostgresModeUsageRepository(database.db) : createInMemoryModeUsageRepository(archive);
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
      await database.client.exec('TRUNCATE story_saves, story_demo_hints, guest_visits, guest_entries, game_records CASCADE');
      archive = createPostgresGameArchiveRepository(database.db);
      repository = createPostgresStorySaveRepository(database.db);
    } else {
      repository = createInMemoryStorySaveRepository();
      archive = createInMemoryGameArchiveRepository();
    }
  });

  it('同一账号并发打开只有一端显示操作演示提示，删除存档不重置', async () => {
    const other = adapter === 'postgres' ? createPostgresStorySaveRepository(database.db) : repository;
    const claims = await Promise.all([repository.claimDemoHint('alice'), other.claimDemoHint('alice')]);
    expect(claims.filter(Boolean)).toHaveLength(1);
    expect(await repository.put('alice', save('one'), 0)).toBe('saved');
    expect(await repository.remove('alice', 'one', 1)).toBe(true);
    expect(await other.claimDemoHint('alice')).toBe(false);
    expect(await other.claimDemoHint('bob')).toBe(true);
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

  it('重复登记和跨日的编号只算一次，重启只中断仍在进行的局', async () => {
    const usage = usageRepository();
    await usage.saveVisit(guest, '2026-12-20');
    await usage.saveVisit(guest, '2026-12-20');
    await usage.saveVisit({ ...guest, lastSeen: 2 }, '2026-12-21');
    await usage.saveVisit({ ...guest, lastSeen: 3 });
    await start('one');
    const two = await start('two');
    await archive.update(two, { status: 'finished', endedAt: midnight + 4, winner: 'good' });
    await archive.interruptRunning(midnight + 6);
    await usage.recover();
    const period = { first: '2026-12-20', last: '2026-12-21' };
    const rows = await usage.visits({ ...period, mode: 'room', limit: 5, offset: 0, hideBefore: midnight });
    expect(rows).toMatchObject({ total: 1, items: [{ code: guest.code, gameId: two, status: 'finished', phase: '第 1 夜', scriptName: '暗流涌动' }] });
    const report = await usage.report(period, 0);
    expect(report.room).toMatchObject({ sessions: 1, operated: 0, starts: 2, running: 0, finished: 1, interrupted: 1, active: 0 });
    expect(report.days['2026-12-20']?.room).toMatchObject({ sessions: 1, operated: 0 });
    expect(report.room).not.toHaveProperty('requests');
    const page = await archive.list(asAdmin, { limit: 1, query: 'abcdef', identity: 'mixed' });
    expect(page.items).toMatchObject([{ gameId: two, winner: 'good', endedAt: midnight + 4 }]);
    expect((await archive.list(asAdmin, { limit: 1, after: page.nextCursor! })).items)
      .toMatchObject([{ gameId: 'one', status: 'interrupted', endedAt: midnight + 6 }]);
  });

  it('同一网络的不同身份分开查询，跨日去重，切换网络和过期均保留正确边界', async () => {
    const usage = usageRepository();
    expect(await usage.networkKey('first')).toBe(await usage.networkKey('second'));
    const day = '2026-12-21';
    const sample = { day, network: 'a'.repeat(32), masked: '1.2.*.*', subject: '#AAA', mode: 'room' as const, at: midnight };
    const period = { first: day, last: '2026-12-22', offset: 0, limit: 20 };
    await usage.recordNetwork(sample);
    await usage.recordNetwork({ ...sample, day: period.last, at: midnight + 86_400_000 });
    await usage.recordNetwork({ ...sample, subject: '#BBB' });
    await usage.recordNetwork({ ...sample, subject: '@alice', mode: 'live-storytelling' });
    await usage.recordNetwork({ ...sample, network: 'b'.repeat(32), at: midnight + 200 });
    expect(await usage.networks(period)).toMatchObject({ distinct: 2, guests: 2, accounts: 1, total: 4 });
    expect(await usage.networks({ ...period, limit: 0 })).toMatchObject({ distinct: 2, total: 4, items: [] });
    const shared = await usage.networks({ ...period, network: sample.network, limit: 1 });
    expect(shared).toMatchObject({ distinct: 1, total: 3, items: [{ subject: '#AAA', at: midnight + 86_400_000 }] });
    expect(await usage.networks({ ...period, subject: '#AAA' })).toMatchObject({ distinct: 2, total: 2 });
    expect(await usage.networks({ ...period, first: period.last })).toMatchObject({ distinct: 1, total: 1 });
    await usage.prune(midnight + 1);
    expect(await usage.networks(period)).toMatchObject({ distinct: 2, total: 2 });
  });

  it('跨日的手动操作计入当天编号，自动读取不延长显示期限', async () => {
    const usage = usageRepository();
    const today = '2026-12-21';
    const period = { first: today, last: today };
    await usage.saveVisit(guest, '2026-12-20');
    await usage.saveVisit({ ...guest, lastSeen: midnight });
    expect((await usage.report(period, midnight)).room).toMatchObject({ active: 0, sessions: 0 });
    const action = { ...guest, lastSeen: midnight, lastActionAt: midnight };
    await usage.saveVisit(action, undefined, today);
    await usage.saveVisit(action, undefined, today);
    await usage.saveVisit({ ...action, lastSeen: midnight + 500_000 });
    expect((await usage.report(period, midnight)).room).toMatchObject({ active: 1, sessions: 1, operated: 1 });
    expect((await usage.report(period, midnight + 1)).room.active).toBe(0);
    const query = { ...period, mode: 'room' as const, limit: 1, offset: 0 };
    expect(await usage.visits({ ...query, hideBefore: midnight - 1 })).toMatchObject({
      total: 1, items: [{ lastActionAt: midnight }],
    });
    expect(await usage.visits({ ...query, hideBefore: midnight })).toEqual({ total: 0, items: [] });
    await usage.saveVisit({ ...action, lastActionAt: midnight + 1 }, today, today);
    expect((await usage.visits({ ...query, hideBefore: midnight })).total).toBe(1);
    await usage.saveVisit({ ...action, closed: 'exit' }, undefined, today);
    expect((await usage.visits({ ...query, hideBefore: 0 })).total).toBe(0);
    expect((await usage.report({ ...period, first: '2026-12-20' }, midnight)).room)
      .toMatchObject({ active: 0, sessions: 1, operated: 1 });
  });

  it('启动保护可续玩的游客身份和对局，按每局原始中断原因汇总和筛选', async () => {
    const usage = usageRepository();
    const day = '2026-12-21';
    const period = { first: day, last: day };
    await usage.saveVisit(guest, day);
    await usage.saveVisit({ ...guest, code: 'OTHER' }, day);
    await usage.recover([guest.code]);
    expect((await usage.readVisit(guest.code))?.closed).toBeNull();
    expect((await usage.readVisit('OTHER'))?.closed).toBe('restart');
    const old = await start('old');
    const protectedGame = await start('protected');
    const orphan = await start('orphan');
    await archive.update(old, { status: 'interrupted', endedAt: midnight + 1 });
    expect(await archive.interruptRunning(midnight + 2, [protectedGame])).toBe(1);
    expect((await archive.detail(asAdmin, protectedGame))?.status).toBe('running');
    expect((await archive.detail(asAdmin, orphan))?.interruptionReason).toBe('server-restart');
    await archive.update(protectedGame, { status: 'interrupted', endedAt: midnight + 3, interruptionReason: 'restart' });
    expect((await usage.report(period, 0)).room.interruptions).toEqual({ unknown: 1, 'server-restart': 1, restart: 1 });
    expect((await archive.list(asAdmin, { limit: 10, interruptionReason: 'unknown' })).items).toMatchObject([{ gameId: old }]);
    expect((await archive.list(asAdmin, { limit: 10, interruptionReason: 'restart' })).items).toMatchObject([{ gameId: protectedGame }]);
    expect((await usage.visits({ ...period, mode: 'room', limit: 5, offset: 0, hideBefore: 0 })).items)
      .toMatchObject([{ gameId: protectedGame, interruptionReason: 'restart' }]);
  });

  it('按首次成功发牌的北京时间和对局编号统计，和后台筛选结果一致', async () => {
    const usage = usageRepository();
    const one = await start('one');
    const two = await start('two');
    await start('three', midnight + 86_400_000);
    await start('four', midnight - 1);
    await archive.update(one, { deal, dealtAt: midnight + 86_400_000 });
    await archive.update(two, { status: 'finished', endedAt: midnight + 9, winner: 'evil' });
    const report = await usage.report({ first: '2026-12-21', last: '2026-12-22' }, 0);
    expect(report.room).toMatchObject({ starts: 3, running: 2, finished: 1, interrupted: 0 });
    expect(report.days['2026-12-21']?.room).toMatchObject({ starts: 2, running: 1, finished: 1 });
    expect(report.days['2026-12-22']?.room).toMatchObject({ starts: 1, running: 1, finished: 0 });
    const query = { limit: 10, from: midnight, until: midnight + 86_400_000, roomId, identity: 'with-guests' as const };
    expect((await archive.list(asAdmin, query)).items.map(row => row.gameId)).toEqual([two, one]);
    expect((await archive.list(asAdmin, { ...query, roomId: '1234567' })).items).toEqual([]);
    expect((await archive.list(asAdmin, { ...query, status: 'finished' })).items).toMatchObject([{ gameId: two }]);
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
