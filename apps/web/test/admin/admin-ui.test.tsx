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
const metrics = { sessions: 2, operated: 1, starts: 3, running: 1, finished: 1, interrupted: 1 };
const network = 'abcdef'.padEnd(32, '0');
function networkDemo(url: URL) {
  const query = url.searchParams;
  const items = ['#AA2F', '#BB2F', '@alice'].filter(subject => {
    if (query.has('subject')) return query.get('subject') === subject;
    return !query.has('network') || query.get('network') === network;
  }).map(subject => ({ subject, network, masked: '203.0.*.*', mode: 'room', at: 1000 }));
  return Response.json({ distinct: items.length ? 1 : 0, accounts: items.filter(row => row.subject.startsWith('@')).length,
    guests: items.filter(row => row.subject.startsWith('#')).length, total: items.length,
    items: query.get('limit') === '0' ? [] : items });
}
const guests = { room: { ...metrics, active: 1 }, 'live-storytelling': { ...metrics, active: 0, interruptions: { 'guest-exit': 1 } } };
const counts = { total: 3, day: 2, deep: 1, openThree: 1, finished: 1, running: 1, interrupted: 1 };
const total = { ...counts, nominated: 1, finalThree: 1, settledLong: 0, people: 3,
  medianMinutes: 42, measured: 1, voiceGames: 0, voiceMembers: 0 };
const center = { ...total, previous: total, fromDate: '2026-12-21', toDate: '2026-12-27', computedAt: 100,
  identities: { guest: 1, mixed: 1, account: 1 }, guestPeople: 2, accountPeople: 1, frequencies: [1,2,0,0],
  days: [], modes: [{ ...counts, name: 'live-storytelling' }], byIdentity: [], seats: [], stages: [{ ...counts, name: 'deep' }],
  activities: [], spans: [], scripts: [], roles: [], interruptions: [], voicedSample: 0, noScript: 0 };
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

it('数据中心按日期查看已退出的游客线下局，能定位有游客的联机房间', async () => {
  history.replaceState({}, '', '#admin/usage');
  const room = { id: '123456', title: '周末房间', status: 'playing', hostId: 'host', hostDisplayName: '房主',
    storyteller: { kind: 'human', accountId: 'host' }, storytellerDisplayName: '房主', seatCount: 7, memberLimit: 20,
    spectatorVisibility: 'public', memberCount: 8, occupiedSeats: 7, guestCount: 2, aiCount: 0,
    hasActiveGame: true, script: null, version: 1, createdAt: 1, updatedAt: 1 };
  vi.stubGlobal('fetch', async (path: string) => {
    const url = new URL(path, 'http://localhost');
    if (url.pathname === '/api/admin/analytics') return Response.json(center);
    if (url.pathname === '/api/admin/usage/networks') return networkDemo(url);
    if (url.pathname === '/api/admin/usage/guests') return Response.json({
      guests, visitors: { total: 1, items: [{ code: url.searchParams.get('period') === 'yesterday' ? 'BB2F' : 'AA2F',
        mode: url.searchParams.get('mode'), createdAt: 10, lastActionAt: 12, phase: '已结束',
        scriptName: url.searchParams.get('mode') === 'room' ? '联机拼板' : '临时拼板',
        seatCount: 7, gameId: 'guest-game', roomId: null, status: 'finished' }] },
      days: [{ day: '2026-12-21', room: metrics, 'live-storytelling': metrics,
        guestRooms: 3, guestJoins: 4, guestGames: 3, guestDeals: 3 }],
    });
    if (url.pathname === '/api/admin/rooms' && url.searchParams.get('kind') === 'guest') {
      return Response.json(url.searchParams.get('query') === '不存在' ? { rooms: [], total: 0 } : { rooms: [room], total: 1 });
    }
    throw new Error(path);
  });
  render(<AdminPage profile={admin} onHome={vi.fn()} />);
  fireEvent.click(screen.getByRole('button', { name: '用户分析' }));
  await screen.findByText('临时拼板');
  expect(screen.getByText(/#AA2F/)).toBeTruthy();
  expect(screen.getByRole('button', { name: '查看对局' })).toBeTruthy();
  expect(screen.getByRole('row', { name: /游客编号数/ })).toBeTruthy();
  expect(screen.getByText(/近 5 分钟/)).toBeTruthy();
  expect(document.body.textContent).not.toMatch(/活跃|会话|访问次数|进入或恢复次数|进入线下说书/);
  fireEvent.change(screen.getByLabelText('统计时段'), { target: { value: 'yesterday' } });
  await screen.findByText(/#BB2F/);
  expect(screen.queryByText(/近 5 分钟/)).toBeNull();
  expect(screen.queryByText(/账号线下说书|搜索存档|账号周末局/)).toBeNull();
  fireEvent.click(await screen.findByRole('button', { name: /联机.*游客编号数/ }));
  await screen.findByText('联机拼板');
  fireEvent.click(screen.getByRole('button', { name: /线下说书.*有操作的编号/ }));
  await screen.findByText('临时拼板');
  expect(screen.getByText('仅有操作的编号')).toBeTruthy();
  fireEvent.click(screen.getByRole('button', { name: '当前游客房间' }));
  await screen.findByText('周末房间');
  expect(screen.getByText(/#123456/)).toBeTruthy();
  expect(screen.getByText(/游客 2/)).toBeTruthy();
  expect(screen.queryByRole('button', { name: '查看对局' })).toBeNull();
  fireEvent.change(screen.getByRole('searchbox'), { target: { value: '不存在' } });
  fireEvent.click(screen.getByRole('button', { name: '搜索房间' }));
  await screen.findByText('没有符合条件的房间');
});

const game = { gameId: 'first', source: 'live-storytelling', roomId: null, roster: 'human', storytellerType: 'human',
  title: '第一局剧本', seatCount: 7, scriptName: '暗流涌动', startedAt: 100, endedAt: 1000, status: 'interrupted', interruptionReason: 'guest-exit',
  winner: null, revealed: false, incomplete: false, guest: { codes: ['AA2F'], identity: 'guest' } };
const visit = { code: 'AA2F', mode: 'live-storytelling', createdAt: 10, lastActionAt: 1000, phase: '第 2 天 · 投票',
  scriptName: game.scriptName, seatCount: 7, gameId: game.gameId, roomId: null, status: game.status, interruptionReason: game.interruptionReason };
const usage = { guests, visitors: { total: 1, items: [visit] }, days: [{
  day: '2026-12-21', room: metrics, 'live-storytelling': metrics,
  guestRooms: 3, guestJoins: 4, guestGames: 3, guestDeals: 3,
}] };
function renderHistory(tab: string, read: (url: URL) => object | undefined) {
  history.replaceState({}, '', '#admin/' + tab);
  vi.stubGlobal('fetch', async (path: string) => {
    const url = new URL(path, location.href);
    if (url.pathname === '/api/admin/usage/networks') return networkDemo(url);
    if (url.pathname === '/api/admin/usage/guests') return Response.json(usage);
    if (url.pathname === '/api/admin/analytics') return Response.json(center);
    const result = read(url);
    if (!result) throw Error(path);
    return Response.json(result);
  });
  render(<AdminPage profile={admin} onHome={vi.fn()} />);
}
it('从游客开局统计按发牌日、模式和状态查看对局，不展示历史汇总差额', async () => {
  renderHistory('usage', ({ pathname, searchParams: query }) => {
    if (pathname === '/api/admin/games' && query.get('identity') === 'with-guests'
      && query.get('source') === 'live-storytelling' && query.get('period') === 'yesterday'
      && query.get('status') === 'interrupted') {
      return { items: [game], nextCursor: null };
    }
  });
  fireEvent.click(screen.getByRole('button', { name: '用户分析' }));
  await screen.findByText(/#AA2F/);
  fireEvent.change(screen.getByLabelText('统计时段'), { target: { value: 'yesterday' } });
  await screen.findByText(/#AA2F/);
  expect(screen.queryByText(/未计入|历史开局|缺少明细/)).toBeNull();
  expect(screen.getByRole('button', { name: /线下说书.*开局.*3/ })).toBeTruthy();
  fireEvent.click(screen.getByRole('button', { name: /线下说书.*已中断.*1/ }));
  await screen.findByText('第一局剧本');
  fireEvent.click(screen.getByRole('button', { name: '返回数据中心' }));
  await screen.findByText(/#AA2F/);
  expect(screen.getByDisplayValue('昨天')).toBeTruthy();
});
it('从中断原因分项查看相同模式和原因的对局', async () => {
  renderHistory('usage', ({ pathname, searchParams: query }) => {
    if (pathname === '/api/admin/games' && query.get('identity') === 'with-guests'
      && query.get('source') === 'live-storytelling' && query.get('status') === 'interrupted'
      && query.get('interruptionReason') === 'guest-exit') return { items: [game], nextCursor: null };
  });
  fireEvent.click(screen.getByRole('button', { name: '用户分析' }));
  fireEvent.click(await screen.findByRole('button', { name: '已中断 · 原因' }));
  fireEvent.click(screen.getByRole('button', { name: '线下说书 · 游客清除本局 1 局' }));
  const list = await screen.findByRole('table', { name: '对局列表' });
  expect(within(list).getByText('游客清除本局')).toBeTruthy();
});
it('游客明细只显示最近一局和最后手动操作时间，直接打开统一复盘', async () => {
  renderHistory('usage', ({ pathname }) => {
    if (pathname === '/api/admin/games/first') return { ...game, participants: [], incomplete: true };
  });
  fireEvent.click(screen.getByRole('button', { name: '用户分析' }));
  const list = await screen.findByRole('list', { name: '游客明细' });
  const visitors = within(list);
  expect(list.textContent).toContain('08:00');
  expect(list.textContent).not.toMatch(/最近连接|相关操作|关联对局|编号有效|进入或恢复/);
  expect(visitors.getByText(/第 2 天 · 投票/)).toBeTruthy();
  expect(visitors.getByText(/游客清除本局/)).toBeTruthy();
  expect(visitors.getByRole('button', { name: '查看游客 AA2F 的 IP' })).toBeTruthy();
  fireEvent.click(visitors.getByRole('button', { name: '查看对局' }));
  await screen.findByText('第一局剧本');
  expect(screen.getByText('游客清除本局')).toBeTruthy();
  fireEvent.click(screen.getByRole('button', { name: '返回数据中心' }));
  await screen.findByText(/#AA2F/);
});
it('从游客编号定位操作 IP，再查询同 IP 的其他编号和账号', async () => {
  renderHistory('usage', () => undefined);
  fireEvent.click(screen.getByRole('button', { name: '用户分析' }));
  await screen.findByText(/有 IP 记录的游客编号 2 个/);
  fireEvent.click(await screen.findByRole('button', { name: '查看游客 AA2F 的 IP' }));
  const dialog = within(await screen.findByRole('dialog'));
  expect(await dialog.findByText('1 个 IP · 1 个游客编号 · 0 个账号')).toBeTruthy();
  fireEvent.click(dialog.getByRole('button', { name: '203.0.*.* · ABCDEF' }));
  expect(await dialog.findByText('1 个 IP · 2 个游客编号 · 1 个账号')).toBeTruthy();
  expect(dialog.getByText('#BB2F')).toBeTruthy();
  expect(dialog.getByText('@alice')).toBeTruthy();
  fireEvent.click(dialog.getByRole('button', { name: '返回上级' }));
  expect(await dialog.findByDisplayValue('#AA2F')).toBeTruthy();
  fireEvent.change(dialog.getByLabelText('查询游客编号或账号'), { target: { value: '@Alice' } });
  fireEvent.click(dialog.getByRole('button', { name: '查询关联' }));
  expect(await dialog.findByText('1 个 IP · 0 个游客编号 · 1 个账号')).toBeTruthy();
});
it('按发牌日、身份与最远天数交叉定位未结算对局，返回保留筛选', async () => {
  renderHistory('usage', ({ pathname, searchParams: q }) => {
    if (pathname === '/api/admin/games' && q.get('identity') === 'mixed' && q.get('dealt') === 'true'
      && q.get('fromDate') === center.fromDate && q.get('toDate') === center.toDate
      && q.get('stage') === 'deep' && q.get('status') === 'interrupted') return { items: [game], nextCursor: null };
  });
  expect(await screen.findByRole('button', { name: /剩 3 人未结算/ })).toBeTruthy();
  fireEvent.change(screen.getByRole('combobox', { name: '参与身份' }), { target: { value: 'mixed' } });
  fireEvent.click(screen.getByRole('button', { name: '对局分析' }));
  fireEvent.click(await screen.findByRole('button', { name: /第 2 天及以后.*已中断/ }));
  await screen.findByText('第一局剧本');
  fireEvent.click(screen.getByRole('button', { name: '返回数据中心' }));
  expect(await screen.findByRole('table', { name: '最远阶段' })).toBeTruthy();
  expect(screen.getByDisplayValue('账号与游客同桌')).toBeTruthy();
});
it('房间管理按房号打开统一对局列表，包含账号局和游客局', async () => {
  const room = { id: '123456', title: '周末房间', status: 'playing', hostId: 'host', hostDisplayName: '房主',
    storyteller: { kind: 'human', accountId: 'host' }, storytellerDisplayName: '房主', seatCount: 7, memberLimit: 20,
    spectatorVisibility: 'public', memberCount: 8, occupiedSeats: 7, guestCount: 2, aiCount: 0,
    hasActiveGame: true, script: null, version: 1, createdAt: 1, updatedAt: 1 };
  renderHistory('rooms', ({ pathname, searchParams: query }) => {
    if (pathname === '/api/admin/rooms') return { total: 1, rooms: [room] };
    if (pathname === '/api/admin/games' && query.get('source') === 'room' && query.get('roomId') === room.id && !query.has('identity')) {
      const old = { ...game, title: '周五夜场', source: 'room', roomId: room.id };
      return { items: [old, { ...old, gameId: 'second', title: '周六午场', guest: undefined }], nextCursor: null };
    }
  });
  fireEvent.click(await screen.findByRole('button', { name: '同房号对局' }));
  await screen.findByText('周五夜场');
  expect(screen.getByText('周六午场')).toBeTruthy();
  fireEvent.click(screen.getByRole('button', { name: '返回房间管理' }));
  await screen.findByText('周末房间');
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
