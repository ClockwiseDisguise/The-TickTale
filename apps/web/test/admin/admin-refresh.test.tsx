// @vitest-environment jsdom
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { act, cleanup, fireEvent, screen, within } from '@testing-library/react';
import { render } from './renderWithToast';
import { mockDialogMethods } from '../fixtures/dialog';
import { AdminPage } from '../../src/features/admin/AdminPage';
import { profile } from '../fixtures/snapshots';
import { deferredResponse } from '../fixtures/deferredResponse';

const admin = { ...profile, role: 'admin' as const };
const account = { ...profile, id: 'target', username: 'alice', displayName: '爱丽丝', avatar: null, status: 'active' };
const room = { id: '123456', title: '测试房间', status: 'playing', hostId: 'host', hostDisplayName: '房主', storyteller: { kind: 'human', accountId: 'host' }, storytellerDisplayName: '房主', seatCount: 7, memberLimit: 20, spectatorVisibility: 'public', memberCount: 8, occupiedSeats: 7, hasActiveGame: true, script: null, version: 1, createdAt: 1, updatedAt: 1 };


beforeEach(mockDialogMethods);
afterEach(() => { cleanup(); vi.unstubAllGlobals(); });

it('keeps the current account list mounted while refreshing and blocks stale operations', async () => {
  const refresh = deferredResponse();
  let reads = 0;
  vi.stubGlobal('fetch', vi.fn(() => ++reads === 1
    ? Promise.resolve(Response.json({ accounts: [account], total: 25 })) : refresh.promise));
  render(<AdminPage profile={admin} onHome={() => {}} />);
  expect(screen.getByText('正在读取账号…')).toBeTruthy();
  const row = (await screen.findByText('爱丽丝')).closest('tr');
  const list = row?.parentElement;

  fireEvent.click(screen.getByRole('button', { name: '刷新列表' }));
  expect(screen.getByText('爱丽丝').closest('tr')).toBe(row);
  expect(screen.queryByText('正在读取账号…')).toBeNull();
  expect(screen.getByRole('tabpanel').getAttribute('aria-busy')).toBe('true');
  for (const name of ['刷新列表', '改邮箱', '重置密码', '停用账号', '下一页']) {
    expect((screen.getByRole('button', { name }) as HTMLButtonElement).disabled).toBe(true);
    fireEvent.click(screen.getByRole('button', { name }));
  }
  expect(reads).toBe(2);
  expect(screen.queryByRole('dialog')).toBeNull();

  await act(async () => { refresh.resolve(Response.json({ accounts: [{ ...account, displayName: '新的昵称' }], total: 25 })); });
  expect((await screen.findByText('新的昵称')).closest('tr')).toBe(row);
  expect(row?.parentElement).toBe(list);
  expect(screen.getByRole('tabpanel').getAttribute('aria-busy')).toBe('false');
  expect((screen.getByRole('button', { name: '停用账号' }) as HTMLButtonElement).disabled).toBe(false);
});

it.each(['filter', 'search', 'page'] as const)('hides old accounts while loading a different %s', async kind => {
  const next = deferredResponse();
  let reads = 0;
  vi.stubGlobal('fetch', vi.fn(() => ++reads === 1
    ? Promise.resolve(Response.json({ accounts: [account], total: 25 })) : next.promise));
  render(<AdminPage profile={admin} onHome={() => {}} />);
  await screen.findByText('爱丽丝');
  if (kind === 'filter') fireEvent.change(screen.getByRole('combobox', { name: '状态筛选' }), { target: { value: 'disabled' } });
  else if (kind === 'search') {
    fireEvent.change(screen.getByRole('searchbox'), { target: { value: 'bob' } });
    fireEvent.click(screen.getByRole('button', { name: '搜索账号' }));
  } else fireEvent.click(screen.getByRole('button', { name: '下一页' }));
  expect(screen.queryByText('爱丽丝')).toBeNull();
  expect(screen.getByText('正在读取账号…')).toBeTruthy();
  await act(async () => { next.resolve(Response.json({ accounts: [], total: 0 })); });
  await screen.findByText('没有符合条件的账号');
});

it('starts a fresh account load after leaving the list module', async () => {
  const returned = deferredResponse();
  let reads = 0;
  vi.stubGlobal('fetch', vi.fn((path: string) => {
    if (path.startsWith('/api/admin/accounts')) return ++reads === 1
      ? Promise.resolve(Response.json({ accounts: [account], total: 1 })) : returned.promise;
    return Promise.resolve(Response.json({ rooms: [], total: 0 }));
  }));
  render(<AdminPage profile={admin} onHome={() => {}} />);
  await screen.findByText('爱丽丝');
  fireEvent.click(screen.getByRole('tab', { name: '房间管理' }));
  await screen.findByText('没有符合条件的房间');
  fireEvent.click(screen.getByRole('tab', { name: '账号管理' }));
  expect(screen.queryByText('爱丽丝')).toBeNull();
  expect(screen.getByText('正在读取账号…')).toBeTruthy();
  await act(async () => { returned.resolve(Response.json({ accounts: [], total: 0 })); });
  await screen.findByText('没有符合条件的账号');
});

it('clears retained accounts when refresh reports lost admin permission', async () => {
  const refresh = deferredResponse();
  let reads = 0;
  vi.stubGlobal('fetch', vi.fn(() => ++reads === 1
    ? Promise.resolve(Response.json({ accounts: [account], total: 1 })) : refresh.promise));
  render(<AdminPage profile={admin} onHome={() => {}} />);
  await screen.findByText('爱丽丝');
  fireEvent.click(screen.getByRole('button', { name: '刷新列表' }));
  await act(async () => { refresh.resolve(Response.json({ error: { code: 'forbidden', message: 'private-server-detail' } }, { status: 403 })); });
  expect((await screen.findByRole('alert')).textContent).toContain('管理权限已失效');
  expect(screen.queryByText('爱丽丝')).toBeNull();
  expect(screen.queryByText('private-server-detail')).toBeNull();
  expect(screen.queryByRole('button', { name: '停用账号' })).toBeNull();
});

it.each([false, true])('同号历史房间按单次开房打开对局并停用大厅轮询，紧凑界面 %s', async compact => {
  vi.stubGlobal('matchMedia', () => ({ matches: compact }));
  const timers = vi.spyOn(window, 'setInterval');
  const cleared = vi.spyOn(window, 'clearInterval');
  const record = {
    roomId: '123456', status: 'closed', hostDisplayName: '房主', starterDisplayName: '开局人',
    scriptName: '暗流涌动', seatCount: 5, peakMembers: 6, peakGuests: 2, peakAi: 1, hasGuests: true, mixed: true, hasAi: true,
    createdAt: 1, closedAt: 2000, lastSeen: 2000,
  };
  const fetcher = vi.fn(async (path: string) => {
    if (path.startsWith('/api/admin/rooms/history')) return Response.json({
      rooms: [{ ...record, title: '第一桌', instanceId: 'first', gameIds: ['first-game'] },
        { ...record, title: '第二桌', instanceId: 'second', gameIds: ['second-game'] }],
      total: 2, overview: { guests: 2, mixed: 2, ai: 2, games: 2 },
    });
    if (path.startsWith('/api/admin/rooms')) return Response.json({ rooms: [], total: 0 });
    return Response.json({}, { status: 403 });
  });
  vi.stubGlobal('fetch', fetcher);
  history.replaceState({}, '', '#admin/rooms');
  try {
    render(<AdminPage profile={admin} onHome={vi.fn()} />);
    await screen.findByText('没有符合条件的房间');
    const poll = timers.mock.calls.findIndex(([, ms]) => ms === 15_000);
    expect(poll).toBeGreaterThanOrEqual(0);
    fireEvent.click(screen.getByRole('button', { name: '历史房间' }));
    expect(cleared).toHaveBeenCalledWith(timers.mock.results[poll]!.value);
    const second = await screen.findByText(/第二桌/);
    expect(screen.queryByRole('button', { name: '解散房间' })).toBeNull();
    if (compact) fireEvent.click(second);
    const target = compact ? screen.getByRole('dialog') : second.closest('tr')!;
    fireEvent.click(within(target).getByRole('button', { name: '查看对局' }));
    await screen.findByRole('alert');
    expect(fetcher.mock.calls.filter(([path]) => path.includes('/admin/games')).map(([path]) => path))
      .toEqual(['/api/admin/games/second-game']);
    expect(screen.queryByText(/第一桌/)).toBeNull();
  } finally {
    timers.mockRestore();
    cleared.mockRestore();
    history.replaceState({}, '', '/');
    sessionStorage.clear();
  }
});

it('房间历史读取权限失效后，重新选择房间管理也不会恢复已缓存的列表', async () => {
  vi.stubGlobal('fetch', async (path: string) => {
    if (path.includes('/admin/games')) return Response.json({}, { status: 403 });
    if (path.includes('/admin/rooms')) return Response.json({ rooms: [room], total: 1 });
    return Response.json({ accounts: [], total: 0 });
  });
  render(<AdminPage profile={admin} onHome={vi.fn()} />);
  fireEvent.click(screen.getByRole('tab', { name: '房间管理' }));
  fireEvent.click(await screen.findByRole('button', { name: '同房号对局' }));
  await screen.findByRole('alert');
  fireEvent.click(screen.getByRole('tab', { name: '房间管理' }));
  expect(screen.queryByText('测试房间')).toBeNull();
  expect(screen.getByRole('alert').textContent).toContain('管理权限已失效');
});

it.each([
  { button: '停用账号', confirm: '确认操作' },
  { button: '改邮箱', confirm: '保存邮箱' },
  { button: '重置密码', confirm: '确认重置' },
  { button: '解散房间', confirm: '确认操作' },
])('clears private lists and dialogs when $button is forbidden', async ({ button, confirm }) => {
  const write = deferredResponse();
  vi.stubGlobal('fetch', vi.fn((path: string, init?: RequestInit) => {
    if (init?.method && init.method !== 'GET') return write.promise;
    return Promise.resolve(path.includes('/admin/rooms') ? Response.json({ rooms: [room], total: 1 }) : Response.json({ accounts: [account], total: 1 }));
  }));
  render(<AdminPage profile={admin} onHome={() => {}} />);
  await screen.findByText('爱丽丝');
  if (button === '解散房间') fireEvent.click(screen.getByRole('tab', { name: '房间管理' }));
  fireEvent.click(await screen.findByRole('button', { name: button }));
  if (button === '改邮箱') fireEvent.change(screen.getByLabelText(/^新邮箱/), { target: { value: 'new@qq.com' } });
  if (button === '重置密码') {
    fireEvent.change(screen.getByLabelText(/^新密码/), { target: { value: 'private new password' } });
    fireEvent.change(screen.getByLabelText(/^确认新密码/), { target: { value: 'private new password' } });
  }
  fireEvent.click(screen.getByRole('button', { name: confirm }));
  await act(async () => { write.resolve(Response.json({ error: { code: 'forbidden', message: 'private-server-detail' } }, { status: 403 })); });
  expect((await screen.findByRole('alert')).textContent).toContain('管理权限已失效');
  expect(screen.queryByRole('dialog')).toBeNull();
  expect(screen.queryByText('爱丽丝')).toBeNull();
  expect(screen.queryByText('测试房间')).toBeNull();
  expect(screen.queryByDisplayValue('private new password')).toBeNull();
  expect(screen.queryByText('private-server-detail')).toBeNull();
});

it('ignores an in-flight list response after an admin write loses permission', async () => {
  const write = deferredResponse();
  const read = deferredResponse();
  let reads = 0;
  vi.stubGlobal('fetch', vi.fn((_path: string, init?: RequestInit) => {
    if (init?.method && init.method !== 'GET') return write.promise;
    return ++reads === 1 ? Promise.resolve(Response.json({ accounts: [account], total: 1 })) : read.promise;
  }));
  render(<AdminPage profile={admin} onHome={() => {}} />);
  fireEvent.click(await screen.findByRole('button', { name: '停用账号' }));
  fireEvent.click(screen.getByRole('button', { name: '确认操作' }));
  fireEvent.change(screen.getByRole('combobox', { name: '状态筛选' }), { target: { value: 'disabled' } });
  expect(screen.getByText('正在读取账号…')).toBeTruthy();
  await act(async () => { write.resolve(Response.json({ error: { code: 'forbidden' } }, { status: 403 })); });
  expect((await screen.findByRole('alert')).textContent).toContain('管理权限已失效');
  await act(async () => { read.resolve(Response.json({ accounts: [account], total: 1 })); });
  expect(screen.queryByText('爱丽丝')).toBeNull();
  expect(screen.queryByRole('dialog')).toBeNull();
  expect(screen.getByRole('alert').textContent).toContain('管理权限已失效');
});

it('retains a failed refresh list while keeping stale write actions locked until retry', async () => {
  const refresh = deferredResponse();
  vi.stubGlobal('fetch', vi.fn()
    .mockResolvedValueOnce(Response.json({ accounts: [account], total: 25 }))
    .mockReturnValueOnce(refresh.promise)
    .mockResolvedValueOnce(Response.json({ accounts: [{ ...account, displayName: '重试后的昵称' }], total: 25 })));
  render(<AdminPage profile={admin} onHome={() => {}} />);
  const row = (await screen.findByText('爱丽丝')).closest('tr');
  fireEvent.click(screen.getByRole('button', { name: '刷新列表' }));
  await act(async () => { refresh.resolve(Response.json({}, { status: 500 })); });
  expect((await screen.findByRole('alert')).textContent).toContain('暂时无法读取管理数据');
  expect(screen.getByText('爱丽丝').closest('tr')).toBe(row);
  for (const name of ['改邮箱', '重置密码', '停用账号', '下一页']) {
    expect((screen.getByRole('button', { name }) as HTMLButtonElement).disabled).toBe(true);
  }
  fireEvent.click(screen.getByRole('button', { name: '重新加载' }));
  expect((await screen.findByText('重试后的昵称')).closest('tr')).toBe(row);
  expect((screen.getByRole('button', { name: '停用账号' }) as HTMLButtonElement).disabled).toBe(false);
});
