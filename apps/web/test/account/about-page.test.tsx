// @vitest-environment jsdom
import { afterEach, expect, it, vi } from 'vitest';
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { AccountLobby } from '../../src/app/shell/AccountLobby';
import { profile } from '../fixtures/snapshots';

afterEach(() => { cleanup(); vi.unstubAllGlobals(); vi.restoreAllMocks(); sessionStorage.clear(); });

function stubSession(authenticated: boolean) {
  vi.stubGlobal('fetch', vi.fn(async (url: string) => {
    if (url === '/api/auth/me') {
      return authenticated
        ? new Response(JSON.stringify({ ...profile, avatar: null }))
        : new Response(JSON.stringify({ error: { code: 'unauthenticated', message: '请先登录' } }), { status: 401 });
    }
    if (url === '/api/rooms/mine') return new Response(JSON.stringify({ activeRoom: null }));
    if (url === '/api/friends/pending-count') return new Response(JSON.stringify({ requests: 0, invitations: 0 }));
    throw new Error(`Unexpected request ${url}`);
  }));
}

it('shows the about page to signed-out visitors and returns to the public lobby', async () => {
  history.replaceState({}, '', '#about');
  stubSession(false);
  render(<AccountLobby onEnterRoom={() => {}} />);
  expect(await screen.findByRole('heading', { name: '关于 The TickTale' })).toBeTruthy();
  expect(screen.getByText(/非官方作品/)).toBeTruthy();
  fireEvent.click(screen.getByRole('button', { name: '返回上一页' }));
  expect(location.hash).toBe('#lobby');
});

it('opens the about page from the lobby footer and returns to the lobby', async () => {
  history.replaceState({}, '', '#lobby');
  stubSession(true);
  render(<AccountLobby onEnterRoom={() => {}} />);
  fireEvent.click(await screen.findByRole('button', { name: '关于本站' }));
  expect(location.hash).toBe('#about');
  expect(await screen.findByRole('heading', { name: '关于 The TickTale' })).toBeTruthy();
  fireEvent.click(screen.getByRole('button', { name: '返回上一页' }));
  await waitFor(() => expect(location.hash).toBe('#lobby'));
});
