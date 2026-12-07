// @vitest-environment jsdom
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import { GameRoom } from '../../src/features/game/GameRoom';
import { playerSnapshot, snapshotStore } from '../fixtures/snapshots';
import * as network from '../../src/features/game/adapter/createRemoteAdapter';
import type { RoomEntry } from '../../src/shared/types';

const room: RoomEntry = {
  id: 'seat-notes-room',
  title: '备注测试房',
  viewer: 'player',
  mode: 'joined',
  profile: { id: 'note-player', username: 'player1', displayName: '玩家1', email: '', createdAt: 1 },
};

beforeEach(() => {
  vi.stubGlobal('ResizeObserver', class { observe() {} disconnect() {} });
  Object.defineProperty(HTMLElement.prototype, 'scrollIntoView', { configurable: true, value: vi.fn() });
  vi.spyOn(window, 'scrollTo').mockImplementation(() => {});
  // jsdom does not implement HTMLDialogElement.showModal / close natively
  HTMLDialogElement.prototype.showModal = function showModal() { this.setAttribute('open', ''); };
  HTMLDialogElement.prototype.close = function close() { this.removeAttribute('open'); };
  localStorage.clear();
});

afterEach(() => {
  cleanup();
  localStorage.clear();
  sessionStorage.clear();
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
});

it('lets a player annotate a seat with up to 2 roles via ScriptInfo, alignment, drunk/poisoned, and note text', () => {
  const store = snapshotStore(playerSnapshot({ phase: 'day', dayStage: 'chat', startedAt: 12345 }));
  vi.spyOn(network, 'createRemoteAdapter').mockReturnValue(store.adapter);
  render(<GameRoom room={room} onLeave={() => {}} onProfile={() => {}} />);

  // Click seat 2 on the ring -> opens centered SeatNoteDialog
  fireEvent.click(screen.getByRole('button', { name: /^2号，/ }));
  expect(screen.getByRole('heading', { name: /备注 · 2号/ })).toBeTruthy();

  // Toggle alignment & status & write short note
  fireEvent.click(screen.getByRole('button', { name: '邪恶' }));
  fireEvent.click(screen.getByRole('button', { name: '中毒' }));
  fireEvent.click(screen.getByRole('button', { name: '疯狂' }));
  fireEvent.change(screen.getByPlaceholderText('记一句线索（仅自己可见）'), { target: { value: 'D1 跳占卜师' } });

  // Pick 1st candidate role via dashed circle -> jumps to ScriptInfo -> pick Washerwoman
  fireEvent.click(screen.getByRole('button', { name: '选择推测角色' }));
  fireEvent.click(screen.getByRole('button', { name: /^洗衣妇：/ }));
  expect(screen.getByRole('heading', { name: /备注 · 2号/ })).toBeTruthy();

  // Pick 2nd candidate role via 2nd dashed circle -> pick Empath
  fireEvent.click(screen.getByRole('button', { name: '添加第二候选角色' }));
  fireEvent.click(screen.getByRole('button', { name: /^共情者：/ }));
  expect(screen.getByRole('heading', { name: /备注 · 2号/ })).toBeTruthy();

  // Close modal and check seat ring shows combined roles, alignment, and dashed status tags (no text badge)
  fireEvent.click(screen.getByRole('button', { name: '完成' }));
  expect(screen.getByTitle('洗衣妇 / 共情者 · 邪恶')).toBeTruthy();
  expect(screen.getByRole('img', { name: '备注：中毒' })).toBeTruthy();
  expect(screen.getByRole('img', { name: '备注：疯狂' })).toBeTruthy();
  expect(screen.queryByText('D1 跳占卜师')).toBeNull();

  // Reopen seat 2 -> persisted text and roles are intact; clear removes everything
  fireEvent.click(screen.getByRole('button', { name: /^2号，/ }));
  expect((screen.getByPlaceholderText('记一句线索（仅自己可见）') as HTMLInputElement).value).toBe('D1 跳占卜师');
  fireEvent.click(screen.getByRole('button', { name: '清空备注' }));
  fireEvent.click(screen.getByRole('button', { name: '完成' }));
  expect(screen.queryByTitle('洗衣妇 / 共情者 · 邪恶')).toBeNull();
  expect(screen.queryByRole('img', { name: '备注：中毒' })).toBeNull();
});
