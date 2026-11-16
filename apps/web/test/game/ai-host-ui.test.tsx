// @vitest-environment jsdom
import { afterEach, expect, it, vi } from 'vitest';
import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import { StorytellerChoice } from '../../src/features/game/preparation/StorytellerChoice';
import { PublicSetupPanel } from '../../src/features/game/preparation/PublicSetupPanel';
import { playerSnapshot } from '../fixtures/snapshots';

afterEach(cleanup);

it('offers hosting choices to the room owner while other members wait', () => {
  const send = vi.fn(() => true);
  const state = playerSnapshot({ phase: 'setup', storytellerKind: 'pending', isRoomHost: true });
  const { rerender } = render(<StorytellerChoice snapshot={state} send={send} />);
  fireEvent.click(screen.getByRole('button', { name: '使用 AI 说书人' }));
  expect(send).toHaveBeenCalledWith({ type: 'chooseStoryteller', key: 'ai' });
  rerender(<StorytellerChoice snapshot={{ ...state, isRoomHost: false }} send={send} />);
  expect(screen.getByRole('heading', { name: '等待房主选择说书人' })).toBeTruthy();
  expect(screen.queryByRole('button', { name: '使用 AI 说书人' })).toBeNull();
});

it('exposes public preparation and retry to a player host without role-assignment controls', () => {
  const send = vi.fn(() => true);
  const state = playerSnapshot({ phase: 'setup', rolesDealt: false, storytellerKind: 'ai', isRoomHost: true, canStartGame: true });
  const { rerender } = render(<PublicSetupPanel snapshot={state} send={send} />);
  fireEvent.click(screen.getByRole('button', { name: '开始对局' }));
  expect(send).toHaveBeenLastCalledWith({ type: 'distribute' });
  expect(screen.queryByText('预设角色')).toBeNull();
  rerender(<PublicSetupPanel snapshot={{ ...state, phase: 'night', rolesDealt: true, storytellerControl: { mode: 'automated', status: 'failed', version: 1, available: true } }} send={send} />);
  expect(screen.queryByRole('button', { name: '开始对局' })).toBeNull();
  fireEvent.click(screen.getByRole('button', { name: '重试 AI 主持' }));
  expect(send).toHaveBeenLastCalledWith({ type: 'retryStoryteller' });
  rerender(<PublicSetupPanel snapshot={{ ...state, isRoomHost: false }} send={send} />);
  expect(screen.queryByRole('button', { name: '开始对局' })).toBeNull();
});
