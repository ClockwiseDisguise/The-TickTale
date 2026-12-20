// @vitest-environment jsdom
import { afterEach, expect, it, vi } from 'vitest';
import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import { AccountLobby } from '../../src/app/shell/AccountLobby';
import { profile } from '../fixtures/snapshots';

afterEach(() => { cleanup(); vi.unstubAllGlobals(); vi.restoreAllMocks(); sessionStorage.clear(); });
it('opens the storyteller assistant directly without an AI mode selection', async () => {
  history.replaceState({}, '', '#lobby');
  vi.spyOn(window, 'scrollTo').mockImplementation(() => {});
  vi.stubGlobal('fetch', async (url: string) => {
    if (url === '/api/auth/me') return new Response(JSON.stringify({ ...profile, avatar: null }));
    if (url === '/api/rooms/mine') return new Response(JSON.stringify({ activeRoom: null }));
    if (url === '/api/friends/pending-count') return new Response(JSON.stringify({ requests: 0, invitations: 0 }));
    throw new Error(`Unexpected request ${url}`);
  });
  const enter = vi.fn();
  render(<AccountLobby onEnterRoom={() => {}} onEnterSinglePlayer={enter} />);
  fireEvent.click(await screen.findByRole('tab', { name: '电子魔典' }));
  fireEvent.click(await screen.findByRole('button', { name: /打开电子魔典/ }));
  expect(enter).toHaveBeenCalledOnce();
  expect(enter).toHaveBeenCalledWith('live-storytelling');
  expect(screen.queryByRole('heading', { name: '选择模拟方式' })).toBeNull();
  expect(screen.queryByRole('button', { name: 'AI说书' })).toBeNull();
});
