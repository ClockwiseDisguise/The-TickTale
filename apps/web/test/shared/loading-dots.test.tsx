// @vitest-environment jsdom
import { act, cleanup, render, screen } from '@testing-library/react';
import { afterEach, expect, it, vi } from 'vitest';
import { LoadingDots } from '../../src/shared/ui/LoadingDots';
import { setReduceMotion } from '../../src/shared/motionPreference';

afterEach(() => { cleanup(); vi.useRealTimers(); vi.restoreAllMocks(); });

it('chooses one of eight animations per mount and stops it on unmount', () => {
  vi.useFakeTimers();
  const random = vi.spyOn(Math, 'random');
  const variants = ['book', 'raven', 'moon', 'glass', 'rose', 'eye', 'watch', 'pocket-watch'];
  variants.forEach((id, index) => {
    random.mockReturnValue((index + .5) / variants.length);
    const view = render(<LoadingDots delayMs={0} />);
    const svg = view.container.querySelector('svg')!;
    if (id === 'pocket-watch') expect(svg.querySelector('.loading-watch__hand')).toBeTruthy();
    else {
      expect(svg.dataset.design).toBe(id);
      const initial = svg.innerHTML;
      act(() => { vi.advanceTimersByTime(160); });
      expect(svg.innerHTML).not.toBe(initial);
    }
    random.mockReturnValue(index === 0 ? .99 : 0);
    view.rerender(<LoadingDots delayMs={0} label="正在连接…" />);
    expect(view.container.querySelector('svg')).toBe(svg);
    view.unmount();
    expect(vi.getTimerCount()).toBe(0);
  });
});

it('keeps a complete static drawing when motion is reduced', () => {
  vi.useFakeTimers();
  vi.spyOn(Math, 'random').mockReturnValue(.65);
  const view = render(<LoadingDots delayMs={0} />);
  try {
    act(() => setReduceMotion('on'));
    expect(view.container.querySelector('.lid')?.getAttribute('d')).toBeTruthy();
    expect(vi.getTimerCount()).toBe(0);
  } finally {
    act(() => setReduceMotion('off'));
  }
  expect(vi.getTimerCount()).toBe(1);
});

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
