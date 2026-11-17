// @vitest-environment jsdom
import { afterEach, beforeAll, expect, it, vi } from 'vitest';
import { act, cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { App } from '../../src/app/App';
import { profile, room, networkSnapshot } from '../fixtures/snapshots';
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
afterEach(() => { cleanup(); vi.restoreAllMocks(); vi.unstubAllGlobals(); Reflect.deleteProperty(document, 'startViewTransition'); sessionStorage.clear(); history.replaceState({}, '', '/'); });

it('keeps the lobby visible until the actual room module is ready, then enters without a loading-screen flash', async () => {
  vi.stubGlobal('ResizeObserver', class { observe() {} disconnect() {} });
  vi.spyOn(window, 'scrollTo').mockImplementation(() => {});
  sessionStorage.setItem(SESSION_KEY, JSON.stringify({ profile: profile }));
  sessionStorage.setItem(ACTIVE_ROOM_KEY,JSON.stringify(room));
  vi.stubGlobal('fetch',vi.fn(async(path:string)=>new Response(JSON.stringify(path==='/api/auth/me'?{...profile,avatar:null}:networkSnapshot().room))));
  history.replaceState({}, '', '#lobby');
  render(<App />);
  const enter = await screen.findByRole('button', { name: '返回房间' }, { timeout: 5000 });
  fireEvent.click(enter);
  expect(screen.getByRole('button', { name: '返回房间' })).toBe(enter);
  expect(location.hash).toBe('#lobby');
  expect(screen.queryByText('正在前往钟楼…')).toBeNull();
  await act(async () => { roomModule.release(); await vi.dynamicImportSettled(); });
  await waitFor(() => expect(screen.getByRole('heading', { name: '正在同步房间状态' })).toBeTruthy());
  expect(screen.queryByRole('region', { name: '对局静态展示' })).toBeNull();
  expect(location.hash).toBe('#room/731204');
  expect(screen.queryByText('正在进入房间…')).toBeNull();
});

it.each(['browser', 'lobby'] as const)('does not pull the user into a room after %s navigation during a pending visual transition', async navigation => {
  vi.stubGlobal('ResizeObserver', class { observe() {} disconnect() {} });
  vi.spyOn(window, 'scrollTo').mockImplementation(() => {});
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
  expect(screen.queryByRole('heading', { name: '正在同步房间状态' })).toBeNull();
  expect(screen.queryByRole('heading', { name: '鸦影镇 · 今夜无眠' })).toBeNull();
});
