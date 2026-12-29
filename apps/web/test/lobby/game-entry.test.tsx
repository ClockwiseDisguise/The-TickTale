// @vitest-environment jsdom
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { AccountLobby } from '../../src/app/shell/AccountLobby';
import { mockDialogMethods } from '../fixtures/dialog';
import { networkSnapshot, profile } from '../fixtures/snapshots';

beforeEach(() => {
  history.replaceState({}, '', '#lobby');
  vi.spyOn(window, 'scrollTo').mockImplementation(() => {});
  mockDialogMethods();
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
  fireEvent.click(await screen.findByRole('tab', { name: '联机对局' }));
  fireEvent.click(await screen.findByRole('button', { name: /联机对局/ }));
  expect(location.hash).toBe('#identity');
  fireEvent.click(screen.getByRole('button', { name: '创建房间' }));
  expect(location.hash).toBe('#create');
  fireEvent.click(screen.getByRole('button', { name: '返回进入方式' }));
  fireEvent.click(await screen.findByRole('button', { name: '加入房间' }));
  expect(location.hash).toBe('#join');
  fireEvent.click(screen.getByRole('button', { name: '返回进入方式' }));
  fireEvent.click(await screen.findByRole('button', { name: '返回上一页' }));
  await waitFor(() => expect(location.hash).toBe('#lobby'));
});

it('offers to resume an active room while keeping the independent simulator available', async () => {
  const activeRoom = networkSnapshot().room;
  const { enterRoom, enterSimulation } = openLobby(activeRoom);
  await screen.findByRole('button', { name: '返回房间' });
  fireEvent.click(screen.getByRole('tab', { name: '联机对局' }));
  fireEvent.click(await screen.findByRole('button', { name: /联机对局/ }));
  expect(await screen.findByRole('dialog', { name: '对局尚未结束' })).toBeTruthy();
  fireEvent.click(screen.getByRole('button', { name: '留在大厅' }));
  fireEvent.click(screen.getByRole('tab', { name: '单人模拟' }));
  fireEvent.click(await screen.findByRole('button', { name: /打开单人模拟/ }));
  expect(enterSimulation).toHaveBeenCalledWith('manual');
  expect(enterRoom).not.toHaveBeenCalled();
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

it('does not push a return loop when opening the join form directly', async () => {
  history.replaceState({}, '', '#join');
  openLobby();
  const button = await screen.findByRole('button', { name: '返回进入方式' });
  const push = vi.spyOn(history, 'pushState');
  fireEvent.click(button);
  expect(location.hash).toBe('#identity');
  fireEvent.click(await screen.findByRole('button', { name: '返回上一页' }));
  expect(location.hash).toBe('#lobby');
  expect(push).not.toHaveBeenCalled();
});

it('restores a protected tab after refreshing login without retaining query parameters', async () => {
  history.replaceState({}, '', '#settings/ai?token=secret');
  vi.stubGlobal('fetch', async () => new Response('{}', { status: 401 }));
  const first = render(<AccountLobby onEnterRoom={vi.fn()} />);
  await screen.findByRole('heading', { name: '欢迎回到钟楼' });
  expect(location.hash).toBe('#login');
  expect(JSON.stringify(history.state)).not.toContain('secret');
  first.unmount();
  openLobby();
  await waitFor(() => expect(location.hash).toBe('#settings/ai'));
});
