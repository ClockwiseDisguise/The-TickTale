// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen, within } from '@testing-library/react';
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

function openKeyDialog() {
  fireEvent.click(screen.getByRole('button', { name: '座位显示设置' }));
  fireEvent.click(screen.getByRole('button', { name: '密钥' }));
}

const keyDialog = () => within(screen.getByRole('dialog'));
const keySave = () => keyDialog().getByRole('button', { name: '保存' });

it('sets the room key from the header settings popover', () => {
  const store = setup({ isRoomHost: true, phase: 'setup' });
  openKeyDialog();
  const input = screen.getByLabelText('房间密钥') as HTMLInputElement;
  expect(input.type).toBe('password');
  expect(input.maxLength).toBe(16);
  fireEvent.click(screen.getByRole('button', { name: '显示密码' }));
  expect(input.type).toBe('text');
  fireEvent.change(input, { target: { value: 'Next-27' } });
  fireEvent.click(keySave());
  expect(store.commands).toContainEqual({ type: 'setRoomKey', text: 'Next-27' });
  expect(screen.queryByRole('dialog')).toBeNull();
});

it('closes the key dialog without sending when cancelled', () => {
  const store = setup({ isRoomHost: true, phase: 'setup' });
  openKeyDialog();
  fireEvent.click(screen.getByRole('button', { name: '取消' }));
  expect(screen.queryByRole('dialog')).toBeNull();
  expect(store.commands).not.toContainEqual(expect.objectContaining({ type: 'setRoomKey' }));
});

it('blocks invalid keys and keeps the dialog open', () => {
  const store = setup({ isRoomHost: true, phase: 'setup' });
  openKeyDialog();
  const input = screen.getByLabelText('房间密钥') as HTMLInputElement;
  expect(keySave()).toHaveProperty('disabled', true);
  expect(screen.queryByText('房间密钥需为 4–16 位字母、数字或常用符号')).toBeNull();
  fireEvent.change(input, { target: { value: 'abc' } });
  expect(screen.getByText('房间密钥需为 4–16 位字母、数字或常用符号')).toBeTruthy();
  expect(keySave()).toHaveProperty('disabled', true);
  expect(store.commands).not.toContainEqual(expect.objectContaining({ type: 'setRoomKey' }));
});

it('hides the key entry from non-host members and during play', () => {
  setup({ phase: 'setup' });
  fireEvent.click(screen.getByRole('button', { name: '座位显示设置' }));
  expect(screen.queryByRole('button', { name: '密钥' })).toBeNull();
  cleanup();
  setup({ isRoomHost: true });
  fireEvent.click(screen.getByRole('button', { name: '座位显示设置' }));
  expect(screen.queryByRole('button', { name: '密钥' })).toBeNull();
});
