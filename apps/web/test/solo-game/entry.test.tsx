// @vitest-environment jsdom
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import { AccountLobby } from '../../src/app/shell/AccountLobby';
import { profile, networkSnapshot } from '../fixtures/snapshots';

beforeEach(() => {
  Object.defineProperty(HTMLDialogElement.prototype, 'showModal', { configurable: true, value() { this.open = true; } });
  Object.defineProperty(HTMLDialogElement.prototype, 'close', { configurable: true, value() { this.open = false; } });
});
afterEach(() => { cleanup(); vi.unstubAllGlobals(); vi.unstubAllEnvs(); vi.restoreAllMocks(); sessionStorage.clear(); });
it('branches game entry before multiplayer identity and keeps simulations separate with an active multiplayer room', async () => {
  history.replaceState({}, '', '#lobby');
  vi.spyOn(window, 'scrollTo').mockImplementation(() => {});
  vi.stubGlobal('fetch', async (url: string) => {
    if (url === '/api/auth/me') return new Response(JSON.stringify({ ...profile, avatar: null }));
    if (url === '/api/rooms/mine') return new Response(JSON.stringify({ activeRoom: networkSnapshot().room }));
    if (url === '/api/friends/pending-count') return new Response(JSON.stringify({ requests: 0, invitations: 0 }));
    throw new Error(`Unexpected request ${url}`);
  });
  const entered: string[] = [];
  render(<AccountLobby onEnterRoom={() => entered.push('room')} onEnterSoloGame={() => entered.push('solo')} onEnterSinglePlayer={mode => entered.push(mode)} />);
  await screen.findByRole('button', { name: '返回房间' });
  fireEvent.click(screen.getByRole('button', { name: /开始游戏/ }));
  expect(location.hash).toBe('#game-modes');
  expect(screen.queryByRole('button', { name: '创建房间' })).toBeNull();
  fireEvent.click(screen.getByRole('button', { name: '单人对局' }));
  expect(entered).toEqual(['solo']);
  expect(screen.queryByRole('dialog')).toBeNull();
  fireEvent.click(screen.getByRole('button', { name: '多人联机' }));
  expect(await screen.findByRole('dialog', { name: '你的故事还未结束' })).toBeTruthy();
  fireEvent.click(screen.getByRole('button', { name: '留在大厅' }));
  fireEvent.click(screen.getByRole('button', { name: /单人模拟/ }));
  fireEvent.click(screen.getByRole('button', { name: '自由模拟' }));
  expect(entered).toEqual(['solo', 'manual']);
});

it('opens the ordinary room entry for the release candidate and keeps the independent simulator available', async () => {
  vi.stubEnv('VITE_SHARED_ROOM_ENTRY', 'true');
  history.replaceState({}, '', '#lobby');
  vi.spyOn(window, 'scrollTo').mockImplementation(() => {});
  vi.stubGlobal('fetch', async (url: string) => new Response(JSON.stringify(url === '/api/auth/me' ? { ...profile, avatar: null } : url === '/api/rooms/mine' ? { activeRoom: null } : { requests: 0, invitations: 0 })));
  render(<AccountLobby onEnterRoom={() => {}} onEnterSinglePlayer={() => {}} onEnterSoloGame={() => {}} />);
  const start = await screen.findByRole('button', { name: /开始游戏/ });
  expect(screen.getByRole('button', { name: /单人模拟/ })).toBeTruthy();
  fireEvent.click(start);
  expect(location.hash).toBe('#identity');
  fireEvent.click(screen.getByRole('button', { name: '创建房间' }));
  expect(location.hash).toBe('#create');
  fireEvent.click(screen.getByRole('button', { name: '返回进入方式' }));
  expect(screen.getByRole('button', { name: '加入房间' })).toBeTruthy();
});

it('retains create and join as the multiplayer second step', async () => {
  history.replaceState({}, '', '#game-modes');
  vi.spyOn(window, 'scrollTo').mockImplementation(() => {});
  vi.stubGlobal('fetch', async (url: string) => new Response(JSON.stringify(url === '/api/auth/me' ? { ...profile, avatar: null } : url === '/api/rooms/mine' ? { activeRoom: null } : { requests: 0, invitations: 0 })));
  render(<AccountLobby onEnterRoom={() => {}} onEnterSoloGame={() => {}} />);
  fireEvent.click(await screen.findByRole('button', { name: '多人联机' }));
  expect(location.hash).toBe('#identity');
  expect(screen.getByRole('button', { name: '创建房间' })).toBeTruthy();
  expect(screen.getByRole('button', { name: '加入房间' })).toBeTruthy();
});
