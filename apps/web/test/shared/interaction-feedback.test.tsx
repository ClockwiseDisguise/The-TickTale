// @vitest-environment jsdom
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import { useRef, useState } from 'react';
import { MotionTabs, usePanelMotion } from '../../src/shared/motion';
import { haptic } from '../../src/shared/feedback';

beforeEach(() => {
  vi.stubGlobal('matchMedia', vi.fn((query: string) => ({ matches: query === '(pointer: coarse)' })));
  vi.stubGlobal('ResizeObserver', class { observe() {} disconnect() {} });
  Object.defineProperty(navigator, 'vibrate', { configurable: true, value: vi.fn() });
});
afterEach(() => { cleanup(); vi.restoreAllMocks(); vi.unstubAllGlobals(); });

function Harness() {
  const [tab, setTab] = useState('one');
  const panel = useRef<HTMLDivElement>(null);
  usePanelMotion(panel, tab);
  return <><MotionTabs activeKey={tab} label="测试页签">
    {['one', 'two', 'three'].map(id => <button key={id} role="tab" aria-selected={id === tab} onClick={() => setTab(id)}>{id}</button>)}
  </MotionTabs><div ref={panel}><input aria-label="草稿" defaultValue="未提交的内容" /></div></>;
}

it('switches tabs immediately without remounting the panel, losing a draft, or resetting scroll', () => {
  render(<Harness />);
  const input = screen.getByLabelText('草稿') as HTMLInputElement;
  const panel = input.parentElement!;
  panel.scrollTop = 140;
  fireEvent.change(input, { target: { value: '保留正在输入的内容' } });
  fireEvent.click(screen.getByRole('tab', { name: 'two' }));
  expect(screen.getByRole('tab', { name: 'two' }).getAttribute('aria-selected')).toBe('true');
  expect(screen.getByLabelText('草稿')).toBe(input);
  expect(input.value).toBe('保留正在输入的内容');
  expect(panel.scrollTop).toBe(140);
});

it('moves keyboard focus and selection together, including Home and End', () => {
  render(<Harness />);
  const first = screen.getByRole('tab', { name: 'one' });
  first.focus();
  fireEvent.keyDown(first, { key: 'ArrowRight' });
  expect(document.activeElement).toBe(screen.getByRole('tab', { name: 'two' }));
  fireEvent.keyDown(document.activeElement!, { key: 'End' });
  expect(screen.getByRole('tab', { name: 'three' }).getAttribute('aria-selected')).toBe('true');
  fireEvent.keyDown(document.activeElement!, { key: 'Home' });
  expect(document.activeElement).toBe(first);
});

it('suppresses physical feedback when reduced motion is requested', () => {
  vi.stubGlobal('matchMedia', () => ({ matches: true }));
  haptic('success');
  expect(navigator.vibrate).not.toHaveBeenCalled();
});

it('cancels an interrupted panel transition when tabs change rapidly', () => {
  const cancel = vi.fn();
  const animate = vi.fn(() => ({ cancel }));
  Object.defineProperty(HTMLElement.prototype, 'animate', { configurable: true, value: animate });
  render(<Harness />);
  fireEvent.click(screen.getByRole('tab', { name: 'two' }));
  fireEvent.click(screen.getByRole('tab', { name: 'three' }));
  expect(cancel).toHaveBeenCalledTimes(1);
  expect(screen.getByRole('tab', { name: 'three' }).getAttribute('aria-selected')).toBe('true');
  cleanup();
  expect(cancel).toHaveBeenCalledTimes(2);
  delete (HTMLElement.prototype as Partial<HTMLElement>).animate;
});

it('switches content without creating an animation when reduced motion is requested', () => {
  const animate = vi.fn();
  Object.defineProperty(HTMLElement.prototype, 'animate', { configurable: true, value: animate });
  vi.stubGlobal('matchMedia', () => ({ matches: true }));
  render(<Harness />);
  fireEvent.click(screen.getByRole('tab', { name: 'two' }));
  expect(screen.getByRole('tab', { name: 'two' }).getAttribute('aria-selected')).toBe('true');
  expect(animate).not.toHaveBeenCalled();
  delete (HTMLElement.prototype as Partial<HTMLElement>).animate;
});

it('does not let an unsupported or blocked vibration API interrupt an action', () => {
  Object.defineProperty(navigator, 'vibrate', { configurable: true, value: () => { throw new Error('blocked'); } });
  expect(() => haptic('error')).not.toThrow();
});

it('keeps the panel surface opaque and animates only its contents when switching tabs', () => {
  const targets: HTMLElement[] = [];
  const animate = vi.fn(function (this: HTMLElement) {
    targets.push(this);
    return { cancel: vi.fn() };
  });
  Object.defineProperty(HTMLElement.prototype, 'animate', { configurable: true, value: animate });
  try {
    render(<Harness />);
    const input = screen.getByLabelText('草稿');
    const panel = input.parentElement!;
    fireEvent.click(screen.getByRole('tab', { name: 'two' }));
    expect(targets).not.toContain(panel);
    expect(targets).toEqual([input]);
  } finally {
    cleanup();
    delete (HTMLElement.prototype as Partial<HTMLElement>).animate;
  }
});

it('adds vertical motion to tab content only in dramatic mode', () => {
  const animate = vi.fn(() => ({ cancel: vi.fn() }));
  Object.defineProperty(HTMLElement.prototype, 'animate', { configurable: true, value: animate });
  try {
    render(<Harness />);
    fireEvent.click(screen.getByRole('tab', { name: 'two' }));
    expect(animate).toHaveBeenLastCalledWith([{ opacity: .65 }, { opacity: 1 }], expect.objectContaining({ duration: 180 }));
    document.documentElement.dataset.motion = 'dramatic';
    fireEvent.click(screen.getByRole('tab', { name: 'three' }));
    expect(animate).toHaveBeenLastCalledWith([
      { opacity: .65, transform: 'translateY(4px)' }, { opacity: 1, transform: 'translateY(0)' },
    ], expect.objectContaining({ duration: 240 }));
  } finally {
    cleanup();
    delete document.documentElement.dataset.motion;
    delete (HTMLElement.prototype as Partial<HTMLElement>).animate;
  }
});
