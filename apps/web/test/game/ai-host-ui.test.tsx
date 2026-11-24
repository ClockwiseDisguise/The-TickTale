// @vitest-environment jsdom
import { afterEach, expect, it, vi } from 'vitest';
import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import { PublicSetupPanel } from '../../src/features/game/preparation/PublicSetupPanel';
import { playerSnapshot } from '../fixtures/snapshots';

afterEach(cleanup);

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
