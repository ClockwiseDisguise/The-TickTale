// @vitest-environment jsdom
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { act, cleanup, render, screen } from '@testing-library/react';
import { GameRoom } from '../../src/features/game/GameRoom';
import { playerSnapshot, room as fixtureRoom, snapshotStore } from '../fixtures/snapshots';

const room = { ...fixtureRoom, viewer: 'player' as const, profile: { ...fixtureRoom.profile, id: 'p1' } };

beforeEach(() => {
  sessionStorage.clear();
  vi.stubGlobal('ResizeObserver', class { observe() {} disconnect() {} });
  vi.stubGlobal('matchMedia', () => ({ matches: false, addEventListener() {}, removeEventListener() {} }));
  Object.defineProperty(HTMLDialogElement.prototype, 'showModal', { configurable: true, value() { this.setAttribute('open', ''); } });
  Object.defineProperty(HTMLDialogElement.prototype, 'close', { configurable: true, value() { this.removeAttribute('open'); } });
  Object.defineProperty(HTMLElement.prototype, 'scrollIntoView', { configurable: true, value: vi.fn() });
});
afterEach(() => { cleanup(); vi.restoreAllMocks(); vi.unstubAllGlobals(); });

function mount(initial = playerSnapshot()) {
  const store = snapshotStore(initial);
  render(<GameRoom room={room} adapterFactory={() => store.adapter} onLeave={() => {}} onProfile={() => {}} />);
  return store;
}

const identityInformation = (channel: 'setup' | 'ability', actionId?: string) => ({
  id: `epoch:${channel}:${actionId ?? 'deal'}`, channel, messageType: 'identity' as const, sourceRoleId: 'Washerwoman',
  ...(actionId ? { actionId } : {}), round: 1, playerIds: [], roleId: 'Washerwoman', text: '你的身份是洗衣妇',
});

it('deals once when the player watched the preparation room start', () => {
  const store = mount(playerSnapshot({ phase: 'setup', rolesDealt: false, myRole: undefined, gameId: undefined }));
  expect(screen.queryByRole('dialog', { name: '分发身份牌' })).toBeNull();

  act(() => store.replace(playerSnapshot({ phase: 'night', rolesDealt: true, gameId: 'deal-game' })));
  expect(screen.getByRole('dialog', { name: '分发身份牌' })).toBeTruthy();
  expect(screen.getByText('身份牌已送达')).toBeTruthy();

  act(() => store.replace(playerSnapshot({ phase: 'night', rolesDealt: true, gameId: 'deal-game', round: 1 })));
  expect(screen.getByRole('dialog', { name: '分发身份牌' })).toBeTruthy();
});

it('leaves the dealt identity to the animation instead of the old notice', () => {
  const store = mount(playerSnapshot({ phase: 'setup', rolesDealt: false, myRole: undefined, gameId: undefined }));
  act(() => store.replace(playerSnapshot({ phase: 'night', rolesDealt: true, gameId: 'deal-game', nightInformation: [identityInformation('setup')] })));
  expect(screen.queryByRole('dialog', { name: '你的身份变更为：' })).toBeNull();
  expect(screen.getByRole('dialog', { name: '分发身份牌' })).toBeTruthy();
});

it('deals after the connection settles into a watched preparation room', () => {
  const store = mount(playerSnapshot({ phase: 'setup', rolesDealt: false, myRole: undefined, gameId: undefined, network: { connection: 'connecting', busy: false, enabledRoleIds: [] } }));
  act(() => store.replace(playerSnapshot({ phase: 'setup', rolesDealt: false, myRole: undefined, gameId: undefined })));
  act(() => store.replace(playerSnapshot({ phase: 'night', rolesDealt: true, gameId: 'deal-game' })));
  expect(screen.getByRole('dialog', { name: '分发身份牌' })).toBeTruthy();
});

it('still notifies identity changes delivered by abilities', () => {
  mount(playerSnapshot({ phase: 'night', rolesDealt: true, gameId: 'running-game', nightInformation: [identityInformation('setup', 'a1')] }));
  expect(screen.getByRole('dialog', { name: '你的身份变更为：' })).toBeTruthy();
});

it('does not replay the deal when entering a running game directly', () => {
  mount(playerSnapshot({ phase: 'night', rolesDealt: true, gameId: 'running-game' }));
  expect(screen.queryByRole('dialog', { name: '分发身份牌' })).toBeNull();
  expect(screen.queryByText('身份牌已送达')).toBeNull();
});
