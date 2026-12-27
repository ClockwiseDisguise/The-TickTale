// @vitest-environment jsdom
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { ToastViewport } from '../../src/shared/ui/ToastViewport';
import { clearToasts } from '../../src/shared/ui/useToast';
import { mockDialogMethods } from '../fixtures/dialog';
import { act, cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { FriendsPage } from '../../src/features/friends/FriendsPage';
import { clearRemarks } from '../../src/features/friends/remarkStore';
import { App } from '../../src/app/App';
import { BannerPanel } from '../../src/features/admin/BannerPanel';
import { AppHeader } from '../../src/app/shell/AppHeader';
import { networkSnapshot, profile } from '../fixtures/snapshots';
import { deferredResponse } from '../fixtures/deferredResponse';

const me = { id: profile.id, username: profile.username, displayName: profile.displayName, avatar: null, createdAt: 1 };
const other = { id: 'p1', username: 'nightowl', displayName: '夜行客', avatar: null, createdAt: 1 };
const request = { id: 'req1', from: other, to: me, message: '下次一起玩', createdAt: 1 };
const invitation = { id: 'invite1', from: other, room: { id: '731204', title: '鸦影镇', memberCount: 2, memberLimit: 20, occupiedSeats: 1, seatCount: 7, createdAt: 1 }, createdAt: 1, expiresAt: Date.now() + 600000 };
const response = (value: unknown, status = 200) => new Response(JSON.stringify(value), { status });
let friends: unknown[];
let incoming: unknown[];
let outgoing: unknown[];
let invitations: unknown[];
let routes: (path: string, init?: RequestInit) => Response | Promise<Response> | undefined;
let calls: { path: string; method: string; body: unknown }[];
beforeEach(() => {
  friends = []; incoming = []; outgoing = []; invitations = []; calls = []; routes = () => undefined;
  clearRemarks();
  mockDialogMethods();
  vi.stubGlobal('fetch', vi.fn(async (path: string, init?: RequestInit) => {
    calls.push({ path, method: init?.method ?? 'GET', body: init?.body ? JSON.parse(String(init.body)) : undefined });
    const custom = routes(path, init); if (custom) return custom;
    if (path === '/api/friends') return response({ friends, total: friends.length, limit: 100 });
    if (path === '/api/friends/requests') return response({ incoming, outgoing, incomingLimit: 50, outgoingLimit: 20 });
    if (path === '/api/friends/pending-count') return response({ requests: incoming.length, invitations: invitations.length });
    if (path === '/api/friends/invitations') return response({ incoming: invitations, outgoing: [], outgoingLimit: 10 });
    throw new Error(`Unexpected request: ${path}`);
  }));
});
afterEach(() => { cleanup(); clearToasts(); vi.unstubAllGlobals(); });
const open = (onEnterRoom = vi.fn()) => render(<><FriendsPage profile={profile} activeRoom={null} onHome={() => {}} onResume={() => {}} onEnterRoom={onEnterRoom} /><ToastViewport /></>);

it.each(['manual', 'focus'] as const)('keeps the friend list mounted without inserting a loading row during a %s refresh', async trigger => {
  friends = [{ profile: other, friendsSince: 2, remark: null, lastActiveAt: null }];
  const view = open();
  await screen.findByText('@nightowl');
  const list = view.container.querySelector('.friend-list');
  const panel = screen.getByRole('tabpanel');
  const childCount = panel.childElementCount;
  const pending = deferredResponse();
  routes = path => path === '/api/friends' ? pending.promise : undefined;
  if (trigger === 'manual') fireEvent.click(screen.getByRole('button', { name: '刷新' }));
  else fireEvent(window, new Event('focus'));
  expect(panel.getAttribute('aria-busy')).toBe('true');
  expect(view.container.querySelector('.friend-list')).toBe(list);
  expect(panel.childElementCount).toBe(childCount);
  expect(screen.queryByText('正在更新好友信息…')).toBeNull();
  expect((screen.getByRole('button', { name: '刷新' }) as HTMLButtonElement).disabled).toBe(true);
  await act(async () => { pending.resolve(response({ friends, total: friends.length, limit: 100 })); });
  await waitFor(() => expect(panel.getAttribute('aria-busy')).toBe('false'));
  expect(view.container.querySelector('.friend-list')).toBe(list);
});

it('shows initial friend loading feedback without a false empty list', async () => {
  const pending = deferredResponse();
  routes = path => path === '/api/friends' ? pending.promise : undefined;
  open();
  expect(screen.queryByRole('status')).toBeNull();
  expect(await screen.findByRole('status', { name: '正在更新好友信息…' })).toBeTruthy();
  expect(screen.queryByText('还没有好友')).toBeNull();
  await act(async () => { pending.resolve(response({ friends: [], total: 0, limit: 100 })); });
  await screen.findByText('还没有好友');
});

it('retains the same search results without a loading row when repeating the same query', async () => {
  routes = path => path.startsWith('/api/friends/search') ? response({ results: [{ profile: other, relation: 'none' }] }) : undefined;
  const view = open(); await screen.findByText('还没有好友');
  fireEvent.click(screen.getByRole('tab', { name: '添加好友' }));
  fireEvent.change(screen.getByLabelText('用户名或昵称'), { target: { value: ' night ' } });
  fireEvent.click(screen.getByRole('button', { name: '搜索玩家' }));
  const add = await screen.findByRole('button', { name: '添加夜行客为好友' });
  const list = view.container.querySelector('.friend-list');
  const panel = screen.getByRole('tabpanel');
  const childCount = panel.childElementCount;
  const pending = deferredResponse();
  routes = path => path.startsWith('/api/friends/search') ? pending.promise : undefined;
  const search = screen.getByRole('button', { name: '搜索玩家' });
  fireEvent.click(search);
  expect(view.container.querySelector('.friend-list')).toBe(list);
  expect(panel.childElementCount).toBe(childCount);
  expect(screen.queryByText('正在寻找玩家…')).toBeNull();
  expect((search as HTMLButtonElement).disabled).toBe(true);
  expect((add as HTMLButtonElement).disabled).toBe(true);
  fireEvent.click(add);
  expect(screen.queryByRole('dialog')).toBeNull();
  await act(async () => { pending.resolve(response({ results: [{ profile: other, relation: 'none' }] })); });
  await waitFor(() => expect((search as HTMLButtonElement).disabled).toBe(false));
  expect(view.container.querySelector('.friend-list')).toBe(list);
  expect((add as HTMLButtonElement).disabled).toBe(false);
});

it('clears repeated search results when the query changes and ignores the older response', async () => {
  routes = path => path.startsWith('/api/friends/search') ? response({ results: [{ profile: other, relation: 'none' }] }) : undefined;
  open(); await screen.findByText('还没有好友');
  fireEvent.click(screen.getByRole('tab', { name: '添加好友' }));
  fireEvent.change(screen.getByLabelText('用户名或昵称'), { target: { value: 'night' } });
  fireEvent.click(screen.getByRole('button', { name: '搜索玩家' }));
  await screen.findByText('@nightowl');
  const pending = deferredResponse();
  routes = path => path.startsWith('/api/friends/search') ? pending.promise : undefined;
  fireEvent.click(screen.getByRole('button', { name: '搜索玩家' }));
  fireEvent.change(screen.getByLabelText('用户名或昵称'), { target: { value: 'moon' } });
  expect(screen.queryByText('@nightowl')).toBeNull();
  await act(async () => { pending.resolve(response({ results: [{ profile: other, relation: 'none' }] })); });
  expect(screen.queryByText('@nightowl')).toBeNull();
  fireEvent.click(screen.getByRole('button', { name: '搜索玩家' }));
  expect(screen.getByText('正在寻找玩家…')).toBeTruthy();
});

it('does not restore a revoked relation from a pending repeated search', async () => {
  incoming = [request];
  routes = path => path.startsWith('/api/friends/search') ? response({ results: [{ profile: other, relation: 'incoming' }] }) : undefined;
  open(); await screen.findByText('还没有好友');
  fireEvent.click(screen.getByRole('tab', { name: '添加好友' }));
  fireEvent.change(screen.getByLabelText('用户名或昵称'), { target: { value: 'night' } });
  fireEvent.click(screen.getByRole('button', { name: '搜索玩家' }));
  await screen.findByRole('button', { name: '处理申请' });
  const pending = deferredResponse();
  routes = path => {
    if (path.startsWith('/api/friends/search')) return pending.promise;
    if (path.endsWith('/req1/decline')) { incoming = []; return response({ ok: true }); }
  };
  fireEvent.click(screen.getByRole('button', { name: '搜索玩家' }));
  fireEvent.click(screen.getByRole('tab', { name: /好友申请/ }));
  fireEvent.click(screen.getByRole('button', { name: '拒绝夜行客的申请' }));
  await screen.findByText('没有待处理的申请');
  await act(async () => { pending.resolve(response({ results: [{ profile: other, relation: 'incoming' }] })); });
  fireEvent.click(screen.getByRole('tab', { name: '添加好友' }));
  expect(screen.getByRole('button', { name: '添加夜行客为好友' })).toBeTruthy();
  expect(screen.queryByRole('button', { name: '处理申请' })).toBeNull();
});

it('searches the server, sends a trimmed request and prevents duplicate submission', async () => {
  routes = (path, init) => {
    if (path === '/api/friends/search?q=night') return response({ results: [{ profile: other, relation: outgoing.length ? 'outgoing' : 'none' }] });
    if (path === '/api/friends/requests' && init?.method === 'POST') { outgoing = [{ ...request, from: me, to: other }]; return response({ request: outgoing[0] }); }
  };
  open(); await screen.findByText('还没有好友');
  fireEvent.click(screen.getByRole('tab', { name: '添加好友' }));
  fireEvent.change(screen.getByLabelText('用户名或昵称'), { target: { value: ' night ' } });
  fireEvent.click(screen.getByRole('button', { name: '搜索玩家' }));
  await screen.findByText('@nightowl');
  fireEvent.click(screen.getByRole('button', { name: '添加夜行客为好友' }));
  fireEvent.change(screen.getByLabelText(/申请附言（选填）/), { target: { value: ' 一起玩吧 ' } });
  fireEvent.click(screen.getByRole('button', { name: '发送申请' }));
  await screen.findByText('已申请');
  const success = '好友申请已发送，等待对方回应';
  expect(await screen.findByText(success)).toBeTruthy();
  expect(within(screen.getByRole('main')).queryByText(success)).toBeNull();
  expect(calls.filter(call => call.method === 'POST')).toEqual([{ path: '/api/friends/requests', method: 'POST', body: { accountId: 'p1', message: '一起玩吧' } }]);
});

it('accepts a request and refreshes the friend list from the server', async () => {
  incoming = [request];
  routes = path => { if (path.endsWith('/req1/accept')) { incoming = []; friends = [{ profile: other, friendsSince: 2, remark: null, lastActiveAt: null }]; return response({ friend: friends[0] }); } };
  open(); await screen.findByText('还没有好友');
  fireEvent.click(screen.getByRole('tab', { name: /好友申请/ }));
  await screen.findByText('下次一起玩');
  fireEvent.click(screen.getByRole('button', { name: '接受夜行客的申请' }));
  await screen.findByText('没有待处理的申请');
  fireEvent.click(screen.getByRole('tab', { name: /我的好友/ }));
  await screen.findByText('@nightowl');
  expect(calls.some(call => call.path === '/api/friends/requests/req1/accept' && call.method === 'POST')).toBe(true);
});

it('requires confirmation before deletion and retains the friend on server failure', async () => {
  friends = [{ profile: other, friendsSince: 2, remark: null, lastActiveAt: null }];
  routes = path => path === '/api/friends/p1' ? response({ error: { message: '网络繁忙，请重试' } }, 503) : undefined;
  open(); await screen.findByText('@nightowl');
  fireEvent.click(screen.getByRole('button', { name: '删除好友夜行客' }));
  expect(calls.some(call => call.method === 'DELETE')).toBe(false);
  const dialog = screen.getByRole('dialog');
  fireEvent.click(within(dialog).getByRole('button', { name: '确认删除' }));
  await screen.findByText('网络繁忙，请重试');
  expect(screen.getByText('网络繁忙，请重试').closest('.toast')).toBeTruthy();
  expect(screen.getAllByText('网络繁忙，请重试')).toHaveLength(1);
  expect(screen.getByText('@nightowl')).toBeTruthy();
});

it('accepts an invitation through the authorized room response without asking for a room key', async () => {
  invitations = [invitation];
  const enter = vi.fn();
  routes = path => path.endsWith('/invite1/accept') ? response({ room: networkSnapshot().room }) : undefined;
  open(enter); await screen.findByText('还没有好友');
  fireEvent.click(screen.getByRole('tab', { name: /对局邀请/ }));
  fireEvent.click(await screen.findByRole('button', { name: '接受并加入' }));
  await waitFor(() => expect(enter).toHaveBeenCalledWith(expect.objectContaining({ id: '731204', profile, viewer: 'storyteller' })));
  expect(screen.queryByLabelText('房间密钥')).toBeNull();
});

it('shows a retryable load error instead of an empty friend list', async () => {
  routes = path => path === '/api/friends' ? response({ error: { message: '读取失败' } }, 503) : undefined;
  open(); await screen.findByRole('alert');
  expect(screen.queryByText('还没有好友')).toBeNull();
  routes = () => undefined;
  fireEvent.click(screen.getByRole('button', { name: '重新加载' }));
  await screen.findByText('还没有好友');
});

it('withdraws an outgoing request with DELETE and removes it after the server confirms', async () => {
  outgoing = [{ ...request, from: me, to: other }];
  routes = (path, init) => { if (path === '/api/friends/requests/req1' && init?.method === 'DELETE') { outgoing = []; return response({ ok: true }); } };
  open(); await screen.findByText('还没有好友');
  fireEvent.click(screen.getByRole('tab', { name: /好友申请/ }));
  fireEvent.click(screen.getByRole('button', { name: '撤回申请' }));
  await screen.findByText('暂无发出的申请。');
});

it('prevents duplicate writes while the server is still accepting a request', async () => {
  incoming = [request];
  let finish!: (result: Response) => void;
  routes = path => path.endsWith('/req1/accept') ? new Promise<Response>(resolve => { finish = resolve; }) : undefined;
  open(); await screen.findByText('还没有好友');
  fireEvent.click(screen.getByRole('tab', { name: /好友申请/ }));
  const accept = screen.getByRole('button', { name: '接受夜行客的申请' });
  fireEvent.click(accept); fireEvent.click(accept);
  expect((accept as HTMLButtonElement).disabled).toBe(true);
  expect(calls.filter(call => call.path.endsWith('/req1/accept'))).toHaveLength(1);
  incoming = []; finish(response({ friend: { profile: other, friendsSince: 2, remark: null, lastActiveAt: null } }));
  await screen.findByText('没有待处理的申请');
});

it('ignores an earlier search response after the query changes', async () => {
  let finish!: (result: Response) => void;
  routes = path => path.startsWith('/api/friends/search') ? new Promise<Response>(resolve => { finish = resolve; }) : undefined;
  open(); await screen.findByText('还没有好友');
  fireEvent.click(screen.getByRole('tab', { name: '添加好友' }));
  fireEvent.change(screen.getByLabelText('用户名或昵称'), { target: { value: 'night' } });
  fireEvent.click(screen.getByRole('button', { name: '搜索玩家' }));
  fireEvent.change(screen.getByLabelText('用户名或昵称'), { target: { value: 'moon' } });
  finish(response({ results: [{ profile: other, relation: 'none' }] }));
  await waitFor(() => expect(screen.queryByText('正在寻找玩家…')).toBeNull());
  expect(screen.queryByText('@nightowl')).toBeNull();
});

it('hides expired invitations and prevents accepting a different room while already in one', async () => {
  invitations = [{ ...invitation, expiresAt: Date.now() - 1000 }];
  const view = open(); await screen.findByText('还没有好友');
  fireEvent.click(screen.getByRole('tab', { name: /对局邀请/ }));
  expect(screen.queryByRole('button', { name: '接受并加入' })).toBeNull();
  view.unmount(); invitations = [invitation];
  render(<><FriendsPage profile={profile} activeRoom={{ id: '123456', title: '另一座钟楼', viewer: 'player', mode: 'joined', profile }} onHome={() => {}} onResume={() => {}} onEnterRoom={() => {}} /><ToastViewport /></>);
  await screen.findByText('还没有好友');
  fireEvent.click(screen.getByRole('tab', { name: /对局邀请/ }));
  expect((screen.getByRole('button', { name: '接受并加入' }) as HTMLButtonElement).disabled).toBe(true);
});

it('restores the friends route after validating the login session', async () => {
  vi.spyOn(window, 'scrollTo').mockImplementation(() => {});
  vi.stubGlobal('BroadcastChannel', undefined);
  history.replaceState({}, '', '#friends');
  routes = path => path === '/api/auth/me' ? response({ ...profile, avatar: null }) : path === '/api/rooms/mine' ? response({ activeRoom: null }) : undefined;
  try {
    render(<App />);
    await screen.findByRole('heading', { name: '钟楼好友' }, { timeout: 5000 });
    await screen.findByText('还没有好友');
    fireEvent.click(screen.getByRole('button', { name: '返回上一页' }));
    await screen.findByRole('button', { name: /打开线下说书/ });
    fireEvent.click(screen.getByRole('button', { name: '钟楼旅人，个人菜单' }));
    fireEvent.click(await screen.findByRole('button', { name: '好友' }));
    await screen.findByRole('heading', { name: '钟楼好友' });
    expect(location.hash).toBe('#friends');
  } finally { cleanup(); sessionStorage.clear(); history.replaceState({}, '', '/'); vi.restoreAllMocks(); }
});

it('counts room invitations alongside friend requests on the menu and marks the header', async () => {
  incoming = [request];
  invitations = [invitation];
  const view = render(<AppHeader profile={profile} onHome={() => {}} onProfile={() => {}} onLogout={() => {}} onFriends={() => {}} />);
  const trigger = await screen.findByRole('button', { name: '钟楼旅人，个人菜单，1 条好友申请，1 条对局邀请' });
  expect(view.container.querySelector('.account-menu__dot')).not.toBeNull();
  fireEvent.click(trigger);
  const entry = await screen.findByRole('button', { name: '好友，1 条好友申请，1 条对局邀请' });
  expect(within(entry).getByText('2')).toBeTruthy();
});

it('coalesces focus checkpoints but lets local changes refresh the badge', async () => {
  const pendingCalls = () => calls.filter(call => call.path === '/api/friends/pending-count').length;
  render(<AppHeader profile={profile} onHome={() => {}} onProfile={() => {}} onLogout={() => {}} onFriends={() => {}} />);
  await waitFor(() => expect(pendingCalls()).toBe(1));
  const now = vi.spyOn(Date, 'now').mockReturnValue(1_000_000);
  try {
    window.dispatchEvent(new Event('focus'));
    await act(async () => {});
    expect(pendingCalls()).toBe(1);
    window.dispatchEvent(new Event('ticktale:friends-changed'));
    await act(async () => {});
    expect(pendingCalls()).toBe(2);
    now.mockReturnValue(1_000_000 + 30_000);
    window.dispatchEvent(new Event('focus'));
    await act(async () => {});
    expect(pendingCalls()).toBe(3);
  } finally { now.mockRestore(); }
});

it('sends a room invitation to the selected friend without exposing the room key', async () => {
  friends = [{ profile: other, friendsSince: 2, remark: null, lastActiveAt: null }];
  routes = (path, init) => path === '/api/friends/invitations' && init?.method === 'POST' ? response({ invitation }) : undefined;
  render(<><FriendsPage profile={profile} activeRoom={{ id: '731204', title: '鸦影镇', viewer: 'storyteller', mode: 'created', profile }} onHome={() => {}} onResume={() => {}} onEnterRoom={() => {}} /><ToastViewport /></>);
  await screen.findByText('@nightowl');
  fireEvent.click(screen.getByRole('button', { name: '邀请入房' }));
  await screen.findByText('已邀请夜行客加入房间');
  expect(calls.filter(call => call.method === 'POST')).toEqual([{ path: '/api/friends/invitations', method: 'POST', body: { accountId: 'p1' } }]);
});

it('rejects an incoming friend request without adding a friend', async () => {
  incoming = [request];
  routes = path => { if (path.endsWith('/req1/decline')) { incoming = []; return response({ ok: true }); } };
  open(); await screen.findByText('还没有好友');
  fireEvent.click(screen.getByRole('tab', { name: /好友申请/ }));
  fireEvent.click(screen.getByRole('button', { name: '拒绝夜行客的申请' }));
  await screen.findByText('没有待处理的申请');
  fireEvent.click(screen.getByRole('tab', { name: /我的好友/ }));
  expect(screen.getByText('还没有好友')).toBeTruthy();
});

it('clears a resolved incoming relation from retained search results', async () => {
  incoming = [request];
  routes = path => {
    if (path.startsWith('/api/friends/search')) return response({ results: [{ profile: other, relation: 'incoming' }] });
    if (path.endsWith('/req1/decline')) { incoming = []; return response({ ok: true }); }
  };
  open(); await screen.findByText('还没有好友');
  fireEvent.click(screen.getByRole('tab', { name: '添加好友' }));
  fireEvent.change(screen.getByLabelText('用户名或昵称'), { target: { value: 'night' } });
  fireEvent.click(screen.getByRole('button', { name: '搜索玩家' }));
  fireEvent.click(await screen.findByRole('button', { name: '处理申请' }));
  fireEvent.click(screen.getByRole('button', { name: '拒绝夜行客的申请' }));
  await screen.findByText('没有待处理的申请');
  fireEvent.click(screen.getByRole('tab', { name: '添加好友' }));
  expect(screen.getByRole('button', { name: '添加夜行客为好友' })).toBeTruthy();
  expect(screen.queryByRole('button', { name: '处理申请' })).toBeNull();
});

it('renders the equipped avatar frame from the catalog in the friend list', async () => {
  const frameUrl = '/api/avatar-frames/gold/0123456789abcdef.png';
  const framed = { ...other, id: 'p2', username: 'framed', displayName: '戴框者', avatarFrameId: 'gold' };
  friends = [{ profile: framed, friendsSince: 2, remark: null, lastActiveAt: null }];
  routes = path => path === '/api/avatar-frames' ? response({ frames: [{ id: 'gold', name: '鎏金边框', url: frameUrl, disabled: false }] }) : undefined;
  open();
  const name = await screen.findByText('@framed');
  const row = name.closest('.friend-person');
  await waitFor(() => expect(row?.querySelector('.framed-avatar__frame')?.getAttribute('src')).toBe(frameUrl));
});

it('saves a trimmed private remark and replaces the friend display name', async () => {
  friends = [{ profile: other, friendsSince: 2, remark: null, lastActiveAt: null }];
  routes = (path, init) => {
    if (path === '/api/friends/p1/remark' && init?.method === 'PATCH') {
      expect(JSON.parse(String(init.body))).toEqual({ remark: '老B' });
      friends = [{ profile: other, friendsSince: 2, remark: '老B', lastActiveAt: null }];
      return response({ accountId: 'p1', remark: '老B' });
    }
  };
  open(); await screen.findByText('@nightowl');
  fireEvent.click(screen.getByRole('button', { name: '设置夜行客的备注' }));
  const dialog = screen.getByRole('dialog');
  expect(within(dialog).getByText('夜行客')).toBeTruthy();
  fireEvent.change(within(dialog).getByLabelText(/备注名称/), { target: { value: '  老B  ' } });
  fireEvent.click(within(dialog).getByRole('button', { name: '保存备注' }));
  await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull());
  expect(await screen.findByText('老B')).toBeTruthy();
  expect(screen.queryByText('夜行客')).toBeNull();
  expect(screen.getByText('@nightowl')).toBeTruthy();
});

it('filters friends by either the remark or the real name and restores the real name after clearing it', async () => {
  friends = [{ profile: other, friendsSince: 2, remark: '老B', lastActiveAt: null }];
  routes = (path, init) => {
    if (path === '/api/friends/p1/remark' && init?.method === 'PATCH') {
      const { remark } = JSON.parse(String(init.body));
      expect(remark).toBeNull();
      friends = [{ profile: other, friendsSince: 2, remark, lastActiveAt: null }];
      return response({ accountId: 'p1', remark });
    }
  };
  open(); expect(await screen.findByText('老B')).toBeTruthy();
  fireEvent.change(screen.getByLabelText('筛选好友'), { target: { value: '老B' } });
  expect(screen.getByText('@nightowl')).toBeTruthy();
  fireEvent.change(screen.getByLabelText('筛选好友'), { target: { value: '夜行客' } });
  expect(screen.getByText('@nightowl')).toBeTruthy();
  fireEvent.change(screen.getByLabelText('筛选好友'), { target: { value: '不存在' } });
  expect(screen.queryByText('@nightowl')).toBeNull();
  expect(screen.getByText('没有匹配的好友')).toBeTruthy();
  fireEvent.change(screen.getByLabelText('筛选好友'), { target: { value: '' } });
  fireEvent.click(screen.getByRole('button', { name: '设置老B的备注' }));
  const dialog = screen.getByRole('dialog');
  fireEvent.change(within(dialog).getByLabelText(/备注名称/), { target: { value: '' } });
  fireEvent.click(within(dialog).getByRole('button', { name: '保存备注' }));
  await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull());
  expect(await screen.findByText('夜行客')).toBeTruthy();
  expect(screen.queryByText('老B')).toBeNull();
});

it('blocks an overlong remark locally and keeps the dialog open when the save fails', async () => {
  friends = [{ profile: other, friendsSince: 2, remark: null, lastActiveAt: null }];
  routes = (path, init) => path === '/api/friends/p1/remark' && init?.method === 'PATCH'
    ? response({ error: { code: 'invalid-friend-remark', message: '备注不合法' } }, 400) : undefined;
  open(); await screen.findByText('@nightowl');
  fireEvent.click(screen.getByRole('button', { name: '设置夜行客的备注' }));
  const dialog = screen.getByRole('dialog');
  fireEvent.change(within(dialog).getByLabelText(/备注名称/), { target: { value: '一'.repeat(25) } });
  expect((within(dialog).getByRole('button', { name: '保存备注' }) as HTMLButtonElement).disabled).toBe(true);
  expect(within(dialog).getByRole('alert')).toBeTruthy();
  expect(calls.some(call => call.path === '/api/friends/p1/remark')).toBe(false);
  fireEvent.change(within(dialog).getByLabelText(/备注名称/), { target: { value: '夜猫子' } });
  fireEvent.click(within(dialog).getByRole('button', { name: '保存备注' }));
  await screen.findByText('备注不合法');
  expect(screen.getByText('备注不合法').closest('.toast')).toBeTruthy();
  expect(screen.getAllByText('备注不合法')).toHaveLength(1);
  expect(screen.getByRole('dialog')).toBeTruthy();
  expect(within(document.querySelector('.friend-list') as HTMLElement).getByText('夜行客')).toBeTruthy();
  expect(screen.queryByText('夜猫子')).toBeNull();
});

it('shows recent activity through the ten-minute boundary and treats older or missing activity as offline', async ({ onTestFinished }) => {
  const now = Date.now();
  const clock = vi.spyOn(Date, 'now').mockReturnValue(now);
  onTestFinished(() => clock.mockRestore());
  const cutoff = now - 10 * 60_000;
  const recent = { ...other, id: 'p2', username: 'owl', displayName: '近客' };
  const stale = { ...other, id: 'p3', username: 'ghost', displayName: '远客' };
  friends = [
    { profile: other, friendsSince: 3, remark: null, lastActiveAt: cutoff + 1 },
    { profile: recent, friendsSince: 2, remark: null, lastActiveAt: cutoff },
    { profile: stale, friendsSince: 1, remark: null, lastActiveAt: cutoff - 1 },
    { profile: { ...other, id: 'p4', username: 'never', displayName: '新客' }, friendsSince: 0, remark: null, lastActiveAt: null },
  ];
  const view = open();
  await screen.findByText('@nightowl');
  const statuses = [...view.container.querySelectorAll('.friend-status')];
  expect(statuses.map(node => node.textContent)).toEqual(['10 分钟内活跃', '10 分钟内活跃', '离线', '离线']);
});

it('scrolls maintenance text only while it exceeds the available header width', async () => {
  let resize = () => {};
  const disconnect = vi.fn();
  vi.stubGlobal('ResizeObserver', class {
    constructor(callback: () => void) { resize = callback; }
    observe() {}
    disconnect = disconnect;
  });
  routes = path => path === '/api/friends/pending-count'
    ? response({ requests: 0, invitations: 0, banner: { content: '停服维护，请提前结束对局', updatedAt: 456 } })
    : undefined;
  render(<AppHeader profile={profile} onHome={() => {}} onProfile={() => {}} onLogout={() => {}} onFriends={() => {}} />);
  const frame = await screen.findByRole('status');
  const text = screen.getByText('停服维护，请提前结束对局');
  Object.defineProperty(text, 'offsetWidth', { value: 240 });
  Object.defineProperty(frame, 'clientWidth', { value: 140, configurable: true });
  resize();
  expect(frame.classList.contains('is-scrolling')).toBe(true);
  expect(text.style.getPropertyValue('--banner-shift')).toBe('-100px');
  Object.defineProperty(frame, 'clientWidth', { value: 240 });
  resize();
  expect(frame.classList.contains('is-scrolling')).toBe(false);
  cleanup();
  expect(disconnect).toHaveBeenCalled();
});

it('shares the pending check, remembers dismissed versions and shows edits immediately', async () => {
  let banner = { content: '今晚维护', updatedAt: 123 };
  routes = (path, init) => {
    if (path === '/api/friends/pending-count') return response({ requests: 1, invitations: 0, banner });
    if (path === '/api/admin/banner') {
      if (init?.method === 'PATCH') banner = { content: JSON.parse(String(init.body)).content, updatedAt: 124 };
      return response(banner);
    }
  };
  const header = <AppHeader profile={profile} onHome={() => {}} onProfile={() => {}} onLogout={() => {}} onFriends={() => {}} />;
  const view = render(header);
  fireEvent.click(await screen.findByRole('button', { name: '关闭站内提醒' }));
  expect(screen.queryByText('今晚维护')).toBeNull();
  view.unmount();
  render(<>{header}<BannerPanel /></>);
  await screen.findByRole('button', { name: /1 条好友申请/ });
  expect(screen.queryByRole('status')).toBeNull();
  const input = await screen.findByDisplayValue('今晚维护');
  fireEvent.change(input, { target: { value: '维护结束' } });
  fireEvent.click(screen.getByRole('button', { name: '发布提醒' }));
  expect((await screen.findByRole('status')).textContent).toBe('维护结束');
  localStorage.removeItem('ticktale:banner-closed:' + profile.id);
});
