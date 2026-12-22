// @vitest-environment jsdom
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { act, cleanup, fireEvent, render, screen } from '@testing-library/react';
import { GameRoom } from '../../src/features/game/GameRoom';
import { hostSnapshot, profile, room, snapshotStore } from '../fixtures/snapshots';
import { mockResizeObserver } from '../fixtures/browser';

beforeEach(() => {
  mockResizeObserver();
  vi.spyOn(window, 'scrollTo').mockImplementation(() => {});
});
afterEach(() => { cleanup(); vi.restoreAllMocks(); vi.unstubAllGlobals(); });

it('removes room lifecycle actions from a simulation while retaining the original room workspace', () => {
  const store = snapshotStore(hostSnapshot({ phase: 'setup', rolesDealt: false, roomMembers: [{ id: profile.id, name: profile.displayName, host: true, storyteller: true, self: true, seat: null }, { id: 'p1', name: '玩家1', host: false, storyteller: false, self: false, seat: 1 }] }));
  render(<GameRoom room={room} adapterFactory={() => store.adapter} roomManagement={false} hideHeader now={() => 1_000} onLeave={() => {}} onProfile={() => {}} />);
  fireEvent.click(screen.getByRole('tab', { name: '房间管理' }));
  expect(screen.getByText('玩家1')).toBeTruthy();
  expect(screen.queryByRole('button', { name: '解散房间' })).toBeNull();
  expect(screen.queryByRole('button', { name: '将玩家1移出房间' })).toBeNull();
});

it('gives retained identity panels independent accessible tab ids', () => {
  const first = snapshotStore(hostSnapshot());
  const second = snapshotStore(hostSnapshot());
  render(<><GameRoom room={room} adapterFactory={() => first.adapter} hideHeader active={false} onLeave={() => {}} onProfile={() => {}} /><GameRoom room={{ ...room, profile: { ...profile, id: 'second' } }} adapterFactory={() => second.adapter} hideHeader onLeave={() => {}} onProfile={() => {}} /></>);
  const ids = Array.from(document.querySelectorAll('[role="tab"], [role="tabpanel"]'), element => element.id);
  expect(new Set(ids).size).toBe(ids.length);
});

it('opens a task after its first snapshot and preserves a later tab choice when revisiting the identity', () => {
  const store = snapshotStore(hostSnapshot({ phase: 'setup', network: { connection: 'connecting', busy: false, enabledRoleIds: [] } }));
  const adapterFactory = () => store.adapter;
  const view = (active: boolean) => <GameRoom room={room} adapterFactory={adapterFactory} hideHeader active={active} focusPanel={{ key: 1, tab: 'decisions' }} onLeave={() => {}} onProfile={() => {}} />;
  const rendered = render(view(true));
  act(() => store.replace(hostSnapshot({ phase: 'day' })));
  expect(screen.getByRole('tab', { name: '能力决策' }).getAttribute('aria-selected')).toBe('true');
  fireEvent.click(screen.getByRole('tab', { name: '全局日志' }));
  rendered.rerender(view(false)); rendered.rerender(view(true));
  expect(screen.getByRole('tab', { name: '全局日志' }).getAttribute('aria-selected')).toBe('true');
});
