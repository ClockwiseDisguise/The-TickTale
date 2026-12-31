// @vitest-environment jsdom
import { act, cleanup, render, screen } from '@testing-library/react';
import { afterEach, expect, it, vi } from 'vitest';
import { LoadingAnimationContext, LoadingDots } from '../../src/shared/ui/LoadingDots';
import { setReduceMotion } from '../../src/shared/motionPreference';

afterEach(() => { cleanup(); vi.useRealTimers(); vi.restoreAllMocks(); });

const variants = ['book', 'raven', 'moon', 'glass', 'rose', 'eye', 'watch'] as const;

it('defaults to the page-turning book and honors a fixed account choice', () => {
  vi.spyOn(Math, 'random').mockReturnValue(.99);
  const view = render(<LoadingDots delayMs={0} />);
  expect(view.container.querySelector('svg')?.dataset.design).toBe('book');
  view.rerender(<LoadingAnimationContext value="moon"><LoadingDots delayMs={0} /></LoadingAnimationContext>);
  expect(view.container.querySelector('svg')?.dataset.design).toBe('moon');
});

it('draws once per load in random mode and stops the animation on unmount', () => {
  vi.useFakeTimers();
  const random = vi.spyOn(Math, 'random');
  const loading = (label?: string) => <LoadingAnimationContext value="random"><LoadingDots delayMs={0} label={label} /></LoadingAnimationContext>;
  variants.forEach((id, index) => {
    random.mockReturnValue((index + .5) / variants.length);
    const view = render(loading());
    const svg = view.container.querySelector('svg')!;
    expect(svg.dataset.design).toBe(id);
    const initial = svg.innerHTML;
    act(() => { vi.advanceTimersByTime(160); });
    expect(svg.innerHTML).not.toBe(initial);
    random.mockReturnValue(index === 0 ? .99 : 0);
    view.rerender(loading('正在连接…'));
    expect(view.container.querySelector('svg')).toBe(svg);
    expect(svg.dataset.design).toBe(id);
    view.unmount();
    expect(vi.getTimerCount()).toBe(0);
  });
});

it('keeps a complete static drawing when motion is reduced', () => {
  vi.useFakeTimers();
  const view = render(<LoadingAnimationContext value="eye"><LoadingDots delayMs={0} /></LoadingAnimationContext>);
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
