// @vitest-environment jsdom
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import type { RoomEntry } from '../src/shared/types';
import { ACTIVE_ROOM_KEY } from '../src/shared/types';
import { SESSION_KEY } from '../src/features/account/demoTransport';
import { App } from '../src/app/App';

vi.mock('../src/features/game/GameRoom', () => ({ GameRoom: ({ room, onLeave }: { room: RoomEntry; onLeave: () => void }) => <main><h1>原对局页面 · {room.viewer}</h1><button onClick={onLeave}>返回大厅</button></main> }));
const profile = { id: 'demo-player2', username: 'player2', email: 'player2@demo.invalid', displayName: '玩家2', avatar: null, createdAt: 1 };
const room = {
  id: '123456', title: '原界面联机', status: 'lobby', hostId: 'demo-traveler', storytellerId: 'demo-traveler',
  seatCount: 5, memberLimit: 12, spectatorVisibility: 'public', version: 1, createdAt: 1, updatedAt: 1,
  members: [{ accountId: 'demo-traveler', displayName: '旅人', seat: null, joinedAt: 1 }, { accountId: profile.id, displayName: profile.displayName, seat: 2, joinedAt: 1 }],
};
beforeEach(() => {
  sessionStorage.clear(); history.replaceState({}, '', '#demo');
  vi.spyOn(window, 'scrollTo').mockImplementation(() => {});
  vi.stubGlobal('BroadcastChannel', undefined);
});
afterEach(() => { cleanup(); vi.restoreAllMocks(); vi.unstubAllGlobals(); sessionStorage.clear(); history.replaceState({}, '', '/'); });

it('uses the illustrated login and original lobby/room flow for a real demo account without captcha or room key', async () => {
  const fetcher = vi.fn(async (path: string, init?: RequestInit) => {
    if (path === '/api/auth/login') {
      expect(JSON.parse(String(init?.body))).toMatchObject({
        username: 'player2', password: 'Ticktale2026', browserId: expect.stringMatching(/^[A-Za-z0-9_-]{16,128}$/),
      });
      expect(init?.credentials).toBe('include');
      return new Response(JSON.stringify({ profile, expiresAt: Date.now() + 60000 }));
    }
    if (path === '/api/auth/me') return new Response(JSON.stringify(profile));
    if (path === '/api/rooms/123456/join') {
      expect(JSON.parse(String(init?.body))).toEqual({});
      return new Response(JSON.stringify(room));
    }
    if (path === '/api/rooms/123456') return new Response(JSON.stringify(room));
    throw new Error(`Unexpected endpoint ${path}`);
  });
  vi.stubGlobal('fetch', fetcher);
  render(<App />);
  expect(await screen.findByRole('heading', { name: '欢迎回到钟楼' })).toBeTruthy();
  expect(document.querySelector('.auth-illustration')).toBeTruthy();
  expect(screen.queryByLabelText('图形验证码')).toBeNull();
  fireEvent.click(screen.getByRole('button', { name: '玩家 2' }));
  await screen.findByText('欢迎回来，玩家2');
  fireEvent.click(screen.getByRole('button', { name: '开始游戏，创建或加入一局血染钟楼对局' }));
  fireEvent.click(await screen.findByRole('button', { name: '选择玩家，加入已有房间参与游戏' }));
  await screen.findByRole('heading', { name: '有人在钟楼等你。' });
  expect(screen.queryByLabelText('房间密钥')).toBeNull();
  fireEvent.change(screen.getByPlaceholderText('输入 6 位房间 ID'), { target: { value: '123456' } });
  fireEvent.click(screen.getByRole('button', { name: '加入房间' }));
  await screen.findByRole('heading', { name: '原对局页面 · player' });
  expect(location.hash).toBe('#room/123456');
  expect(JSON.parse(sessionStorage.getItem(ACTIVE_ROOM_KEY)!)).toMatchObject({ demo: false, viewer: 'player', profile: { source: 'remote' } });
  fireEvent.click(screen.getByRole('button', { name: '返回大厅' }));
  await screen.findByText('欢迎回来，玩家2');
  expect(sessionStorage.getItem(ACTIVE_ROOM_KEY)).not.toBeNull();
  expect(await screen.findByRole('button', { name: '返回房间' })).toBeTruthy();
});

it('returns to login with a visible notice when the next request finds the account session replaced', async () => {
  let replaced = false;
  const fetcher = vi.fn(async (path: string) => {
    if (path === '/api/auth/login') return new Response(JSON.stringify({ profile, expiresAt: Date.now() + 60000 }));
    if (path === '/api/auth/me') {
      if (replaced) {
        return new Response(JSON.stringify({ error: { code: 'session-replaced', message: '账号已在其他地方登录，请重新登录' } }), { status: 401 });
      }
      return new Response(JSON.stringify(profile));
    }
    throw new Error(`Unexpected endpoint ${path}`);
  });
  vi.stubGlobal('fetch', fetcher);
  render(<App />);
  fireEvent.click(await screen.findByRole('button', { name: '玩家 2' }));
  await screen.findByText('欢迎回来，玩家2');
  replaced = true;
  fireEvent.click(screen.getByRole('button', { name: '开始游戏，创建或加入一局血染钟楼对局' }));
  fireEvent.click(await screen.findByRole('button', { name: '选择玩家，加入已有房间参与游戏' }));
  fireEvent.change(await screen.findByPlaceholderText('输入 6 位房间 ID'), { target: { value: '123456' } });
  fireEvent.click(screen.getByRole('button', { name: '加入房间' }));
  await screen.findByRole('heading', { name: '欢迎回到钟楼' });
  expect(screen.getByRole('alert').textContent).toContain('账号已在其他地方登录');
  expect(sessionStorage.getItem(SESSION_KEY)).toBeNull();
});

it('collects a real email for account registration and forwards it without captcha', async () => {
  const fetcher = vi.fn(async (path: string, init?: RequestInit) => {
    if (path === '/api/auth/register') {
      expect(JSON.parse(String(init?.body))).toEqual({ username: 'alice', email: 'alice@qq.com', displayName: '爱丽丝', password: 'A long passphrase 2026' });
      return new Response(JSON.stringify(profile));
    }
    if (path === '/api/auth/login') return new Response(JSON.stringify({ profile, expiresAt: Date.now() + 60000 }));
    if (path === '/api/auth/me') return new Response(JSON.stringify(profile));
    throw new Error(`Unexpected endpoint ${path}`);
  });
  vi.stubGlobal('fetch', fetcher);
  render(<App />);
  fireEvent.click(await screen.findByRole('button', { name: '立即注册' }));
  fireEvent.change(screen.getByPlaceholderText('输入用户名'), { target: { value: 'alice' } });
  fireEvent.change(screen.getByPlaceholderText('希望大家如何称呼你'), { target: { value: '爱丽丝' } });
  fireEvent.change(screen.getByPlaceholderText('设置登录密码'), { target: { value: 'A long passphrase 2026' } });
  fireEvent.change(screen.getByPlaceholderText('再次输入密码'), { target: { value: 'A long passphrase 2026' } });
  expect((screen.getByRole('button', { name: '创建账号' }) as HTMLButtonElement).disabled).toBe(true);
  fireEvent.change(screen.getByPlaceholderText('输入常用邮箱'), { target: { value: ' alice@qq.com ' } });
  fireEvent.click(screen.getByRole('button', { name: '创建账号' }));
  await screen.findByText('欢迎回来，玩家2');
  expect(fetcher.mock.calls.slice(0, 2).map(call => call[0])).toEqual(['/api/auth/register', '/api/auth/login']);
});

it('validates the Cookie before restoring a remote room and never trusts a cached storyteller claim', async () => {
  const cachedProfile = { ...profile, email: '', avatar: undefined, source: 'remote' };
  sessionStorage.setItem(SESSION_KEY, JSON.stringify({ profile: cachedProfile, expiresAt: Date.now() + 60000 }));
  sessionStorage.setItem(ACTIVE_ROOM_KEY, JSON.stringify({ id: room.id, title: room.title, viewer: 'storyteller', profile: cachedProfile, demo: false, mode: 'joined' }));
  history.replaceState({}, '', '#room/123456');
  const fetcher = vi.fn(async (path: string) => {
    if (path === '/api/auth/me') return new Response(JSON.stringify(profile));
    if (path === '/api/rooms/123456') return new Response(JSON.stringify(room));
    throw new Error(`Unexpected endpoint ${path}`);
  });
  vi.stubGlobal('fetch', fetcher);
  render(<App />);
  expect(screen.queryByRole('heading', { name: /原对局页面/ })).toBeNull();
  await screen.findByRole('heading', { name: '原对局页面 · player' });
  expect(fetcher.mock.calls.map(call => call[0])).toEqual(['/api/auth/me', '/api/rooms/123456']);
});

it('shows the original recovery gate when the saved room is no longer available', async () => {
  const cachedProfile = { ...profile, email: '', avatar: undefined, source: 'remote' };
  sessionStorage.setItem(SESSION_KEY, JSON.stringify({ profile: cachedProfile, expiresAt: Date.now() + 60000 }));
  sessionStorage.setItem(ACTIVE_ROOM_KEY, JSON.stringify({ id: room.id, title: room.title, viewer: 'storyteller', profile: cachedProfile, demo: false, mode: 'joined' }));
  history.replaceState({}, '', '#room/123456');
  vi.stubGlobal('fetch', vi.fn(async (path: string) => {
    if (path === '/api/auth/me') return new Response(JSON.stringify(profile));
    return new Response(JSON.stringify({ error: { code: 'room-closed', message: '房间已关闭' } }), { status: 403 });
  }));
  render(<App />);
  await waitFor(() => expect(screen.getByRole('heading', { name: '这场故事已经结束' })).toBeTruthy());
  expect(screen.queryByRole('heading', { name: /原对局页面/ })).toBeNull();
});

it('returns to login when restoring a room finds the session no longer valid', async () => {
  const cachedProfile = { ...profile, email: '', avatar: undefined, source: 'remote' };
  sessionStorage.setItem(SESSION_KEY, JSON.stringify({ profile: cachedProfile, expiresAt: Date.now() + 60000 }));
  sessionStorage.setItem(ACTIVE_ROOM_KEY, JSON.stringify({ id: room.id, title: room.title, viewer: 'storyteller', profile: cachedProfile, demo: false, mode: 'joined' }));
  history.replaceState({}, '', '#room/123456');
  vi.stubGlobal('fetch', vi.fn(async () => new Response(JSON.stringify({ error: { code: 'unauthenticated', message: '请重新登录' } }), { status: 401 })));
  render(<App />);
  await screen.findByRole('heading', { name: '欢迎回到钟楼' });
  expect(screen.getByRole('alert').textContent).toContain('登录已失效');
  expect(sessionStorage.getItem(SESSION_KEY)).toBeNull();
});

it('shows the remote account profile, edits the nickname, and keeps history/statistics as placeholders', async () => {
  const fetcher = vi.fn(async (path: string, init?: RequestInit) => {
    if (path === '/api/auth/login') return new Response(JSON.stringify({ profile, expiresAt: Date.now() + 60000 }));
    if (path === '/api/auth/me') return new Response(JSON.stringify(profile));
    if (path === '/api/accounts/me') {
      expect(init?.method).toBe('PATCH');
      expect(JSON.parse(String(init?.body))).toEqual({ displayName: '新玩家2' });
      return new Response(JSON.stringify({ ...profile, displayName: '新玩家2' }));
    }
    throw new Error(`Unexpected endpoint ${path}`);
  });
  vi.stubGlobal('fetch', fetcher);
  render(<App />);
  fireEvent.click(await screen.findByRole('button', { name: '玩家 2' }));
  await screen.findByText('欢迎回来，玩家2');
  fireEvent.click(screen.getByRole('button', { name: '玩家2，个人菜单' }));
  fireEvent.click(screen.getByRole('button', { name: '个人主页' }));

  await screen.findByRole('heading', { name: '个人主页' });
  expect(await screen.findByText('p***@demo.invalid')).toBeTruthy();
  expect((await screen.findAllByText('player2')).length).toBeGreaterThan(0);
  expect((await screen.findAllByText('玩家2')).length).toBeGreaterThan(0);

  fireEvent.click(screen.getByRole('button', { name: '编辑昵称' }));
  fireEvent.change(screen.getByLabelText('新昵称'), { target: { value: '新玩家2' } });
  fireEvent.click(screen.getByRole('button', { name: '保存' }));
  await waitFor(() => expect(screen.getAllByText('新玩家2').length).toBeGreaterThan(0));

  fireEvent.click(screen.getByRole('tab', { name: '对局回顾' }));
  expect(await screen.findByText('联机对局回顾即将开放')).toBeTruthy();
  fireEvent.click(screen.getByRole('tab', { name: '胜率统计' }));
  expect(await screen.findByText('对局统计即将开放')).toBeTruthy();
  expect(screen.getByText('总对局数')).toBeTruthy();
});
