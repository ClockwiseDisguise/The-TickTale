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
  expect(selected().textContent).toBe('联机对局');
});

it('keeps the login dial rim and pointer tip in view as the space below the form shrinks', () => {
  vi.stubGlobal('innerWidth', 400);
  render(<LobbyHome profile={null} activeRoom={null} onResume={() => {}} onNavigate={() => {}} />);
  const stage = document.querySelector<HTMLElement>('.clock-stage')!;
  const dial = stage.querySelector<HTMLElement>('.clock-stage__dial')!;
  const measure = vi.spyOn(stage, 'getBoundingClientRect');
  for (const height of [320, 160, 104]) {
    measure.mockReturnValue(new DOMRect(0, 0, 400, height));
    fireEvent.resize(window);
    const diameter = parseFloat(dial.style.width);
    const top = parseFloat(dial.style.top);
    expect(parseFloat(dial.style.left) + diameter / 2).toBeCloseTo(200);
    // The outer trim extends 3.2% beyond the face, and the hand starts 12% down.
    expect(top - diameter * .032).toBeGreaterThanOrEqual(0);
    expect(top + diameter * .12).toBeLessThan(height);
  }
});

it.each([
  { dx: -120, direction: -1, numeral: 'II', entry: '联机对局' },
  { dx: 120, direction: 1, numeral: 'V', entry: '剧本工坊' },
])('moves the top of the mobile dial and hand with a $dx px swipe', ({ dx, direction, numeral, entry }) => {
  vi.stubGlobal('innerWidth', 390);
  setup();
  const stage = document.querySelector<HTMLElement>('.clock-stage')!;
  vi.spyOn(stage, 'getBoundingClientRect').mockReturnValue(new DOMRect(0, 0, 390, 320));
  fireEvent.resize(window);
  const rotor = stage.querySelector<HTMLElement>('.clock-dial__rotor')!;
  const angle = () => parseFloat(rotor.style.transform.slice('rotate('.length));
  const initial = angle();
  fireEvent.touchStart(stage, { touches: [{ clientX: 195, clientY: 100, identifier: 1 }] });
  fireEvent.touchMove(stage, { touches: [{ clientX: 195 + dx, clientY: 100, identifier: 1 }] });
  act(() => vi.advanceTimersByTime(16));
  expect(Math.sign(angle() - initial)).toBe(direction);
  expect(Math.sign(handDeflection())).toBe(direction);
  fireEvent.touchEnd(stage, { touches: [] });
  settle();
  expect(selected().textContent).toBe(entry);
  expect(handDeflection()).toBe(0);
  const marker = rotor.querySelector(`g[transform="rotate(${-angle()}) translate(0 -837)"] .clock-dial__numeral`);
  expect(marker?.textContent).toBe(numeral);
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
  expect(selected().textContent).toBe('联机对局');
  fireEvent.click(screen.getByRole('tab', { name: '线下说书' })); settle();
  expect(document.querySelector('.clock-dial')).toBe(dial);
  expect(dial.dataset.entered).toBe('true');
  expect(pointedNumber()).toBe('I');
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
  expect(selected().textContent).toBe('线下说书');
  expect(dial.dataset.entered).toBeUndefined();
  fireEvent.click(screen.getByRole('button', { name: '下一个入口' })); settle();
  expect(dial.dataset.entered).toBe('true');
  expect(selected().textContent).toBe('联机对局');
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

it('moves mounted cards continuously before snapping and keeps dial and active action synchronized', () => {
  const { simulate, navigate } = setup();
  const lobby = screen.getByRole('main');
  const card = document.querySelector<HTMLElement>('[data-clock-card="1"]')!;
  const nextCard = document.querySelector<HTMLElement>('[data-clock-card="2"]')!;
  const centered = card.style.transform;
  const preview = nextCard.style.transform;
  fireEvent.wheel(lobby, { deltaY: 200 });
  act(() => vi.advanceTimersByTime(80));
  const fractional = Number(lobby.getAttribute('data-position'));
  expect(fractional).toBeGreaterThan(1);
  expect(fractional).toBeLessThan(2);
  const deflection = Math.abs(handDeflection());
  expect(deflection).toBeGreaterThan(0);
  expect(deflection).toBeLessThan(2);
  expect(card.style.transform).not.toBe(centered);
  expect(nextCard.style.transform).not.toBe(preview);
  expect(nextCard.style.transform).not.toBe(centered);
  expect(document.querySelector('[data-clock-card="1"]')).toBe(card);
  settle();
  expect(nextCard.style.transform).toBe(centered);
  expect(Number(lobby.getAttribute('data-position'))).toBe(2);
  expect(document.querySelector<HTMLElement>('.clock-dial__rotor')!.style.transform).toBe('rotate(60deg)');
  expect(handDeflection()).toBe(0);
  expect(selected().textContent).toContain('联机对局');
  fireEvent.click(screen.getByRole('button', { name: /联机对局/ }));
  expect(navigate).toHaveBeenCalledWith('identity');
  fireEvent.click(screen.getByRole('tab', { name: '线下说书' })); settle();
  fireEvent.click(screen.getByRole('button', { name: /打开线下说书/ }));
  expect(simulate).toHaveBeenCalledOnce();
  expect(simulate).toHaveBeenCalledWith('live-storytelling');
});
it('continues through both ends instead of freezing on the last entry', () => {
  setup();
  const lobby = screen.getByRole('main');
  const names = ['线下说书', '联机对局', '单人模拟', '钟楼百科', '剧本工坊'];
  const numbers = ['I', 'II', 'III', 'IV', 'V'];
  expect(screen.getAllByRole('tab').map(tab => tab.textContent)).toEqual(names);
  let slot = 0;
  // 跨过十二点并反向转过起点，验证可见卡片与指针始终一致。
  for (const direction of [1, -1]) {
    const steps = direction === 1 ? 13 : 16;
    for (let step = 0; step < steps; step++) {
      fireEvent.wheel(lobby, { deltaY: 120 * direction }); settle();
      slot = (slot + direction + names.length) % names.length;
      expect(selected().textContent).toBe(names[slot]);
      expect(pointedNumber()).toBe(numbers[slot]);
    }
  }
});
it('accepts horizontal trackpad input and ignores browser zoom gestures', () => {
  setup();
  const lobby = screen.getByRole('main');
  fireEvent.wheel(lobby, { deltaX: 180, deltaY: 0 }); settle();
  expect(selected().textContent).toContain('联机对局');
  fireEvent.wheel(lobby, { deltaY: 200, ctrlKey: true }); settle();
  expect(selected().textContent).toContain('联机对局');
});
it('shares the continuous position with horizontal touch drags, including cancellation', () => {
  setup();
  const surface = screen.getByRole('region', { name: '大厅卡片轮播' });
  fireEvent.touchStart(surface, { touches: [{ clientX: 340, clientY: 400, identifier: 1 }] });
  fireEvent.touchMove(surface, { touches: [{ clientX: 120, clientY: 400, identifier: 1 }] });
  fireEvent.touchCancel(surface, { touches: [] }); settle();
  expect(selected().textContent).toContain('联机对局');
});
it('supports keyboard navigation, immediate reduced-motion selection and explicit activation', () => {
  vi.stubGlobal('matchMedia', () => ({ matches: true, addEventListener() {}, removeEventListener() {} }));
  const { navigate } = setup(false);
  expect(screen.getAllByRole('tab')).toHaveLength(3);
  fireEvent.keyDown(screen.getByRole('tablist'), { key: 'Home' });
  expect(selected().textContent).toContain('联机对局');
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
    ['ArrowRight', '联机对局'], ['ArrowRight', '单人模拟'], ['ArrowRight', '钟楼百科'], ['ArrowRight', '剧本工坊'], ['ArrowRight', '线下说书'],
    ['ArrowLeft', '剧本工坊'], ['ArrowLeft', '钟楼百科'], ['Home', '线下说书'], ['End', '剧本工坊'],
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
  fireEvent.click(screen.getByRole('button', { name: '联机对局，创建或加入房间' }));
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
  fireEvent.click(screen.getByRole('button', { name: '联机对局，创建或加入房间' }));
  expect(start).not.toHaveBeenCalled();
  expect(navigate).toHaveBeenCalledWith('identity');
  expect(document.documentElement.dataset.lobbyExit).toBeUndefined();
});

it('finishes the card and title entrance on the first card without consuming the separate clock entrance', () => {
  setup();
  const arrival = document.querySelector('.clock-deck__arrival');
  expect(arrival).not.toBeNull();
  const finish = new Event('animationend', { bubbles: true });
  Object.defineProperty(finish, 'animationName', { value: 'clock-cards-arrive' });
  fireEvent(arrival!, finish);
  expect(screen.getByRole('main').dataset.contentEntered).toBe('true');
  expect(selected().textContent).toBe('线下说书');
  expect(pointedNumber()).toBe('I');
  expect(document.querySelector<HTMLElement>('.clock-dial')!.dataset.entered).toBeUndefined();
});

it('keeps the play number aligned when the optional simulation entry is absent', () => {
  setup(false);
  expect(pointedNumber()).toBe('I');
  for (const number of ['III', 'IV', 'I', 'III', 'IV', 'I']) {
    fireEvent.click(screen.getByRole('button', { name: '下一个入口' })); settle();
    expect(pointedNumber()).toBe(number);
  }
});
