// @vitest-environment jsdom
import { afterEach, expect, it, vi } from 'vitest';
import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import { AccountLobby } from '../../src/app/shell/AccountLobby';
import { profile } from '../fixtures/snapshots';

afterEach(() => { cleanup(); vi.unstubAllGlobals(); vi.restoreAllMocks(); sessionStorage.clear(); });
it('branches from the lobby into two simulation modes before creating a simulation', async () => {
  history.replaceState({}, '', '#lobby');
  vi.spyOn(window, 'scrollTo').mockImplementation(() => {});
  vi.stubGlobal('fetch', async (url: string) => {
    if (url === '/api/auth/me') return new Response(JSON.stringify({ ...profile, avatar: null }));
    if (url === '/api/rooms/mine') return new Response(JSON.stringify({ activeRoom: null }));
    if (url === '/api/friends/pending-count') return new Response(JSON.stringify({ requests: 0, invitations: 0 }));
    throw new Error(`Unexpected request ${url}`);
  });
  const modes: string[] = [];
  render(<AccountLobby onEnterRoom={() => {}} onEnterSinglePlayer={mode => modes.push(mode)} />);
  fireEvent.click(await screen.findByRole('tab', { name: '拟想对决' }));
  fireEvent.click(await screen.findByRole('button', { name: /单人模拟/ }));
  expect(modes).toEqual([]);
  expect(location.hash).toBe('#simulation-modes');
  expect(screen.getByRole('heading', { name: '选择模拟方式' })).toBeTruthy();
  fireEvent.click(screen.getByRole('button', { name: 'AI说书' }));
  expect(modes).toEqual(['ai-storyteller']);
  fireEvent.click(screen.getByRole('button', { name: '自由模拟' }));
  expect(modes).toEqual(['ai-storyteller', 'manual']);
  fireEvent.click(screen.getByRole('button', { name: '返回大厅' }));
  expect(location.hash).toBe('#lobby');
});
