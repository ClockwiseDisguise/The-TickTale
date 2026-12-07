// @vitest-environment jsdom
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { act, cleanup, fireEvent, render, screen, within } from '@testing-library/react';
import { LobbyHome } from '../../src/features/lobby/LobbyPages';
import type { RoomEntry } from '../../src/shared/types';
import { profile } from '../fixtures/snapshots';

beforeEach(() => {
  vi.useFakeTimers();
  vi.stubGlobal('requestAnimationFrame', (callback: FrameRequestCallback) => window.setTimeout(() => callback(performance.now()), 16));
  vi.stubGlobal('cancelAnimationFrame', clearTimeout);
});
afterEach(() => { cleanup(); vi.useRealTimers(); vi.unstubAllGlobals(); vi.restoreAllMocks(); Reflect.deleteProperty(document, 'startViewTransition'); delete document.documentElement.dataset.lobbyExit; });
function setup(simulation = true) {
  const navigate = vi.fn();
  const simulate = vi.fn();
  render(<LobbyHome profile={profile} activeRoom={null} onResume={() => {}} onNavigate={navigate} onEnterSinglePlayer={simulation ? simulate : undefined} />);
  return { navigate, simulate };
}
const settle = () => act(() => vi.advanceTimersByTime(1800));
const selected = () => screen.getByRole('tab', { selected: true });

it('updates the moving clock elements without changing inherited styles on the lobby root', () => {
  setup();
  const lobby = screen.getByRole('main');
  const initialStyle = lobby.getAttribute('style');
  const rotor = document.querySelector<HTMLElement>('.clock-dial__rotor')!;
  const needle = document.querySelector<SVGSVGElement>('.clock-dial__hand')!;
  const initialRotation = rotor.style.transform;
  fireEvent.wheel(lobby, { deltaY: 200 });
  act(() => vi.advanceTimersByTime(80));
  expect(lobby.getAttribute('style')).toBe(initialStyle);
  expect(rotor.style.transform).not.toBe(initialRotation);
  expect(needle.style.transform).toContain('rotate(');
  settle();
  expect(rotor.style.transform).toBe('rotate(60deg)');
  expect(needle.style.transform).toBe('rotate(calc(var(--hand-bearing) + 0deg))');
});

it('tracks touch movement on the next frame and only eases after release', () => {
  setup();
  const lobby = screen.getByRole('main');
  const surface = screen.getByRole('region', { name: '大厅卡片轮播' });
  fireEvent.touchStart(surface, { touches: [{ clientX: 340, clientY: 400, identifier: 1 }] });
  fireEvent.touchMove(surface, { touches: [{ clientX: 280, clientY: 400, identifier: 1 }] });
  fireEvent.touchMove(surface, { touches: [{ clientX: 220, clientY: 400, identifier: 1 }] });
  expect(Number(lobby.dataset.position)).toBe(1);
  act(() => vi.advanceTimersByTime(16));
  expect(Number(lobby.dataset.position)).toBeCloseTo(1.4);
  act(() => vi.advanceTimersByTime(160));
  expect(Number(lobby.dataset.position)).toBeCloseTo(1.4);
  fireEvent.touchEnd(surface, { touches: [] });
  expect(Number(lobby.dataset.position)).toBeCloseTo(1.4);
  act(() => vi.advanceTimersByTime(16));
  expect(Number(lobby.dataset.position)).toBeGreaterThan(1.4);
  expect(Number(lobby.dataset.position)).toBeLessThan(2);
  settle();
  expect(selected().textContent).toBe('说书助手');
});

it('grabs the visible mouse position during settling and follows the next drag frame', () => {
  setup();
  const lobby = screen.getByRole('main');
  const card = document.querySelector<HTMLElement>('[data-clock-card="1"]')!;
  // jsdom has no pointer capture; preserve the real event listeners and movement.
  card.setPointerCapture = () => {};
  const pointer = (type: string, clientX: number) => fireEvent(card, Object.assign(new Event(type, { bubbles: true }), {
    pointerType: 'mouse', button: 0, pointerId: 1, clientX,
  }));
  fireEvent.wheel(lobby, { deltaY: 200 });
  act(() => vi.advanceTimersByTime(80));
  const visible = Number(lobby.dataset.position);
  pointer('pointerdown', 340);
  pointer('pointermove', 256);
  act(() => vi.advanceTimersByTime(16));
  expect(Number(lobby.dataset.position)).toBeCloseTo(visible + .2);
  pointer('pointerup', 256);
  settle();
  expect(Number(lobby.dataset.position)).toBe(2);
});

it.each([
  { input: 'mouse', direction: '下一个入口', endX: 256, station: 2 },
  { input: 'mouse', direction: '上一个入口', endX: 424, station: 0 },
  { input: 'touch', direction: '下一个入口', endX: 280, station: 2 },
  { input: 'touch', direction: '上一个入口', endX: 400, station: 0 },
])('does not skip the nearby station after a fractional $input grab toward $direction', ({ input, direction, endX, station }) => {
  setup();
  const lobby = screen.getByRole('main');
  fireEvent.click(screen.getByRole('button', { name: direction }));
  act(() => vi.advanceTimersByTime(96));
  const visible = Number(lobby.dataset.position);
  expect(Math.abs(visible - station)).toBeGreaterThan(.2);
  expect(Math.abs(visible - station)).toBeLessThan(.5);
  const surface = screen.getByRole('region', { name: '大厅卡片轮播' });
  if (input === 'mouse') {
    lobby.setPointerCapture = () => {};
    const pointer = (type: string, clientX: number) => fireEvent(surface, Object.assign(new Event(type, { bubbles: true }), {
      pointerType: 'mouse', button: 0, pointerId: 1, clientX,
    }));
    pointer('pointerdown', 340);
    pointer('pointermove', endX);
    act(() => vi.advanceTimersByTime(16));
    pointer('pointerup', endX);
  } else {
    fireEvent.touchStart(surface, { touches: [{ clientX: 340, clientY: 400, identifier: 1 }] });
    fireEvent.touchMove(surface, { touches: [{ clientX: endX, clientY: 400, identifier: 1 }] });
    act(() => vi.advanceTimersByTime(16));
    fireEvent.touchEnd(surface, { touches: [] });
  }
  settle();
  expect(Number(lobby.dataset.position)).toBe(station);
});

it('finishes the clock entrance when the carousel is used and preserves the dial through later selections', () => {
  setup();
  const dial = document.querySelector<HTMLElement>('.clock-dial')!;
  fireEvent.wheel(screen.getByRole('main'), { deltaY: 120 }); settle();
  expect(dial.dataset.entered).toBe('true');
  expect(screen.getByRole('main').dataset.contentEntered).toBe('true');
  expect(selected().textContent).toBe('说书助手');
  fireEvent.click(screen.getByRole('tab', { name: '开始游戏' })); settle();
  expect(document.querySelector('.clock-dial')).toBe(dial);
  expect(dial.dataset.entered).toBe('true');
  expect(pointedNumber()).toBe('I');
});

it('finishes the card and title entrance on play without consuming the separate clock entrance', () => {
  setup();
  const arrival = document.querySelector('.clock-deck__arrival');
  expect(arrival).not.toBeNull();
  const finish = new Event('animationend', { bubbles: true });
  Object.defineProperty(finish, 'animationName', { value: 'clock-cards-arrive' });
  fireEvent(arrival!, finish);
  expect(screen.getByRole('main').dataset.contentEntered).toBe('true');
  expect(selected().textContent).toBe('开始游戏');
  expect(pointedNumber()).toBe('I');
  expect(document.querySelector<HTMLElement>('.clock-dial')!.dataset.entered).toBeUndefined();
});

it('keeps the mobile clock entrance available while ordinary page gestures scroll toward it', () => {
  vi.stubGlobal('innerWidth', 390);
  setup();
  const welcome = screen.getByRole('heading', { level: 1 });
  const dial = document.querySelector<HTMLElement>('.clock-dial')!;
  fireEvent.touchStart(welcome, { touches: [{ clientX: 100, clientY: 200, identifier: 1 }] });
  fireEvent.wheel(welcome, { deltaY: 120 });
  expect(dial.dataset.entered).toBeUndefined();
  fireEvent.keyDown(screen.getByRole('tablist'), { key: 'Home' });
  expect(dial.dataset.entered).toBe('true');
});

it.each(['touchEnd', 'touchCancel'] as const)('preserves the entrance after native vertical scrolling over cards (%s)', ending => {
  vi.stubGlobal('innerWidth', 390);
  setup();
  const surface = screen.getByRole('region', { name: '大厅卡片轮播' });
  const dial = document.querySelector<HTMLElement>('.clock-dial')!;
  fireEvent.touchStart(surface, { touches: [{ clientX: 250, clientY: 500, identifier: 1 }] });
  expect(fireEvent.touchMove(surface, { touches: [{ clientX: 250, clientY: 250, identifier: 1 }], cancelable: true })).toBe(true);
  fireEvent[ending](surface, { touches: [] }); settle();
  expect(selected().textContent).toBe('开始游戏');
  expect(dial.dataset.entered).toBeUndefined();
  fireEvent.click(screen.getByRole('button', { name: '下一个入口' })); settle();
  expect(dial.dataset.entered).toBe('true');
  expect(selected().textContent).toBe('说书助手');
});

it('waits for clock visibility, pauses while hidden and cleans up the observer on leaving', () => {
  let visibility!: (entries: { isIntersecting: boolean }[]) => void;
  const disconnect = vi.fn();
  vi.stubGlobal('IntersectionObserver', class {
    constructor(callback: typeof visibility) { visibility = callback; }
    observe() {}
    disconnect = disconnect;
  });
  const hidden = vi.spyOn(document, 'hidden', 'get').mockReturnValue(false);
  setup();
  const dial = document.querySelector<HTMLElement>('.clock-dial')!;
  expect(dial.style.getPropertyValue('--clock-ambient-play-state')).toBe('paused');
  expect(screen.getByRole('main').style.getPropertyValue('--clock-content-play-state')).toBe('running');
  visibility([{ isIntersecting: true }]);
  expect(dial.style.getPropertyValue('--clock-ambient-play-state')).toBe('running');
  hidden.mockReturnValue(true);
  fireEvent(document, new Event('visibilitychange'));
  expect(dial.style.getPropertyValue('--clock-ambient-play-state')).toBe('paused');
  expect(screen.getByRole('main').style.getPropertyValue('--clock-content-play-state')).toBe('paused');
  hidden.mockReturnValue(false);
  fireEvent(document, new Event('visibilitychange'));
  expect(screen.getByRole('main').style.getPropertyValue('--clock-content-play-state')).toBe('running');
  const finish = new Event('animationend', { bubbles: true });
  Object.defineProperty(finish, 'animationName', { value: 'clock-hand-arrive' });
  fireEvent(dial, finish);
  expect(dial.dataset.entered).toBe('true');
  expect(dial.style.getPropertyValue('--clock-ambient-play-state')).toBe('running');
  visibility([{ isIntersecting: false }]);
  expect(dial.style.getPropertyValue('--clock-ambient-play-state')).toBe('paused');
  cleanup();
  expect(disconnect).toHaveBeenCalledOnce();
});

it.each([true, false])('starts the visible navigation with play (assistant available: %s)', simulation => {
  setup(simulation);
  expect(screen.getAllByRole('tab').map(tab => tab.textContent)).toEqual(
    simulation ? ['开始游戏', '说书助手', '钟楼百科', '剧本工坊'] : ['开始游戏', '钟楼百科', '剧本工坊'],
  );
});

it('slides one underline continuously with the cards and reconnects it across the loop', () => {
  vi.spyOn(HTMLElement.prototype, 'offsetLeft', 'get').mockImplementation(function (this: HTMLElement) {
    return this.getAttribute('role') === 'tab'
      ? Array.from(this.parentElement!.querySelectorAll('[role="tab"]')).indexOf(this) * 100 : 0;
  });
  vi.spyOn(HTMLElement.prototype, 'offsetWidth', 'get').mockImplementation(function (this: HTMLElement) {
    return this.getAttribute('role') === 'tab' ? 80 : this.classList.contains('clock-navigation__indicator') ? 18 : 0;
  });
  setup();
  const marker = document.querySelector<HTMLElement>('[data-clock-indicator]')!;
  expect(marker).not.toBeNull();
  expect(marker.style.transform).toBe('translate3d(31px, 0, 0)');
  const lobby = screen.getByRole('main');
  fireEvent.wheel(lobby, { deltaY: 200 });
  act(() => vi.advanceTimersByTime(80));
  const intermediate = Number(marker.style.transform.match(/translate3d\(([^p]+)px/)?.[1]);
  expect(intermediate).toBeGreaterThan(31);
  expect(intermediate).toBeLessThan(131);
  settle();
  expect(marker.style.transform).toBe('translate3d(131px, 0, 0)');
  fireEvent.wheel(lobby, { deltaY: 120 }); settle();
  expect(selected().textContent).toContain('钟楼百科');
  expect(marker.style.transform).toBe('translate3d(231px, 0, 0)');
  fireEvent.wheel(lobby, { deltaY: 120 }); settle();
  expect(selected().textContent).toBe('剧本工坊');
  expect(marker.style.transform).toBe('translate3d(331px, 0, 0)');
  fireEvent.wheel(lobby, { deltaY: 120 }); settle();
  expect(selected().textContent).toContain('开始游戏');
  expect(marker.style.transform).toBe('translate3d(31px, 0, 0)');
  expect(marker.style.getPropertyValue('--clock-rail-cycle')).toBe('400px');
  expect(document.querySelector('[data-clock-indicator]')).toBe(marker);
  fireEvent.wheel(lobby, { deltaY: -120 }); settle();
  expect(marker.style.transform).toBe('translate3d(331px, 0, 0)');
});

function pointedNumber() {
  const lobby = screen.getByRole('main');
  const numerals = lobby.querySelectorAll('.clock-dial__numeral');
  const rotation = lobby.querySelector<HTMLElement>('.clock-dial__rotor')!.style.transform;
  const station = Math.round(parseFloat(rotation.slice('rotate('.length)) / 30);
  return numerals[((station % numerals.length) + numerals.length) % numerals.length]?.textContent;
}

function handDeflection() {
  const transform = document.querySelector<SVGSVGElement>('.clock-dial__hand')!.style.transform;
  return Number(transform.match(/\+\s*([-\d.]+)deg/)?.[1]);
}

it('repeats I–IV on the dial and keeps I aligned with play through both loop directions', () => {
  setup();
  expect([...document.querySelectorAll('.clock-dial__numeral')].map(node => node.textContent)).toEqual([
    'IV', 'I', 'II', 'III', 'IV', 'I', 'II', 'III', 'IV', 'I', 'II', 'III',
  ]);
  expect(pointedNumber()).toBe('I');
  for (const [name, number] of [['说书助手', 'II'], ['钟楼百科', 'III'], ['剧本工坊', 'IV'], ['开始游戏', 'I'], ['说书助手', 'II']]) {
    fireEvent.click(screen.getByRole('button', { name: '下一个入口' })); settle();
    expect(selected().textContent).toContain(name);
    expect(pointedNumber()).toBe(number);
  }
  for (const [name, number] of [['开始游戏', 'I'], ['剧本工坊', 'IV'], ['钟楼百科', 'III'], ['说书助手', 'II']]) {
    fireEvent.click(screen.getByRole('button', { name: '上一个入口' })); settle();
    expect(selected().textContent).toContain(name);
    expect(pointedNumber()).toBe(number);
  }
});

it('keeps the play number aligned when the optional simulation entry is absent', () => {
  setup(false);
  expect(pointedNumber()).toBe('I');
  for (const number of ['III', 'IV', 'I', 'III', 'IV', 'I']) {
    fireEvent.click(screen.getByRole('button', { name: '下一个入口' })); settle();
    expect(pointedNumber()).toBe(number);
  }
});

it('moves mounted cards continuously before snapping and keeps dial and active action synchronized', () => {
  const { simulate } = setup();
  const lobby = screen.getByRole('main');
  const card = document.querySelector<HTMLElement>('[data-clock-card="1"]')!;
  fireEvent.wheel(lobby, { deltaY: 200 });
  act(() => vi.advanceTimersByTime(80));
  const fractional = Number(lobby.getAttribute('data-position'));
  expect(fractional).toBeGreaterThan(1);
  expect(fractional).toBeLessThan(2);
  const deflection = Math.abs(handDeflection());
  expect(deflection).toBeGreaterThan(0);
  expect(deflection).toBeLessThan(2);
  expect(card.style.getPropertyValue('--offset')).not.toBe('0');
  expect(document.querySelector('[data-clock-card="1"]')).toBe(card);
  settle();
  expect(Number(lobby.getAttribute('data-position'))).toBe(2);
  expect(document.querySelector<HTMLElement>('.clock-dial__rotor')!.style.transform).toBe('rotate(60deg)');
  expect(handDeflection()).toBe(0);
  expect(selected().textContent).toContain('说书助手');
  fireEvent.click(screen.getByRole('button', { name: /打开说书助手/ }));
  expect(simulate).toHaveBeenCalledOnce();
});
it('continues through both ends instead of freezing on the last entry', () => {
  setup();
  const lobby = screen.getByRole('main');
  for (const name of ['说书助手', '钟楼百科', '剧本工坊', '开始游戏', '说书助手']) {
    fireEvent.wheel(lobby, { deltaY: 120 }); settle();
    expect(selected().textContent).toContain(name);
  }
  for (const name of ['开始游戏', '剧本工坊', '钟楼百科', '说书助手']) {
    fireEvent.wheel(lobby, { deltaY: -120 }); settle();
    expect(selected().textContent).toContain(name);
  }
});
it('accepts horizontal trackpad input and ignores browser zoom gestures', () => {
  setup();
  const lobby = screen.getByRole('main');
  fireEvent.wheel(lobby, { deltaX: 180, deltaY: 0 }); settle();
  expect(selected().textContent).toContain('说书助手');
  fireEvent.wheel(lobby, { deltaY: 200, ctrlKey: true }); settle();
  expect(selected().textContent).toContain('说书助手');
});
it('shares the continuous position with horizontal touch drags, including cancellation', () => {
  setup();
  const surface = screen.getByRole('region', { name: '大厅卡片轮播' });
  fireEvent.touchStart(surface, { touches: [{ clientX: 340, clientY: 400, identifier: 1 }] });
  fireEvent.touchMove(surface, { touches: [{ clientX: 120, clientY: 400, identifier: 1 }] });
  fireEvent.touchCancel(surface, { touches: [] }); settle();
  expect(selected().textContent).toContain('说书助手');
});
it('supports keyboard navigation, immediate reduced-motion selection and explicit activation', () => {
  vi.stubGlobal('matchMedia', () => ({ matches: true, addEventListener() {}, removeEventListener() {} }));
  const { navigate } = setup(false);
  expect(screen.getAllByRole('tab')).toHaveLength(3);
  fireEvent.keyDown(screen.getByRole('tablist'), { key: 'Home' });
  expect(selected().textContent).toContain('开始游戏');
  expect(document.activeElement).toBe(selected());
  fireEvent.keyDown(selected(), { key: 'End' });
  expect(selected().textContent).toBe('剧本工坊');
  const workshop = within(screen.getByRole('tabpanel', { name: '剧本工坊' }));
  expect(workshop.getByRole('button', { name: '进入剧本工坊，编排与分享剧本' })).toBeDefined();
  expect(document.activeElement).toBe(selected());
  expect(navigate).not.toHaveBeenCalled();
  fireEvent.keyDown(selected(), { key: 'ArrowLeft' });
  expect(selected().textContent).toContain('钟楼百科');
  expect(document.activeElement).toBe(selected());
  expect(handDeflection()).toBe(0);
  expect(navigate).not.toHaveBeenCalled();
  fireEvent.click(screen.getByRole('button', { name: /打开钟楼百科/ }));
  expect(navigate).toHaveBeenCalledWith('wiki');
});

it('opens the script workshop from its lobby card', () => {
  vi.stubGlobal('matchMedia', () => ({ matches: true, addEventListener() {}, removeEventListener() {} }));
  const { navigate } = setup(false);
  fireEvent.keyDown(screen.getByRole('tablist'), { key: 'End' });
  fireEvent.click(screen.getByRole('button', { name: '进入剧本工坊，编排与分享剧本' }));
  expect(navigate).toHaveBeenCalledWith('scripts');
});

it('moves keyboard focus in visible navigation order across both ends', () => {
  vi.stubGlobal('matchMedia', () => ({ matches: true, addEventListener() {}, removeEventListener() {} }));
  setup();
  for (const [key, name] of [
    ['ArrowRight', '说书助手'], ['ArrowRight', '钟楼百科'], ['ArrowRight', '剧本工坊'], ['ArrowRight', '开始游戏'],
    ['ArrowLeft', '剧本工坊'], ['ArrowLeft', '钟楼百科'], ['Home', '开始游戏'], ['End', '剧本工坊'],
  ]) {
    fireEvent.keyDown(selected(), { key });
    expect(selected().textContent).toBe(name);
    expect(document.activeElement).toBe(selected());
  }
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

it('reveals the next page from the dial when leaving the lobby', async () => {
  let commit!: () => unknown;
  let finish!: () => void;
  const finished = new Promise<void>(resolve => { finish = resolve; });
  Object.defineProperty(document, 'startViewTransition', { configurable: true, value: (update: () => unknown) => {
    commit = update;
    return { finished };
  } });
  const { navigate } = setup(false);
  fireEvent.click(screen.getByRole('button', { name: '开始游戏，创建或加入房间' }));
  expect(navigate).not.toHaveBeenCalled();
  expect(document.documentElement.dataset.lobbyExit).toBe('');
  expect(document.documentElement.style.getPropertyValue('--lobby-exit-r')).toMatch(/px$/);
  const pending = commit();
  await act(async () => { await vi.advanceTimersByTimeAsync(20); await pending; });
  expect(navigate).toHaveBeenCalledWith('identity');
  await act(async () => { finish(); });
  expect(document.documentElement.dataset.lobbyExit).toBeUndefined();
});

it('keeps the lobby in place when an active room intercepts play', () => {
  const start = vi.fn(() => ({ finished: Promise.resolve() }));
  Object.defineProperty(document, 'startViewTransition', { configurable: true, value: start });
  const navigate = vi.fn();
  const room: RoomEntry = { id: '123456', title: '测试房间', viewer: 'player', profile, mode: 'joined' };
  render(<LobbyHome profile={profile} activeRoom={room} onResume={() => {}} onNavigate={navigate} />);
  fireEvent.click(screen.getByRole('button', { name: '开始游戏，创建或加入房间' }));
  expect(start).not.toHaveBeenCalled();
  expect(navigate).toHaveBeenCalledWith('identity');
  expect(document.documentElement.dataset.lobbyExit).toBeUndefined();
});
