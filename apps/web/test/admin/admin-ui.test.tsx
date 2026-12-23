// @vitest-environment jsdom
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { cleanup, fireEvent, screen, waitFor, within } from '@testing-library/react';
import { render } from './renderWithToast';
import { mockDialogMethods } from '../fixtures/dialog';
import { AdminPage } from '../../src/features/admin/AdminPage';
import { AppHeader } from '../../src/app/shell/AppHeader';
import { AccountLobby } from '../../src/app/shell/AccountLobby';
import { clearRemarks } from '../../src/features/friends/remarkStore';
import { profile } from '../fixtures/snapshots';

const admin = { ...profile, role: 'admin' as const };
const metrics = { sessions: 2, requests: 7, finished: 1, interrupted: 0 };
const guests = { room: { ...metrics, active: 1 }, 'live-storytelling': { ...metrics, active: 0 } };
const account = { ...profile, id: 'target', username: 'alice', displayName: '爱丽丝', avatar: null, status: 'active' };
beforeEach(() => {
  clearRemarks();
  mockDialogMethods();
});
afterEach(() => { cleanup(); vi.unstubAllGlobals(); sessionStorage.clear(); history.replaceState({}, '', '/'); });
it('restores the admin route after validating the actual session', async () => {
  history.replaceState({}, '', '#admin');
  vi.stubGlobal('scrollTo', vi.fn());
  vi.stubGlobal('fetch', vi.fn(async (path: string) => {
    if (path === '/api/auth/me') return Response.json({ ...admin, avatar: null });
    if (path.startsWith('/api/admin/accounts')) return Response.json({ accounts: [], total: 0 });
    if (path === '/api/rooms/mine') return Response.json({ activeRoom: null });
    return Response.json({ incoming: [], outgoing: [] });
  }));
  render(<AccountLobby onEnterRoom={() => {}} />);
  await screen.findByRole('heading', { name: '后台管理' });
  await screen.findByText('没有符合条件的账号');
  expect(location.hash).toBe('#admin');
});
it('hides the admin entry and makes no admin requests for ordinary accounts', () => {
  // 顶栏会同步一次好友备注，除此之外普通账号不应发起任何请求。
  const fetcher = vi.fn(async (_path: string) => Response.json({ friends: [], total: 0, limit: 100 }));
  vi.stubGlobal('fetch', fetcher);
  render(<><AppHeader profile={profile} onHome={() => {}} onProfile={() => {}} onLogout={() => {}} /><AdminPage profile={profile} onHome={() => {}} /></>);
  fireEvent.click(screen.getByRole('button', { name: /个人菜单/ }));
  expect(screen.queryByRole('button', { name: '后台管理' })).toBeNull();
  expect(screen.getByText('没有后台管理权限')).toBeTruthy();
  expect(fetcher.mock.calls.map(([path]) => String(path))).toEqual(['/api/friends']);
});
it('filters and paginates accounts and confirms a write before sending it', async () => {
  let disabled = false;
  const fetcher = vi.fn(async (_path: string, init?: RequestInit) => {
    if (init?.method === 'PATCH') { disabled = true; return Response.json({ account: { ...account, status: 'disabled' } }); }
    return Response.json({ accounts: [{ ...account, status: disabled ? 'disabled' : 'active' }], total: 25 });
  }); vi.stubGlobal('fetch', fetcher);
  render(<AdminPage profile={admin} onHome={() => {}} />);
  await screen.findByText('爱丽丝');
  const table = screen.getByRole('table', { name: '账号列表' });
  const accountRow = within(table).getByRole('row', { name: /爱丽丝/ });
  expect(within(table).getByRole('columnheader', { name: '邮箱' })).toBeTruthy();
  expect(within(accountRow).getByRole('cell', { name: account.email })).toBeTruthy();
  expect(within(accountRow).getByRole('button', { name: '改邮箱' })).toBeTruthy();
  fireEvent.click(screen.getByRole('button', { name: '下一页' }));
  await waitFor(() => expect(fetcher).toHaveBeenCalledWith(expect.stringContaining('offset=20'), expect.anything()));
  await screen.findByText('爱丽丝');
  fireEvent.change(screen.getByRole('searchbox'), { target: { value: 'alice' } });
  fireEvent.click(screen.getByRole('button', { name: '搜索账号' }));
  await waitFor(() => expect(fetcher).toHaveBeenCalledWith('/api/admin/accounts?query=alice&offset=0&limit=20', expect.anything()));
  fireEvent.click(await screen.findByRole('button', { name: '停用账号' }));
  expect(fetcher.mock.calls.some(([, init]) => init?.method === 'PATCH')).toBe(false);
  fireEvent.click(screen.getByRole('button', { name: '确认操作' }));
  await screen.findByRole('button', { name: '启用账号' });
  expect(fetcher).toHaveBeenCalledWith('/api/admin/accounts/target/status', expect.objectContaining({ method: 'PATCH', body: JSON.stringify({ status: 'disabled' }) }));
});
it('edits an email and resets a password through the admin forms', async () => {
  const fetcher = vi.fn(async (path: string, _init?: RequestInit) => {
    if (path.endsWith('/email')) return Response.json({ account: { ...account, email: 'new@qq.com' } });
    if (path.endsWith('/reset-password')) return Response.json({ account });
    return Response.json({ accounts: [{ ...account }], total: 1 });
  }); vi.stubGlobal('fetch', fetcher);
  render(<AdminPage profile={admin} onHome={() => {}} />);
  await screen.findByText('爱丽丝');

  fireEvent.click(screen.getByRole('button', { name: '改邮箱' }));
  expect(screen.getByRole('heading', { name: '修改「爱丽丝」的邮箱' })).toBeTruthy();
  fireEvent.change(screen.getByLabelText(/^新邮箱/), { target: { value: '' } });
  fireEvent.click(screen.getByRole('button', { name: '保存邮箱' }));
  expect(screen.getByRole('alert').textContent).toContain('请输入新邮箱');
  expect(fetcher.mock.calls.some(([, init]) => init?.method === 'PATCH')).toBe(false);

  fireEvent.change(screen.getByLabelText(/^新邮箱/), { target: { value: 'new@qq.com' } });
  fireEvent.click(screen.getByRole('button', { name: '保存邮箱' }));
  await waitFor(() => expect(fetcher).toHaveBeenCalledWith('/api/admin/accounts/target/email', expect.objectContaining({ method: 'PATCH', body: JSON.stringify({ email: 'new@qq.com' }) })));
  await screen.findByText(/邮箱已更新/);

  fireEvent.click(screen.getByRole('button', { name: '重置密码' }));
  expect(screen.getByRole('heading', { name: '重置「爱丽丝」的密码' })).toBeTruthy();
  fireEvent.change(screen.getByLabelText(/^新密码/), { target: { value: 'a long new password' } });
  fireEvent.change(screen.getByLabelText(/^确认新密码/), { target: { value: 'a typo' } });
  fireEvent.click(screen.getByRole('button', { name: '确认重置' }));
  expect(screen.getByRole('alert').textContent).toContain('两次输入的密码不一致');
  expect(fetcher.mock.calls.some(([, init]) => init?.method === 'POST')).toBe(false);

  fireEvent.change(screen.getByLabelText(/^确认新密码/), { target: { value: 'a long new password' } });
  fireEvent.click(screen.getByRole('button', { name: '确认重置' }));
  await waitFor(() => expect(fetcher).toHaveBeenCalledWith('/api/admin/accounts/target/reset-password', expect.objectContaining({ method: 'POST', body: JSON.stringify({ password: 'a long new password' }) })));
  await screen.findByText(/密码已重置/);
});
it('从账号管理直接查看该用户的线下说书存档，覆盖之前的搜索', async () => {
  history.replaceState({}, '', '#admin/accounts');
  sessionStorage.setItem('ticktale.view.v1.admin:' + admin.id + '.usage', JSON.stringify({ query: 'bob', offset: 20, status: 'finished' }));
  vi.stubGlobal('fetch', async (path: string) => {
    if (path.startsWith('/api/admin/accounts')) return Response.json({ accounts: [account], total: 1 });
    const params = new URL(path, location.href).searchParams;
    if (params.get('query') === '@alice' && params.get('offset') === '0' && !params.has('status')) {
      return Response.json({ days: [], roomGuestSessions: 0, guestStories: [], saves: { total: 0, owners: 0, items: [] } });
    }
    throw Error(path);
  });
  render(<AdminPage profile={admin} onHome={vi.fn()} />);
  fireEvent.click(await screen.findByRole('button', { name: '线下存档' }));
  await screen.findByText('没有符合条件的存档');
  expect(screen.getByDisplayValue('@alice')).toBeTruthy();
});

it('使用情况只读取游客数据，能查看已退出的线下局、按日期统计并定位有游客的联机房间', async () => {
  history.replaceState({}, '', '#admin/usage');
  const room = { id: '123456', title: '周末房间', status: 'playing', hostId: 'host', hostDisplayName: '房主',
    storyteller: { kind: 'human', accountId: 'host' }, storytellerDisplayName: '房主', seatCount: 7, memberLimit: 20,
    spectatorVisibility: 'public', memberCount: 8, occupiedSeats: 7, guestCount: 2, aiCount: 0,
    hasActiveGame: true, script: null, version: 1, createdAt: 1, updatedAt: 1 };
  vi.stubGlobal('fetch', async (path: string) => {
    const url = new URL(path, 'http://localhost');
    if (url.pathname === '/api/admin/usage/guests') return Response.json({
      guests, visitors: { total: 1, items: [{ code: url.searchParams.get('period') === 'yesterday' ? 'BB2F' : 'AA2F',
        mode: 'live-storytelling', createdAt: 10, lastSeen: 12, closed: 'exit', requests: 4, phase: '已结束',
        scriptName: '临时拼板', seatCount: 7, gameId: 'guest-game', roomId: null, status: 'finished' }] },
      days: [{ day: '2026-12-21', room: metrics, 'live-storytelling': metrics,
        guestRooms: 3, guestJoins: 4, guestGames: 1, guestDeals: 1 }],
    });
    if (url.pathname === '/api/admin/rooms' && url.searchParams.get('kind') === 'guest') {
      return Response.json(url.searchParams.get('query') === '不存在' ? { rooms: [], total: 0 } : { rooms: [room], total: 1 });
    }
    throw new Error(path);
  });
  render(<AdminPage profile={admin} onHome={vi.fn()} />);
  await screen.findByText('临时拼板');
  expect(screen.getByText(/#AA2F/)).toBeTruthy();
  expect(screen.getByText(/已退出/)).toBeTruthy();
  expect(screen.getByText('独立会话')).toBeTruthy();
  fireEvent.change(screen.getByLabelText('统计时段'), { target: { value: 'yesterday' } });
  await screen.findByText(/#BB2F/);
  expect(screen.queryByText(/账号线下说书|搜索存档|账号周末局/)).toBeNull();
  fireEvent.click(screen.getByRole('button', { name: '查看游客房间' }));
  await screen.findByText('周末房间');
  expect(screen.getByText(/#123456/)).toBeTruthy();
  expect(screen.getByText(/游客 2/)).toBeTruthy();
  expect(screen.queryByRole('button', { name: '查看对局' })).toBeNull();
  fireEvent.change(screen.getByRole('searchbox'), { target: { value: '不存在' } });
  fireEvent.click(screen.getByRole('button', { name: '搜索房间' }));
  await screen.findByText('没有符合条件的房间');
});

it('prevents disabling admins and shows a failed room close in a toast while retaining confirmation', async () => {
  const room = { id: '123456', title: '测试房间', status: 'playing', hostId: 'host', hostDisplayName: '房主', storyteller: { kind: 'human', accountId: 'host' }, storytellerDisplayName: '房主', seatCount: 7, memberLimit: 20, spectatorVisibility: 'public', memberCount: 8, occupiedSeats: 7, hasActiveGame: true, script: null, version: 1, createdAt: 1, updatedAt: 1 };
  const fetcher = vi.fn(async (path: string) => path.endsWith('/close') ? Response.json({ error: { message: '失败' } }, { status: 500 })
    : path.includes('/rooms') ? Response.json({ rooms: [room], total: 1 }) : Response.json({ accounts: [{ ...account, role: 'admin' }], total: 1 }));
  vi.stubGlobal('fetch', fetcher);
  render(<AdminPage profile={admin} onHome={() => {}} />);
  expect((await screen.findByRole('button', { name: '停用账号' }) as HTMLButtonElement).disabled).toBe(true);
  expect((screen.getByRole('button', { name: '重置密码' }) as HTMLButtonElement).disabled).toBe(true);
  expect((screen.getByRole('button', { name: '改邮箱' }) as HTMLButtonElement).disabled).toBe(true);
  fireEvent.click(screen.getByRole('tab', { name: '房间管理' }));
  fireEvent.click(await screen.findByRole('button', { name: '解散房间' }));
  expect(screen.getByText(/正在进行的对局也会中断/)).toBeTruthy();
  fireEvent.click(screen.getByRole('button', { name: '确认操作' }));
  await screen.findByRole('alert');
  expect(screen.getByText('操作未成功，请刷新后重试。').closest('.toast--error')).not.toBeNull();
  expect(screen.getByRole('dialog').querySelector('.form-error')).toBeNull();
  expect(screen.getByRole('button', { name: '确认操作' })).toBeTruthy();
});
