// @vitest-environment jsdom
import { act, cleanup, render, screen } from '@testing-library/react';
import { afterEach, expect, it, vi } from 'vitest';
import { LoadingDots } from '../../src/shared/ui/LoadingDots';

afterEach(() => { cleanup(); vi.useRealTimers(); });

it('shows a named loading status only when the wait reaches 200 ms', () => {
  vi.useFakeTimers();
  render(<LoadingDots label="正在读取消息…" />);
  expect(screen.queryByRole('status')).toBeNull();
  act(() => { vi.advanceTimersByTime(199); });
  expect(screen.queryByRole('status')).toBeNull();
  act(() => { vi.advanceTimersByTime(1); });
  expect(screen.getByRole('status', { name: '正在读取消息…' })).toBeTruthy();
});

it('never flashes loading feedback for a request that finishes quickly', () => {
  vi.useFakeTimers();
  const view = render(<LoadingDots label="正在读取消息…" />);
  act(() => { vi.advanceTimersByTime(80); });
  view.rerender(<p>聊天内容已就绪</p>);
  act(() => { vi.advanceTimersByTime(500); });
  expect(screen.getByText('聊天内容已就绪')).toBeTruthy();
  expect(screen.queryByRole('status')).toBeNull();
  expect(vi.getTimerCount()).toBe(0);
});
