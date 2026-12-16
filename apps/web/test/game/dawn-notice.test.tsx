// @vitest-environment jsdom
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { act, cleanup, fireEvent, render, screen, within } from '@testing-library/react';
import { GameRoom } from '../../src/features/game/GameRoom';
import * as network from '../../src/features/game/adapter/createRemoteAdapter';
import { journalEntry } from '../fixtures/journal';
import { hostSnapshot, snapshotStore } from '../fixtures/snapshots';
import type { RoomEntry } from '../../src/shared/types';

const room: RoomEntry = { id: 'dawn-notice', title: '黎明公告', viewer: 'storyteller', mode: 'created', profile: { id: 'dawn-host', username: 'host', displayName: '说书人', email: '', createdAt: 1 } };
const dawn = () => hostSnapshot({ phase: 'day', dawn: { day: 1, deathIds: [] } });
beforeEach(() => {
  sessionStorage.clear(); vi.useFakeTimers();
  vi.stubGlobal('ResizeObserver', class { observe() {} disconnect() {} });
  vi.stubGlobal('matchMedia', () => ({ matches: false, addEventListener() {}, removeEventListener() {} }));
  Object.defineProperty(HTMLElement.prototype, 'scrollIntoView', { configurable: true, value: vi.fn() });
  Object.defineProperty(HTMLDialogElement.prototype, 'showModal', { configurable: true, value() { this.open = true; } });
  Object.defineProperty(HTMLDialogElement.prototype, 'close', { configurable: true, value() { this.open = false; } });
  vi.spyOn(window, 'scrollTo').mockImplementation(() => {});
});
afterEach(() => { cleanup(); vi.useRealTimers(); vi.restoreAllMocks(); vi.unstubAllGlobals(); });
function open(snapshot = dawn(), active = true) {
  const store = snapshotStore(snapshot);
  vi.spyOn(network, 'createRemoteAdapter').mockReturnValue(store.adapter);
  const props = { room, active, onLeave() {}, onProfile() {} };
  return { store, props, view: render(<GameRoom {...props} />) };
}
const settleSky = () => act(() => { vi.advanceTimersByTime(800); });
it('waits until the day transition ends, then shows the no-death dialog with confirm and close', () => {
  open();
  act(() => { vi.advanceTimersByTime(799); });
  expect(screen.queryByRole('dialog', { name: '天亮了' })).toBeNull();
  act(() => { vi.advanceTimersByTime(1); });
  const dialog = screen.getByRole('dialog', { name: '天亮了' });
  expect(within(dialog).getByText('昨夜无人死亡')).toBeTruthy();
  expect(within(dialog).getByRole('button', { name: '关闭弹窗' })).toBeTruthy();
  fireEvent.click(within(dialog).getByRole('button', { name: '确认' }));
  expect(screen.queryByRole('dialog', { name: '天亮了' })).toBeNull();
});
it('displays public dawn revivals alongside deaths without disclosing other life changes', () => {
  const snapshot = dawn();
  snapshot.dawn!.deathIds = ['s2'];
  snapshot.journal = [1, 3, 4].map(seat => journalEntry(seat, {
    type: 'life.announced', seat, alive: true, atDawn: seat !== 4,
  }, { day: seat === 1 ? 0 : 1, phase: 'day' }));
  open(snapshot); settleSky();
  const dialog = within(screen.getByRole('dialog', { name: '天亮了' }));
  expect(dialog.getByRole('region', { name: '昨夜复活的玩家' }).textContent).toBe('3号 玩家3');
  expect(dialog.getByRole('region', { name: '昨夜死亡的玩家' }).textContent).toBe('2号 玩家2');
});

it('shows only announced dead players as circular portraits without revealing roles', () => {
  const snapshot = dawn(); snapshot.dawn!.deathIds = ['s2'];
  snapshot.seats[1]!.alive = false; snapshot.seats[1]!.revealedRole = 'Imp';
  open(snapshot); settleSky();
  const dialog = screen.getByRole('dialog', { name: '天亮了' });
  expect(within(dialog).getByText('昨夜死亡的玩家是')).toBeTruthy();
  expect(within(dialog).getByText('2号 玩家2')).toBeTruthy();
  expect(dialog.querySelectorAll('.information-token')).toHaveLength(1);
  expect(dialog.querySelector('.role-icon')).toBeNull();
  expect(dialog.textContent).not.toContain('小恶魔');
});
it('remembers closing the announcement and shows the next day even when nobody dies again', () => {
  const game = open(); settleSky();
  fireEvent.click(within(screen.getByRole('dialog', { name: '天亮了' })).getByRole('button', { name: '关闭弹窗' }));
  game.view.unmount();
  open(); settleSky();
  expect(screen.queryByRole('dialog', { name: '天亮了' })).toBeNull();
  cleanup();
  open(hostSnapshot({ phase: 'day', round: 2, dawn: { day: 2, deathIds: [] } })); settleSky();
  expect(screen.getByRole('dialog', { name: '天亮了' })).toBeTruthy();
});
it('does not open an announcement for an inactive simulation identity', () => {
  const game = open(dawn(), false); settleSky();
  expect(screen.queryByRole('dialog', { name: '天亮了' })).toBeNull();
  game.view.rerender(<GameRoom {...game.props} active />); settleSky();
  expect(screen.getByRole('dialog', { name: '天亮了' })).toBeTruthy();
});
it('defers the dawn announcement until the player leaves the text field', () => {
  open();
  render(<textarea aria-label="私访问题" />);
  const input = screen.getByLabelText('私访问题');
  input.focus();
  settleSky();
  expect(document.activeElement).toBe(input);
  expect(screen.queryByRole('dialog', { name: '天亮了' })).toBeNull();
  input.blur();
  settleSky();
  expect(screen.getByRole('dialog', { name: '天亮了' })).toBeTruthy();
});

it('waits for another dialog to close before presenting the dawn announcement', async () => {
  const other = document.createElement('dialog'); other.open = true; document.body.append(other);
  open(); settleSky();
  expect(screen.queryByRole('dialog', { name: '天亮了' })).toBeNull();
  await act(async () => { other.remove(); await Promise.resolve(); });
  expect(screen.getByRole('dialog', { name: '天亮了' })).toBeTruthy();
});
it('keeps a delayed dawn notice out of an inline declaration review', () => {
  const { store } = open();
  act(() => store.replace({ ...dawn(), pendingDeclarationReview: { id: 'shot', actor: 1, day: 1,
    claim: { type: 'slayer', target: 2, intentId: 'shot' } } }));
  settleSky();
  expect(screen.queryByRole('dialog', { name: '天亮了' })).toBeNull();
  act(() => store.replace(dawn()));
  settleSky();
  expect(screen.getByRole('dialog', { name: '天亮了' })).toBeTruthy();
});

it('dismisses dawn on leaving chat, even when the transition is still pending', () => {
  const { store } = open();
  settleSky();
  expect(screen.getByRole('dialog', { name: '天亮了' })).toBeTruthy();
  act(() => store.replace({ ...dawn(), dayStage: 'execution' }));
  settleSky();
  expect(screen.queryByRole('dialog', { name: '天亮了' })).toBeNull();
  act(() => store.replace({ ...dawn(), round: 2, dawn: {day: 2, deathIds: []} }));
  act(() => store.replace({ ...dawn(), round: 2, dayStage: 'nominations', dawn: {day: 2, deathIds: []} }));
  settleSky();
  expect(screen.queryByRole('dialog', { name: '天亮了' })).toBeNull();
});

it('ignores a previous day announcement while it is night', () => {
  open(hostSnapshot({ phase: 'night', round: 2, dawn: { day: 1, deathIds: ['s2'] } })); settleSky();
  expect(screen.queryByRole('dialog', { name: '天亮了' })).toBeNull();
});
it('respects reduced motion and presents the announcement without the sky animation delay', () => {
  vi.stubGlobal('matchMedia', (query: string) => ({ matches: query.includes('prefers-reduced-motion'), addEventListener() {}, removeEventListener() {} }));
  open();
  act(() => { vi.advanceTimersByTime(0); });
  expect(screen.getByRole('dialog', { name: '天亮了' })).toBeTruthy();
});
