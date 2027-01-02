// @vitest-environment jsdom
import { afterEach, beforeAll, beforeEach, expect, it, vi } from 'vitest';
import { act, cleanup, fireEvent, render, screen } from '@testing-library/react';
import { App } from '../../src/app/App';
import { profile, room, networkSnapshot } from '../fixtures/snapshots';
import { FakeSocket } from '../fixtures/FakeSocket';
import { mockResizeObserver } from '../fixtures/browser';
import { ACTIVE_ROOM_KEY } from '../../src/shared/types';
import { SESSION_KEY } from '../../src/shared/session';

const roomModule = vi.hoisted(() => {
  let release!: () => void;
  const ready = new Promise<void>(resolve => { release = resolve; });
  return { ready, release };
});
vi.mock('../../src/features/game/GameRoom', async importOriginal => {
  await roomModule.ready;
  return importOriginal();
});
// 冷编译属于准备阶段；被测的房间加载延迟由上方门闩控制，仍渲染真实模块。
beforeAll(async () => {
  await Promise.all([
    import('../../src/app/shell/AccountLobby'),
    vi.importActual('../../src/features/game/GameRoom'),
  ]);
});
beforeEach(() => {
  mockResizeObserver();
  vi.spyOn(window, 'scrollTo').mockImplementation(() => {});
});
afterEach(() => { cleanup(); vi.restoreAllMocks(); vi.unstubAllGlobals(); Reflect.deleteProperty(document, 'startViewTransition'); sessionStorage.clear(); localStorage.removeItem('ticktale.locale'); history.replaceState({}, '', '/'); });

it('keeps the lobby visible until the actual room module is ready, then enters without a loading-screen flash', async () => {
  // 控制首次断开时机，避免真实连接在加载状态断言前失败。
  FakeSocket.instances = [];
  vi.stubGlobal('WebSocket', FakeSocket);
  sessionStorage.setItem(SESSION_KEY, JSON.stringify({ profile: profile }));
  sessionStorage.setItem(ACTIVE_ROOM_KEY,JSON.stringify(room));
  vi.stubGlobal('fetch',vi.fn(async(path:string)=>new Response(JSON.stringify(path==='/api/auth/me'?{...profile,avatar:null,loadingAnimation:'moon'}:networkSnapshot().room))));
  history.replaceState({}, '', '#lobby');
  render(<App />);
  const enter = await screen.findByRole('button', { name: '返回房间' }, { timeout: 5000 });
  expect(screen.queryByLabelText('语言 / Language')).toBeNull();
  fireEvent.click(enter);
  expect(screen.getByRole('button', { name: '返回房间' })).toBe(enter);
  expect(location.hash).toBe('#lobby');
  expect(screen.queryByText('正在前往钟楼…')).toBeNull();
  await act(async () => { roomModule.release(); await vi.dynamicImportSettled(); });
  const loading = await screen.findByRole('status', { name: '正在加载房间' });
  expect(loading.querySelector('svg')?.dataset.design).toBe('moon');
  expect(screen.queryByRole('region', { name: '对局静态展示' })).toBeNull();
  expect(location.hash).toBe('#room/731204');
  expect(screen.queryByText('正在进入房间…')).toBeNull();

  const sockets = FakeSocket.instances.filter(socket => socket.url.endsWith('/ws'));
  expect(sockets).toHaveLength(1);
  fireEvent.change(screen.getByRole('combobox', { name: '语言 / Language' }), { target: { value: 'en' } });
  expect(screen.getByRole('status', { name: 'Loading room' })).toBe(loading);
  act(() => sockets[0]!.close());
  expect(screen.getByRole('status', { name: 'Reconnecting' })).toBeTruthy();
  fireEvent.change(screen.getByRole('combobox', { name: '语言 / Language' }), { target: { value: 'zh-CN' } });
  expect(screen.getByRole('status', { name: '正在重新连接' })).toBeTruthy();
});

it.each(['browser', 'lobby'] as const)('does not pull the user into a room after %s navigation during a pending visual transition', async navigation => {
  let commit!: () => void;
  let signalReady!: () => void;
  const ready = new Promise<void>(resolve => { signalReady = resolve; });
  Object.defineProperty(document, 'startViewTransition', { configurable: true, value: (update: () => void) => {
    commit = update; signalReady(); return { finished: Promise.resolve() };
  } });
  sessionStorage.setItem(SESSION_KEY, JSON.stringify({ profile: profile }));
  sessionStorage.setItem(ACTIVE_ROOM_KEY,JSON.stringify(room));
  vi.stubGlobal('fetch',vi.fn(async(path:string)=>new Response(JSON.stringify(path==='/api/auth/me'?{...profile,avatar:null}:networkSnapshot().room))));
  history.replaceState({}, '', '#lobby');
  render(<App />);
  fireEvent.click(await screen.findByRole('button', { name: '返回房间' }));
  await act(async () => { await ready; });
  if (navigation === 'browser') act(() => { history.pushState({}, '', '#profile'); window.dispatchEvent(new PopStateEvent('popstate')); });
  else {
    fireEvent.click(screen.getByRole('button', { name: '钟楼旅人，个人菜单' }));
    fireEvent.click(screen.getByRole('button', { name: '个人主页' }));
    fireEvent.click(screen.getByRole('button', { name: 'The TickTale，返回大厅' }));
  }
  act(() => { commit(); });
  expect(location.hash).toBe(navigation === 'browser' ? '#profile' : '#lobby');
  expect(screen.queryByRole('status', { name: '正在加载房间' })).toBeNull();
  expect(screen.queryByRole('heading', { name: '鸦影镇 · 今夜无眠' })).toBeNull();
});
