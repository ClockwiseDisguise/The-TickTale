// @vitest-environment jsdom
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import { PublicSetupPanel } from '../../src/features/game/preparation/PublicSetupPanel';
import { ROLES } from '../../src/shared/roles/catalog';
import { playerSnapshot } from '../fixtures/snapshots';
import { mockDialogMethods } from '../fixtures/dialog';

beforeEach(mockDialogMethods);
beforeEach(() => { vi.stubGlobal('fetch', vi.fn(async () => new Response(JSON.stringify({ items: [] }), { status: 200 }))); });
afterEach(() => { cleanup(); vi.unstubAllGlobals(); });

it('uses unified script cards for the three base scripts even when Balloonist is enabled', () => {
  const send = vi.fn(() => true);
  const state = playerSnapshot({ phase: 'setup', rolesDealt: false, storytellerKind: 'ai', isRoomHost: true });
  state.network.enabledRoleIds = ROLES.map(role => role.id);
  render(<PublicSetupPanel snapshot={state} send={send} />);
  fireEvent.click(screen.getByRole('button', { name: '选择剧本' }));
  fireEvent.click(screen.getByRole('button', { name: '常用', expanded: false }));
  expect(screen.getByRole('button', { name: /暗流涌动/ })).toBeTruthy();
  expect(screen.getByRole('button', { name: /黯月初升/ })).toBeTruthy();
  const snv = screen.getByRole('button', { name: /梦殒春宵/ });
  fireEvent.click(snv);
  expect(send).toHaveBeenCalledWith({ type: 'script', script: expect.objectContaining({ id: 'snv', name: '梦殒春宵', minPlayers: 5, maxPlayers: 15 }) });
});

it('exposes public preparation and retry to a player host without role-assignment controls', () => {
  const send = vi.fn(() => true);
  const state = playerSnapshot({ phase: 'setup', rolesDealt: false, storytellerKind: 'ai', isRoomHost: true, canStartGame: true });
  const { rerender } = render(<PublicSetupPanel snapshot={state} send={send} />);
  fireEvent.click(screen.getByRole('button', { name: '开始对局' }));
  expect(send).toHaveBeenLastCalledWith({ type: 'distribute' });
  expect(screen.queryByText('预设角色')).toBeNull();
  expect(screen.queryByRole('button', { name: '收回说书人，由我主持' })).toBeNull();
  rerender(<PublicSetupPanel snapshot={{ ...state, phase: 'night', rolesDealt: true, storytellerControl: { mode: 'automated', status: 'failed', version: 1, available: true } }} send={send} />);
  expect(screen.queryByRole('button', { name: '开始对局' })).toBeNull();
  fireEvent.click(screen.getByRole('button', { name: '重试 AI 主持' }));
  expect(send).toHaveBeenLastCalledWith({ type: 'retryStoryteller' });
  rerender(<PublicSetupPanel snapshot={{ ...state, isRoomHost: false }} send={send} />);
  expect(screen.queryByRole('button', { name: '开始对局' })).toBeNull();
});

it('uses unified seat count control with human seat floor and local confirmation', () => {
  const send = vi.fn(() => true);
  const state = playerSnapshot({ phase: 'setup', rolesDealt: false, storytellerKind: 'ai', isRoomHost: true });
  render(<PublicSetupPanel snapshot={state} send={send} />);
  const input = screen.getByRole('spinbutton', { name: '座位人数' }) as HTMLInputElement;
  expect(input.min).toBe('7');
  fireEvent.change(input, { target: { value: '9' } });
  expect(send).not.toHaveBeenCalled();
  fireEvent.click(screen.getByRole('button', { name: '确认座位人数' }));
  expect(send).toHaveBeenCalledWith({ type: 'setSeatCount', value: 9 });
});
