// @vitest-environment jsdom
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { act, cleanup, render, screen } from '@testing-library/react';
import { GameRoom } from '../../src/features/game/GameRoom';
import { hostSnapshot, playerSnapshot, profile, snapshotStore } from '../fixtures/snapshots';
import type { RoomEntry } from '../../src/shared/types';

const room: RoomEntry = { id: '731204', title: '鸦影镇 · 今夜无眠', viewer: 'storyteller', profile, mode: 'created' };

beforeEach(() => {
  vi.stubGlobal('ResizeObserver', class { observe() {} disconnect() {} });
  Object.defineProperty(HTMLElement.prototype, 'scrollIntoView', { configurable: true, value: vi.fn() });
});
afterEach(() => { cleanup(); vi.unstubAllGlobals(); });

it('leaves the settings tab after losing storyteller authority instead of rendering a blank panel', () => {
  const store = snapshotStore(hostSnapshot({ phase: 'setup', storytellerKind: 'human', isRoomHost: true }));
  render(<GameRoom room={room} adapterFactory={() => store.adapter} onLeave={() => {}} onProfile={() => {}} />);
  expect(screen.getByRole('tab', { name: '对局设置' }).getAttribute('aria-selected')).toBe('true');

  act(() => store.replace(playerSnapshot({ phase: 'setup', storytellerKind: 'human', isRoomHost: false })));

  expect(screen.queryByRole('tab', { name: '对局设置' })).toBeNull();
  expect(screen.getByRole('tab', { name: '我的角色' }).getAttribute('aria-selected')).toBe('true');
  expect(screen.getByRole('heading', { name: '洗衣妇', level: 2 })).toBeTruthy();
});
