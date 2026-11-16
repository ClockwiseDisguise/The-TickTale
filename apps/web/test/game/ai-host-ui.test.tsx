// @vitest-environment jsdom
import { afterEach, expect, it, vi } from 'vitest';
import { cleanup, fireEvent, render, screen, within } from '@testing-library/react';
import { StorytellerChoice } from '../../src/features/game/preparation/StorytellerChoice';
import { PublicSetupPanel } from '../../src/features/game/preparation/PublicSetupPanel';
import { playerSnapshot } from '../fixtures/snapshots';

afterEach(cleanup);

it('offers hosting choices to the room owner while other members wait', () => {
  const send = vi.fn(() => true);
  const state = playerSnapshot({ phase: 'setup', storytellerKind: 'pending', isRoomHost: true });
  const { rerender } = render(<StorytellerChoice snapshot={state} send={send} />);
  const steps = screen.getByRole('list', { name: '建房进度' });
  expect(within(steps).getAllByRole('listitem')).toHaveLength(4);
  expect(within(steps).getByText('选择说书人').closest('li')?.getAttribute('aria-current')).toBe('step');
  fireEvent.click(screen.getByRole('button', { name: '我来说书' }));
  expect(send).toHaveBeenCalledWith({ type: 'chooseStoryteller', key: 'human' });
  fireEvent.click(screen.getByRole('button', { name: '使用 AI 说书人' }));
  expect(send).toHaveBeenCalledWith({ type: 'chooseStoryteller', key: 'ai' });
  rerender(<StorytellerChoice snapshot={{ ...state, isRoomHost: false }} send={send} />);
  expect(screen.getByRole('heading', { name: '等待房主选择说书人' })).toBeTruthy();
  expect(screen.queryByRole('button', { name: '使用 AI 说书人' })).toBeNull();
  expect(screen.queryByRole('list', { name: '建房进度' })).toBeNull();
});

it('keeps both storyteller choices disabled during a pending request or disconnection', () => {
  const send = vi.fn(() => true);
  const state = playerSnapshot({ phase: 'setup', storytellerKind: 'pending', isRoomHost: true });
  const { rerender } = render(<StorytellerChoice snapshot={{ ...state, network: { ...state.network, busy: true } }} send={send} />);
  fireEvent.click(screen.getByRole('button', { name: '我来说书' }));
  fireEvent.click(screen.getByRole('button', { name: '使用 AI 说书人' }));
  expect(send).not.toHaveBeenCalled();
  rerender(<StorytellerChoice snapshot={{ ...state, network: { ...state.network, connection: 'disconnected' } }} send={send} />);
  fireEvent.click(screen.getByRole('button', { name: '使用 AI 说书人' }));
  expect(send).not.toHaveBeenCalled();
});

it('exposes public preparation and retry to a player host without role-assignment controls', () => {
  const send = vi.fn(() => true);
  const confirm = vi.fn((_title: string, _body: string, action: () => void) => action());
  const state = playerSnapshot({ phase: 'setup', rolesDealt: false, storytellerKind: 'ai', isRoomHost: true, canStartGame: true });
  const { rerender } = render(<PublicSetupPanel snapshot={state} send={send} confirm={confirm} />);
  fireEvent.click(screen.getByRole('button', { name: '开始对局' }));
  expect(send).toHaveBeenLastCalledWith({ type: 'distribute' });
  expect(screen.queryByText('预设角色')).toBeNull();
  rerender(<PublicSetupPanel snapshot={{ ...state, phase: 'night', rolesDealt: true, storytellerControl: { mode: 'automated', status: 'failed', version: 1, available: true } }} send={send} confirm={confirm} />);
  expect(screen.queryByRole('button', { name: '开始对局' })).toBeNull();
  fireEvent.click(screen.getByRole('button', { name: '重试 AI 主持' }));
  expect(send).toHaveBeenLastCalledWith({ type: 'retryStoryteller' });
  rerender(<PublicSetupPanel snapshot={{ ...state, isRoomHost: false }} send={send} confirm={confirm} />);
  expect(screen.queryByRole('button', { name: '开始对局' })).toBeNull();
});
