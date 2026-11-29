// @vitest-environment jsdom
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { act, cleanup, fireEvent, render, screen } from '@testing-library/react';
import { LobbyHome } from '../../src/features/lobby/LobbyPages';
import { profile } from '../fixtures/snapshots';

beforeEach(() => {
  vi.useFakeTimers();
  vi.stubGlobal('requestAnimationFrame', (callback: FrameRequestCallback) => window.setTimeout(() => callback(performance.now()), 16));
  vi.stubGlobal('cancelAnimationFrame', clearTimeout);
});
afterEach(() => { cleanup(); vi.useRealTimers(); vi.unstubAllGlobals(); });
function setup(simulation = true) {
  const navigate = vi.fn();
  const simulate = vi.fn();
  render(<LobbyHome profile={profile} activeRoom={null} onResume={() => {}} onNavigate={navigate} onEnterSinglePlayer={simulation ? simulate : undefined} />);
  return { navigate, simulate };
}
const settle = () => act(() => vi.advanceTimersByTime(1800));
const selected = () => screen.getByRole('tab', { selected: true });

it('moves mounted cards continuously before snapping and keeps dial and active action synchronized', () => {
  const { simulate } = setup();
  const lobby = screen.getByRole('main');
  const card = document.querySelector<HTMLElement>('[data-clock-card="1"]')!;
  fireEvent.wheel(lobby, { deltaY: 200 });
  act(() => vi.advanceTimersByTime(80));
  const fractional = Number(lobby.getAttribute('data-position'));
  expect(fractional).toBeGreaterThan(1);
  expect(fractional).toBeLessThan(2);
  const handDeflection = Math.abs(parseFloat(lobby.style.getPropertyValue('--hand-deflection')));
  expect(handDeflection).toBeGreaterThan(0);
  expect(handDeflection).toBeLessThan(2);
  expect(card.style.getPropertyValue('--offset')).not.toBe('0');
  expect(document.querySelector('[data-clock-card="1"]')).toBe(card);
  settle();
  expect(Number(lobby.getAttribute('data-position'))).toBe(2);
  expect(lobby.style.getPropertyValue('--clock-turn')).toBe('60deg');
  expect(lobby.style.getPropertyValue('--hand-deflection')).toBe('0deg');
  expect(selected().textContent).toContain('拟想对决');
  fireEvent.click(screen.getByRole('button', { name: /单人模拟/ }));
  expect(simulate).toHaveBeenCalledOnce();
});
it('continues through both ends instead of freezing on the last entry', () => {
  setup();
  const lobby = screen.getByRole('main');
  for (const name of ['拟想对决', '钟楼 Wiki', '开始游戏', '拟想对决']) {
    fireEvent.wheel(lobby, { deltaY: 120 }); settle();
    expect(selected().textContent).toContain(name);
  }
  for (const name of ['开始游戏', '钟楼 Wiki', '拟想对决']) {
    fireEvent.wheel(lobby, { deltaY: -120 }); settle();
    expect(selected().textContent).toContain(name);
  }
});
it('accepts horizontal trackpad input and ignores browser zoom gestures', () => {
  setup();
  const lobby = screen.getByRole('main');
  fireEvent.wheel(lobby, { deltaX: 180, deltaY: 0 }); settle();
  expect(selected().textContent).toContain('拟想对决');
  fireEvent.wheel(lobby, { deltaY: 200, ctrlKey: true }); settle();
  expect(selected().textContent).toContain('拟想对决');
});
it('shares the continuous position with horizontal touch drags, including cancellation', () => {
  setup();
  const surface = screen.getByRole('region', { name: '大厅卡片轮播' });
  fireEvent.touchStart(surface, { touches: [{ clientX: 340, clientY: 400, identifier: 1 }] });
  fireEvent.touchMove(surface, { touches: [{ clientX: 120, clientY: 400, identifier: 1 }] });
  fireEvent.touchCancel(surface, { touches: [] }); settle();
  expect(selected().textContent).toContain('拟想对决');
});
it('supports keyboard navigation, immediate reduced-motion selection and explicit activation', () => {
  vi.stubGlobal('matchMedia', () => ({ matches: true, addEventListener() {}, removeEventListener() {} }));
  const { navigate } = setup(false);
  expect(screen.getAllByRole('tab')).toHaveLength(2);
  fireEvent.keyDown(screen.getByRole('tablist'), { key: 'Home' });
  expect(selected().textContent).toContain('钟楼 Wiki');
  expect(document.activeElement).toBe(selected());
  expect(screen.getByRole('main').style.getPropertyValue('--hand-deflection')).toBe('0deg');
  expect(navigate).not.toHaveBeenCalled();
  fireEvent.click(screen.getByRole('button', { name: /打开钟楼百科/ }));
  expect(navigate).toHaveBeenCalledWith('wiki');
});

it('settles an interrupted one-finger drag when a second finger starts a pinch', () => {
  setup();
  const surface = screen.getByRole('region', { name: '大厅卡片轮播' });
  const first = { clientX: 300, clientY: 400, identifier: 1 };
  const moved = { ...first, clientX: 180 };
  fireEvent.touchStart(surface, { touches: [first] });
  fireEvent.touchMove(surface, { touches: [moved] });
  fireEvent.touchStart(surface, { touches: [moved, { clientX: 250, clientY: 300, identifier: 2 }] });
  fireEvent.touchEnd(surface, { touches: [] }); settle();
  expect(Number(screen.getByRole('main').getAttribute('data-position'))).toBe(2);
});

it('leaves vertical page scrolling available over copy when a short viewport overflows', () => {
  setup();
  Object.defineProperty(screen.getByRole('main'), 'scrollHeight', { configurable: true, value: 1200 });
  expect(fireEvent.wheel(screen.getByRole('heading', { level: 1 }), { deltaY: 120, cancelable: true })).toBe(true);
  expect(fireEvent.wheel(screen.getByRole('region', { name: '大厅卡片轮播' }), { deltaY: 120, cancelable: true })).toBe(false);
});
