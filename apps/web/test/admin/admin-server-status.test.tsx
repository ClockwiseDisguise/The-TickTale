// @vitest-environment jsdom
import { afterEach, expect, it, vi } from 'vitest';
import { act, cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import type { AdminServerStatusDto } from '@ticktale/protocol';
import { AdminPage } from '../../src/features/admin/AdminPage';
import { ServerStatus } from '../../src/features/admin/ServerStatus';
import { profile } from '../fixtures/snapshots';

const status: AdminServerStatusDto = {
  startedAt: new Date(2026, 0, 2, 3, 4, 5).getTime(),
  uptimeSeconds: 90_061,
  nodeVersion: 'v22.0.0',
  pid: 4321,
  storage: 'database',
  cpu: {
    cores: 8, load1: 0.5, load5: 0.4, load15: 0.3,
    processUserMs: 5_000, processSystemMs: 2_000, averagePercent: 28.4,
  },
  memory: {
    processRssBytes: 104_857_600, heapUsedBytes: 52_428_800, heapTotalBytes: 67_108_864,
    externalBytes: 1_048_576, systemTotalBytes: 8_589_934_592, systemFreeBytes: 4_294_967_296,
  },
  disk: { totalBytes: 536_870_912_000, freeBytes: 214_748_364_800, availableBytes: 214_748_364_800 },
  network: { interfaces: [
    {
      name: 'eth0', internal: false, up: true, mac: 'aa:bb:cc:dd:ee:ff',
      addresses: [{ family: 'IPv4', address: '192.0.2.10', cidr: '192.0.2.10/24' }],
      receivedBytes: 1_073_741_824, sentBytes: 536_870_912, receiveErrors: 0, transmitErrors: 0,
    },
    {
      name: 'lo', internal: true, up: true, mac: null,
      addresses: [{ family: 'IPv4', address: '127.0.0.1', cidr: '127.0.0.1/8' }],
      receivedBytes: 1_024, sentBytes: 1_024, receiveErrors: 0, transmitErrors: 0,
    },
  ] },
};

afterEach(() => { cleanup(); vi.unstubAllGlobals(); });

it('loads server metrics once per visit and refreshes on demand', async () => {
  const fetcher = vi.fn(async (path: string) => {
    if (path === '/api/admin/status') return Response.json({ status });
    return Response.json({ accounts: [], total: 0 });
  });
  vi.stubGlobal('fetch', fetcher);
  render(<AdminPage profile={{ ...profile, role: 'admin' }} onHome={() => {}} />);

  fireEvent.click(screen.getByRole('tab', { name: '服务器状态' }));
  expect(await screen.findByText('1 天 1 小时')).toBeTruthy();
  expect(screen.getByText('2026-01-02 03:04:05')).toBeTruthy();
  expect(screen.getByText('v22.0.0 · PID 4321')).toBeTruthy();
  expect(screen.getByText('PostgreSQL + Redis')).toBeTruthy();
  expect(screen.getByText('28.4%')).toBeTruthy();
  expect(screen.getByText('0.50 / 0.40 / 0.30')).toBeTruthy();
  expect(screen.getByText('7 秒')).toBeTruthy();
  expect(screen.getByText('100 MB')).toBeTruthy();
  expect(screen.getByText('300 GB / 500 GB')).toBeTruthy();
  expect(screen.getByText('200 GB')).toBeTruthy();
  expect(screen.getByRole('progressbar', { name: '系统内存使用率' }).getAttribute('aria-valuenow')).toBe('50');
  expect(screen.getByRole('progressbar', { name: '磁盘使用率' }).getAttribute('aria-valuenow')).toBe('60');
  expect(screen.getByText('eth0')).toBeTruthy();
  expect(screen.getByText('192.0.2.10')).toBeTruthy();
  expect(screen.getByText('127.0.0.1')).toBeTruthy();
  expect(screen.getByText('接收 1 GB')).toBeTruthy();
  expect(screen.getByText('发送 512 MB')).toBeTruthy();

  const statusCalls = () => fetcher.mock.calls.filter(([path]) => path === '/api/admin/status').length;
  expect(statusCalls()).toBe(1);

  fireEvent.click(screen.getByRole('button', { name: '刷新' }));
  await waitFor(() => expect(statusCalls()).toBe(2));
  expect(await screen.findByText('1 天 1 小时')).toBeTruthy();
});

it('keeps metric cards mounted while a refresh is pending', async () => {
  let resolve!: (response: Response) => void;
  const refresh = new Promise<Response>(complete => { resolve = complete; });
  let reads = 0;
  vi.stubGlobal('fetch', vi.fn(() => ++reads === 1 ? Promise.resolve(Response.json({ status })) : refresh));
  render(<ServerStatus />);
  expect(screen.getByText('正在读取服务器状态…')).toBeTruthy();
  const metric = await screen.findByText('1 天 1 小时');
  const card = metric.closest('article');

  fireEvent.click(screen.getByRole('button', { name: '刷新' }));
  expect(screen.getByText('1 天 1 小时')).toBe(metric);
  expect(screen.queryByText('正在读取服务器状态…')).toBeNull();
  expect(screen.getByRole('button', { name: '刷新' }).getAttribute('aria-busy')).toBe('true');
  expect((screen.getByRole('button', { name: '刷新' }) as HTMLButtonElement).disabled).toBe(true);
  fireEvent.click(screen.getByRole('button', { name: '刷新' }));
  expect(reads).toBe(2);

  await act(async () => { resolve(Response.json({ status: { ...status, uptimeSeconds: 60 } })); });
  expect((await screen.findByText('1 分钟')).closest('article')).toBe(card);
  expect(screen.getByRole('button', { name: '刷新' }).getAttribute('aria-busy')).toBe('false');
});

it('clears retained server metrics after a forbidden refresh', async () => {
  let resolve!: (response: Response) => void;
  const refresh = new Promise<Response>(complete => { resolve = complete; });
  let reads = 0;
  vi.stubGlobal('fetch', vi.fn(() => ++reads === 1 ? Promise.resolve(Response.json({ status })) : refresh));
  render(<ServerStatus />);
  await screen.findByText('192.0.2.10');
  fireEvent.click(screen.getByRole('button', { name: '刷新' }));
  await act(async () => { resolve(Response.json({ error: { code: 'forbidden', message: 'private-server-detail' } }, { status: 403 })); });
  expect((await screen.findByRole('alert')).textContent).toContain('管理权限已失效');
  expect(screen.queryByText('192.0.2.10')).toBeNull();
  expect(screen.queryByText('private-server-detail')).toBeNull();
});

it('retains server metrics after a transient refresh failure and updates them on retry', async () => {
  let resolve!: (response: Response) => void;
  const refresh = new Promise<Response>(complete => { resolve = complete; });
  vi.stubGlobal('fetch', vi.fn()
    .mockResolvedValueOnce(Response.json({ status }))
    .mockReturnValueOnce(refresh)
    .mockResolvedValueOnce(Response.json({ status: { ...status, uptimeSeconds: 60 } })));
  render(<ServerStatus />);
  const card = (await screen.findByText('1 天 1 小时')).closest('article');
  fireEvent.click(screen.getByRole('button', { name: '刷新' }));
  await act(async () => { resolve(Response.json({}, { status: 500 })); });
  expect((await screen.findByRole('alert')).textContent).toContain('暂时无法读取服务器状态');
  expect(screen.getByText('1 天 1 小时').closest('article')).toBe(card);
  fireEvent.click(screen.getByRole('button', { name: '重新加载' }));
  expect((await screen.findByText('1 分钟')).closest('article')).toBe(card);
});
