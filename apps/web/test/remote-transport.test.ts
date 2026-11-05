import { afterEach, expect, it, vi } from 'vitest';
import { checkRemoteRoom, createRemoteRoom, remoteLogin } from '../src/features/account/remoteTransport';
import type { RoomEntry } from '../src/shared/types';

afterEach(() => vi.unstubAllGlobals());
const profile = { id: 'demo-traveler', username: 'traveler', displayName: '旅人', createdAt: 1 };
const localProfile = { ...profile, email: '', source: 'remote' as const };
const room = { id: '123456', title: '今夜', status: 'lobby', hostId: profile.id, storytellerId: profile.id, seatCount: 5, memberLimit: 12,
  spectatorVisibility: 'public', version: 0, createdAt: 1, updatedAt: 1, members: [{ accountId: profile.id, displayName: profile.displayName, seat: null, joinedAt: 1 }] };

it('creates the original room entry through authenticated HTTP and never sends a room key or promised viewer', async () => {
  const fetcher = vi.fn(async (path: string, init?: RequestInit) => {
    if (path === '/api/auth/login') return new Response(JSON.stringify({ profile, expiresAt: Date.now() + 60000 }));
    if (path === '/api/auth/me') return new Response(JSON.stringify(profile));
    expect(path).toBe('/api/rooms');
    expect(JSON.parse(String(init?.body))).toEqual({ title: '今夜', seatCount: 5 });
    return new Response(JSON.stringify(room));
  });
  vi.stubGlobal('fetch', fetcher);
  const current = await remoteLogin('traveler');
  expect(current).toMatchObject({ source: 'remote', email: '' });
  expect(await createRemoteRoom(current, '今夜')).toMatchObject({ viewer: 'storyteller', demo: false, id: '123456' });
});

it('reports a misrouted API as a proxy problem instead of a schema error', async () => {
  vi.stubGlobal('fetch', vi.fn(async () => new Response('<!doctype html><div id="root"></div>', { status: 200, headers: { 'Content-Type': 'text/html' } })));
  await expect(remoteLogin('player1')).rejects.toThrow(/非 JSON 响应（HTTP 200，text\/html）/);
});

it('refuses a saved room when the Cookie belongs to another account', async () => {
  vi.stubGlobal('fetch', vi.fn(async () => new Response(JSON.stringify({ ...profile, id: 'demo-player1', username: 'player1' }))));
  const cached: RoomEntry = { id: room.id, title: room.title, viewer: 'storyteller', demo: false, mode: 'created', profile: localProfile };
  await expect(checkRemoteRoom(cached)).rejects.toMatchObject({ status: 401 });
});
