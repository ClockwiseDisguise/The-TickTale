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

it('keeps the room number visible and gives a 1400 ms confirmation only after copying succeeds', async () => {
  vi.useFakeTimers();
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
  expect(button.textContent).toContain('已复制');
  expect(screen.queryByText('房间号已复制')).toBeNull();
  act(() => vi.advanceTimersByTime(1399));
  expect(button.textContent).toContain('已复制');
  act(() => vi.advanceTimersByTime(1));
  expect(button.textContent).not.toContain('已复制');
});
