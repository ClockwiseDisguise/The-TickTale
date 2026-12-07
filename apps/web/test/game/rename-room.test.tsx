// @vitest-environment jsdom
import { act, cleanup, fireEvent, render, screen, within } from '@testing-library/react';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { GameRoom } from '../../src/features/game/GameRoom';
import { hostSnapshot, room, snapshotStore } from '../fixtures/snapshots';

beforeEach(() => {
  Object.defineProperty(HTMLDialogElement.prototype, 'showModal', { configurable: true, value() { this.setAttribute('open', ''); } });
  Object.defineProperty(HTMLDialogElement.prototype, 'close', { configurable: true, value() { this.removeAttribute('open'); } });
});
afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
});

function setup(patch: Parameters<typeof hostSnapshot>[0]) {
  vi.spyOn(window, 'scrollTo').mockImplementation(() => {});
  vi.stubGlobal('ResizeObserver', class { observe() {} disconnect() {} });
  const store = snapshotStore(hostSnapshot(patch));
  render(<GameRoom room={room} adapterFactory={() => store.adapter} onLeave={() => {}} onProfile={() => {}} />);
  return store;
}

it('renames the room from a dialog opened by the header settings popover and follows the snapshot title', () => {
  const store = setup({ isRoomHost: true, roomTitle: '旧房间名' });
  expect(screen.getByRole('heading', { level: 1 })).toHaveProperty('textContent', '旧房间名');
  fireEvent.click(screen.getByRole('button', { name: '座位显示设置' }));
  expect(screen.queryByRole('textbox', { name: '房间名称' })).toBeNull();
  fireEvent.click(screen.getByRole('button', { name: '名称' }));
  const input = screen.getByRole('textbox', { name: '房间名称' });
  expect(input).toHaveProperty('value', '旧房间名');
  fireEvent.change(input, { target: { value: '新的房间名' } });
  fireEvent.click(within(screen.getByRole('dialog')).getByRole('button', { name: '保存' }));
  expect(store.commands).toContainEqual({ type: 'renameRoom', text: '新的房间名' });
  expect(screen.queryByRole('dialog')).toBeNull();

  act(() => store.replace(hostSnapshot({ isRoomHost: true, roomTitle: '新的房间名' })));
  expect(screen.getByRole('heading', { level: 1 })).toHaveProperty('textContent', '新的房间名');
});

it('closes the rename dialog without sending when cancelled', () => {
  const store = setup({ isRoomHost: true, roomTitle: '旧房间名' });
  fireEvent.click(screen.getByRole('button', { name: '座位显示设置' }));
  fireEvent.click(screen.getByRole('button', { name: '名称' }));
  fireEvent.click(screen.getByRole('button', { name: '取消' }));
  expect(screen.queryByRole('dialog')).toBeNull();
  expect(store.commands).not.toContainEqual(expect.objectContaining({ type: 'renameRoom' }));
});

it('hides the rename entry from non-host members', () => {
  setup({});
  fireEvent.click(screen.getByRole('button', { name: '座位显示设置' }));
  expect(screen.queryByRole('button', { name: '名称' })).toBeNull();
});
