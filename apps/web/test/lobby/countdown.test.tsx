// @vitest-environment jsdom
import { useLayoutEffect } from 'react';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { act, cleanup, fireEvent, render, screen } from '@testing-library/react';
import { useCountdown } from '../../src/features/lobby/useCountdown';
import { RoomForm } from '../../src/features/lobby/LobbyPages';
import * as roomsApi from '../../src/features/lobby/roomsApi';
import { HttpFailure } from '../../src/shared/network';
import { profile } from '../fixtures/snapshots';

beforeEach(() => { vi.useFakeTimers(); vi.setSystemTime(100_000); });
afterEach(() => { cleanup(); vi.restoreAllMocks(); vi.useRealTimers(); });
function Countdown({ until, committed }: { until: number; committed?: (seconds: number) => void }) {
  const seconds = useCountdown(until);
  useLayoutEffect(() => { committed?.(seconds); }, [seconds, until, committed]);
  return <button disabled={seconds > 0}>{seconds ? `${seconds} 秒后重试` : '重试'}</button>;
}

it('uses current time in the first committed render after a delayed or changed deadline', () => {
  const committed = vi.fn();
  const view = render(<Countdown until={0} committed={committed} />);
  act(() => { vi.advanceTimersByTime(275); });
  committed.mockClear();
  view.rerender(<Countdown until={Date.now() + 42_000} committed={committed} />);
  expect(committed.mock.calls.map(([seconds]) => seconds)).toEqual([42]);
  act(() => { vi.advanceTimersByTime(375); });
  committed.mockClear();
  view.rerender(<Countdown until={Date.now() + 2_000} committed={committed} />);
  expect(committed.mock.calls.map(([seconds]) => seconds)).toEqual([2]);
  expect(vi.getTimerCount()).toBe(1);
  view.unmount();
  expect(vi.getTimerCount()).toBe(0);
});

it('updates at fractional second boundaries and stops timers on expiry, cancellation and unmount', () => {
  const view = render(<Countdown until={0} />);
  expect(vi.getTimerCount()).toBe(0);
  view.rerender(<Countdown until={Date.now() + 1_500} />);
  expect((screen.getByRole('button', { name: '2 秒后重试' }) as HTMLButtonElement).disabled).toBe(true);
  act(() => { vi.advanceTimersByTime(500); });
  expect(screen.getByRole('button', { name: '1 秒后重试' })).toBeTruthy();
  act(() => { vi.advanceTimersByTime(999); });
  expect((screen.getByRole('button', { name: '1 秒后重试' }) as HTMLButtonElement).disabled).toBe(true);
  act(() => { vi.advanceTimersByTime(1); });
  expect((screen.getByRole('button', { name: '重试' }) as HTMLButtonElement).disabled).toBe(false);
  expect(vi.getTimerCount()).toBe(0);
  view.rerender(<Countdown until={Date.now() + 5_000} />);
  expect(vi.getTimerCount()).toBe(1);
  view.rerender(<Countdown until={0} />);
  expect(vi.getTimerCount()).toBe(0);
  view.rerender(<Countdown until={Date.now() + 5_000} />);
  view.unmount();
  expect(vi.getTimerCount()).toBe(0);
});

it('enables room retry exactly when a delayed server cooldown expires', async () => {
  let rejectJoin: (error: Error) => void = () => {};
  const join = vi.spyOn(roomsApi, 'joinRemoteRoom').mockImplementation(() => new Promise((_resolve, reject) => { rejectJoin = reject; }));
  const view = render(<RoomForm creating={false} profile={profile} onNavigate={() => {}} onEnterRoom={() => {}} onResume={() => {}} notify={() => {}} />);
  fireEvent.change(screen.getByPlaceholderText('输入 6 位房间 ID'), { target: { value: '731204' } });
  fireEvent.change(screen.getByPlaceholderText('输入房间密钥'), { target: { value: 'secret42' } });
  fireEvent.click(screen.getByRole('button', { name: '加入房间' }));
  await act(async () => { await vi.advanceTimersByTimeAsync(275); rejectJoin(new HttpFailure('密钥尝试过多', 429, 'join-cooldown', 42_000)); });
  expect((screen.getByRole('button', { name: '42 秒后重试' }) as HTMLButtonElement).disabled).toBe(true);
  await act(async () => { await vi.advanceTimersByTimeAsync(41_999); });
  expect((screen.getByRole('button', { name: '1 秒后重试' }) as HTMLButtonElement).disabled).toBe(true);
  expect(join).toHaveBeenCalledTimes(1);
  await act(async () => { await vi.advanceTimersByTimeAsync(1); });
  const retry = screen.getByRole('button', { name: '加入房间' }) as HTMLButtonElement;
  expect(retry.disabled).toBe(false);
  expect(vi.getTimerCount()).toBe(0);
  fireEvent.click(retry);
  expect(join).toHaveBeenCalledTimes(2);
  view.unmount();
  expect(vi.getTimerCount()).toBe(0);
});
