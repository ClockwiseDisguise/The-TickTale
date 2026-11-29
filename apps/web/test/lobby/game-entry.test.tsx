// @vitest-environment jsdom
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import { AccountLobby } from '../../src/app/shell/AccountLobby';
import { networkSnapshot, profile } from '../fixtures/snapshots';

beforeEach(() => {
  history.replaceState({}, '', '#lobby');
  vi.spyOn(window, 'scrollTo').mockImplementation(() => {});
  Object.defineProperty(HTMLDialogElement.prototype, 'showModal', { configurable: true, value() { this.open = true; } });
  Object.defineProperty(HTMLDialogElement.prototype, 'close', { configurable: true, value() { this.open = false; } });
});
afterEach(() => { cleanup(); vi.unstubAllGlobals(); vi.restoreAllMocks(); sessionStorage.clear(); });

function openLobby(activeRoom: ReturnType<typeof networkSnapshot>['room'] | null = null) {
  vi.stubGlobal('fetch', async (url: string) => {
    if (url === '/api/auth/me') return new Response(JSON.stringify({ ...profile, avatar: null }));
    if (url === '/api/rooms/mine') return new Response(JSON.stringify({ activeRoom }));
    if (url === '/api/friends/pending-count') return new Response(JSON.stringify({ requests: 0, invitations: 0 }));
    throw new Error(`Unexpected request ${url}`);
  });
  const enterRoom = vi.fn();
  const enterSimulation = vi.fn();
  render(<AccountLobby onEnterRoom={enterRoom} onEnterSinglePlayer={enterSimulation} />);
  return { enterRoom, enterSimulation };
}

it('opens create or join directly and returns to the lobby through the room entry screens', async () => {
  openLobby();
  fireEvent.click(await screen.findByRole('button', { name: /开始游戏/ }));
  expect(location.hash).toBe('#identity');
  fireEvent.click(screen.getByRole('button', { name: '创建房间' }));
  expect(location.hash).toBe('#create');
  fireEvent.click(screen.getByRole('button', { name: '返回进入方式' }));
  fireEvent.click(screen.getByRole('button', { name: '加入房间' }));
  expect(location.hash).toBe('#join');
  fireEvent.click(screen.getByRole('button', { name: '返回进入方式' }));
  fireEvent.click(screen.getByRole('button', { name: '返回大厅' }));
  expect(location.hash).toBe('#lobby');
});

it('offers to resume an active room while keeping the independent simulator available', async () => {
  const activeRoom = networkSnapshot().room;
  const { enterRoom, enterSimulation } = openLobby(activeRoom);
  await screen.findByRole('button', { name: '返回房间' });
  fireEvent.click(screen.getByRole('button', { name: /开始游戏/ }));
  expect(await screen.findByRole('dialog', { name: '对局尚未结束' })).toBeTruthy();
  fireEvent.click(screen.getByRole('button', { name: '留在大厅' }));
  fireEvent.click(screen.getByRole('tab', { name: '拟想对决' }));
  fireEvent.click(await screen.findByRole('button', { name: /单人模拟/ }));
  fireEvent.click(screen.getByRole('button', { name: '自由模拟' }));
  expect(enterSimulation).toHaveBeenCalledWith('manual');
  expect(enterRoom).not.toHaveBeenCalled();
  fireEvent.click(screen.getByRole('button', { name: '返回大厅' }));
  fireEvent.click(screen.getByRole('button', { name: '返回房间' }));
  expect(enterRoom).toHaveBeenCalledWith(expect.objectContaining({ id: activeRoom.id }));
});

it('stays in the lobby on refresh after declining to resume from a room entry link', async () => {
  history.replaceState({}, '', '#identity');
  openLobby(networkSnapshot().room);
  await screen.findByRole('dialog', { name: '对局尚未结束' });
  fireEvent.click(screen.getByRole('button', { name: '留在大厅' }));
  expect(location.hash).toBe('#lobby');
  cleanup();
  openLobby(networkSnapshot().room);
  await screen.findByRole('button', { name: '返回房间' });
  expect(screen.queryByRole('dialog')).toBeNull();
});
