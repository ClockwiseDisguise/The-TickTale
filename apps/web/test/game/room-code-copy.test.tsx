// @vitest-environment jsdom
import { act, cleanup, fireEvent, render, screen } from '@testing-library/react';
import { afterEach, expect, it, vi } from 'vitest';
import { GameRoom } from '../../src/features/game/GameRoom';
import { playerSnapshot, room, snapshotStore } from '../fixtures/snapshots';

afterEach(() => {
  cleanup();
  vi.useRealTimers();
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
});

it('copies the visible room number without adding a confirmation or floating notice', async () => {
  vi.spyOn(window, 'scrollTo').mockImplementation(() => {});
  vi.stubGlobal('ResizeObserver', class { observe() {} disconnect() {} });
  const writeText = vi.fn(async (_value: string) => {});
  vi.stubGlobal('navigator', Object.assign(Object.create(navigator), { clipboard: { writeText } }));
  const store = snapshotStore(playerSnapshot());
  render(<GameRoom room={room} adapterFactory={() => store.adapter} onLeave={() => {}} onProfile={() => {}} />);

  const button = screen.getByTitle('复制房间号');
  await act(async () => { fireEvent.click(button); });
  expect(writeText).toHaveBeenCalledWith(room.id);
  expect(button.textContent).toContain(`#${room.id}`);
  expect(button.textContent).not.toContain('已复制');
  expect(screen.queryByText('房间号已复制')).toBeNull();
});
