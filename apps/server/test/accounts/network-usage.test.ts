import { expect, it } from 'vitest';
import { createInMemoryModeUsageRepository } from '@ticktale/persistence';
import { createModeUsage } from '../../src/application/records/mode-usage.js';
import { identifyNetwork, networkContext } from '../../src/application/records/network-usage.js';
import { consoleLogger } from '../../src/infrastructure/logger.js';

const request = (address: string, peer = '127.0.0.1') => ({
  socket: { remoteAddress: peer }, headers: { 'x-real-ip': address, 'x-forwarded-for': '192.0.2.9' },
});

it('仅信任回环监听的本机反代，忽略外部传来的地址头和无法识别的来源', () => {
  const direct = identifyNetwork(request('192.0.2.9', '203.0.113.1'), 'test', true);
  expect(direct?.masked).toBe('203.0.*.*');
  expect(identifyNetwork(request('203.0.113.1', '::ffff:127.0.0.1'), 'test', true)).toEqual(direct);
  expect(identifyNetwork(request('::ffff:cb00:7101', '::1'), 'test', true)).toEqual(direct);
  expect(identifyNetwork(request('203.0.113.1'), 'test', false)).toBeUndefined();
  for (const value of ['127.0.0.1', '::1', '::', '0.0.0.0', 'bad', '192.0.2.9, 192.0.2.10']) {
    expect(identifyNetwork(request(value), 'test', true)).toBeUndefined();
  }
  const v6 = identifyNetwork(request('2001:0DB8:0000:0000:0000:0000:0000:0001'), 'test', true);
  expect(v6?.masked).toBe('2001:db8:*:*');
  expect(identifyNetwork(request('2001:db8::1'), 'test', true)).toEqual(v6);
  expect(identifyNetwork(request('2001:db8::2'), 'test', true)?.network).not.toBe(v6?.network);
  expect(identifyNetwork(request('2001:db8::1'), 'another', true)?.network).not.toBe(v6?.network);
});

it('同一 WiFi 下的 15 个游客按操作分别计活跃，换网、跨日和后台恢复不重复计算游客', async () => {
  const repo = createInMemoryModeUsageRepository();
  let time = Date.parse('2027-01-03T23:59:00+08:00');
  const usage = createModeUsage(repo, () => time, consoleLogger);
  const run = await networkContext(repo, '127.0.0.1');
  const wifi = request('203.0.113.1');
  const mobile = request('203.0.113.2');
  const today = { period: 'today', limit: 20, offset: 0 } as const;
  const guests = (operated = false) => usage.readGuests({ ...today, mode: 'room', operated });
  run(wifi, () => {
    for (let i = 0; i < 16; i++) usage.tracking.enter('g' + i, 'room', 'CODE' + i);
  });
  expect((await guests()).guests.room).toMatchObject({ sessions: 16, operated: 0, active: 0 });
  expect((await usage.readNetworks(today)).distinct).toBe(0);
  await Promise.all(Array.from({ length: 15 }, (_, i) => run(wifi, async () => {
    await Promise.resolve();
    usage.tracking.action('g' + i);
    usage.tracking.action('g' + i);
  })));
  expect((await guests(true)).visitors.total).toBe(15);
  expect((await guests()).guests.room).toMatchObject({ sessions: 16, operated: 15, active: 15 });
  expect(await usage.readNetworks(today)).toMatchObject({ distinct: 1, guests: 15, total: 15 });
  run(mobile, () => usage.tracking.action('g0'));
  expect(await usage.readNetworks({ ...today, subject: '#CODE0' })).toMatchObject({ distinct: 2, guests: 1 });
  time += 6 * 60_000;
  run(wifi, () => usage.tracking.enter('g0', 'room'));
  expect((await guests()).guests.room).toMatchObject({ sessions: 0, operated: 0, active: 0 });
  expect((await usage.readNetworks(today)).distinct).toBe(0);
  const next = await networkContext(repo, 'localhost');
  next(wifi, () => usage.tracking.action('g0'));
  expect((await guests()).guests.room).toMatchObject({ sessions: 1, operated: 1, active: 1 });
  expect(await usage.readNetworks({ ...today, period: 'week' })).toMatchObject({ distinct: 2, guests: 15, total: 16 });
});
