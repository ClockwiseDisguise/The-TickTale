// @vitest-environment jsdom
import { mockDialogMethods } from '../fixtures/dialog';
import { cleanupGameRoom, mountHostGameRoom as setup } from '../fixtures/gameRoom';
import { cleanup, fireEvent, screen, within } from '@testing-library/react';
import { afterEach, beforeEach, expect, it } from 'vitest';

beforeEach(mockDialogMethods);
afterEach(cleanupGameRoom);

function openKeyDialog() {
  fireEvent.click(screen.getByRole('button', { name: '座位显示设置' }));
  fireEvent.click(screen.getByRole('button', { name: '房间密钥' }));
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

it('makes removal explicit and warns that the old bypass invitation will expire', () => {
  const store = setup({ phase: 'setup', isRoomHost: true, hasKey: true });
  openKeyDialog();
  fireEvent.click(keyDialog().getByRole('checkbox', { name: '移除房间密钥' }));
  expect(keyDialog().getByText(/知道房号的人都可以加入/)).toBeTruthy();
  expect(keyDialog().getByText(/免密.*失效/)).toBeTruthy();
  expect(store.commands).toEqual([]);
  fireEvent.click(keySave());
  expect(store.commands).toEqual([{ type: 'setRoomKey', removeKey: true }]);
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
  expect(screen.queryByRole('button', { name: '房间密钥' })).toBeNull();
  cleanup();
  setup({ isRoomHost: true });
  fireEvent.click(screen.getByRole('button', { name: '座位显示设置' }));
  expect(screen.queryByRole('button', { name: '房间密钥' })).toBeNull();
});
