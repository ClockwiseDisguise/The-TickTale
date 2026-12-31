import { afterEach, expect, it, vi } from 'vitest';
import { checkRemoteRoom, createRemoteRoom } from '../../src/features/lobby/roomsApi';
import { remoteLogin, remotePlayerProfile, remoteUpdateProfile } from '../../src/features/account/remoteTransport';
import { remoteProfile } from '../../src/shared/sessionApi';
import { validProfile } from '../../src/shared/types';
import type { RoomEntry } from '../../src/shared/types';

afterEach(() => vi.unstubAllGlobals());
const profile = { id: 'demo-traveler', username: 'traveler', email: 'traveler@demo.invalid', displayName: '旅人', avatar: null, avatarFrameId: null, bubbleThemeId: null, cardBackId: null, createdAt: 1, recordsVisibility: 'public' as const, tutorialSeen: true as const, role: 'user' as const };
const localProfile = { ...profile, avatar: undefined, avatarFrameId: undefined, bubbleThemeId: undefined, cardBackId: undefined };
const room = { id: '123456', title: '今夜', status: 'lobby', hostId: profile.id, storyteller: { kind: 'human', accountId: profile.id }, seatCount: 5, memberLimit: 12,
  spectatorVisibility: 'public', version: 0, createdAt: 1, updatedAt: 1, members: [{ accountId: profile.id, displayName: profile.displayName, seat: null, joinedAt: 1 }] };
const png = 'data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==';
const avatarUrl = '/api/avatars/demo-traveler/0123456789abcdef.png';

it('reads room membership without waiting for the profile round trip', async () => {
  let release!: (response: Response) => void;
  const profileResponse = new Promise<Response>(resolve => { release = resolve; });
  const fetcher = vi.fn((path: string) => path === '/api/auth/me' ? profileResponse : Promise.resolve(new Response(JSON.stringify(room))));
  vi.stubGlobal('fetch', fetcher);
  const checked = checkRemoteRoom({ id: room.id, title: room.title, viewer: 'storyteller', mode: 'created', profile: localProfile });
  const paths = fetcher.mock.calls.map(([path]) => path);
  release(new Response(JSON.stringify(profile)));
  expect(await checked).toMatchObject({ id: room.id, viewer: 'storyteller' });
  expect(paths).toEqual(['/api/auth/me', '/api/rooms/123456']);
});

it('creates the original room entry through authenticated HTTP and sends the room key and explicit captcha credentials', async () => {
  const fetcher = vi.fn(async (path: string, init?: RequestInit) => {
    if (path === '/api/auth/login') { expect(JSON.parse(String(init?.body))).toMatchObject({ username: 'traveler', password: 'my explicit password', captchaId: 'challenge-1', captcha: 'ABCD' }); return new Response(JSON.stringify({ profile, expiresAt: Date.now() + 60000 })); }
    if (path === '/api/auth/me') return new Response(JSON.stringify(profile));
    expect(path).toBe('/api/rooms');
    expect(JSON.parse(String(init?.body))).toEqual({ title: '今夜', roomKey: 'secret42' });
    return new Response(JSON.stringify(room));
  });
  vi.stubGlobal('fetch', fetcher);
  const current = await remoteLogin('traveler', 'my explicit password', 'challenge-1', 'ABCD');
  expect(current).toMatchObject({ email: 'traveler@demo.invalid' });
  expect(await createRemoteRoom(current, '今夜', 'secret42')).toMatchObject({ viewer: 'storyteller', id: '123456' });
});

it('reports a misrouted API as a proxy problem instead of a schema error', async () => {
  vi.stubGlobal('fetch', vi.fn(async () => new Response('<!doctype html><div id="root"></div>', { status: 200, headers: { 'Content-Type': 'text/html' } })));
  await expect(remoteLogin('player1', 'password', 'captcha', 'ABCD')).rejects.toThrow(/服务响应异常（HTTP 200）/);
});

it('carries the role through profile mapping and still accepts legacy caches without one', () => {
  expect(remoteProfile(profile)).toMatchObject({ role: 'user' });
  const legacy = { id: profile.id, username: profile.username, displayName: profile.displayName, email: profile.email, createdAt: 1 };
  expect(validProfile(legacy)).toBe(true);
  expect(validProfile({ ...legacy, role: 'admin' })).toBe(true);
  expect(validProfile({ ...legacy, role: 'owner' })).toBe(false);
  expect(validProfile({ ...legacy, avatarFrameId: 'frame_one' })).toBe(true);
  expect(validProfile({ ...legacy, avatarFrameId: 7 })).toBe(false);
  expect(validProfile({ ...legacy, bubbleThemeId: 'bubble_one' })).toBe(true);
  expect(validProfile({ ...legacy, bubbleThemeId: 7 })).toBe(false);
  expect(validProfile({ ...legacy, cardBackId: 'back_one' })).toBe(true);
  expect(validProfile({ ...legacy, cardBackId: 7 })).toBe(false);
  expect(validProfile({ ...legacy, loadingAnimation: 'random' })).toBe(true);
  expect(validProfile({ ...legacy, loadingAnimation: 'unknown' })).toBe(false);
});

it('refuses a saved room when the Cookie belongs to another account', async () => {
  vi.stubGlobal('fetch', vi.fn(async () => new Response(JSON.stringify({ ...profile, id: 'demo-player1', username: 'player1' }))));
  const cached: RoomEntry = { id: room.id, title: room.title, viewer: 'storyteller', mode: 'created', profile: localProfile };
  await expect(checkRemoteRoom(cached)).rejects.toMatchObject({ status: 401 });
});

it('writes nickname and appearance through the authenticated account endpoints', async () => {
  const fetcher = vi.fn(async (path: string, init?: RequestInit) => {
    if (path === '/api/accounts/me') {
      expect(init?.method).toBe('PATCH');
      expect(JSON.parse(String(init?.body))).toEqual({ displayName: '新名字' });
      return new Response(JSON.stringify({ ...profile, displayName: '新名字' }));
    }
    if (path === '/api/accounts/me/avatar') {
      expect(init?.method).toBe('POST');
      expect(JSON.parse(String(init?.body))).toEqual({ avatar: png });
      return new Response(JSON.stringify({ ...profile, avatar: avatarUrl }));
    }
    if (path === '/api/accounts/me/avatar-frame') {
      expect(init?.method).toBe('PATCH');
      expect(JSON.parse(String(init?.body))).toEqual({ avatarFrameId: 'frame_one' });
      return new Response(JSON.stringify({ ...profile, avatarFrameId: 'frame_one' }));
    }
    if (path === '/api/accounts/me/bubble-theme') {
      expect(init?.method).toBe('PATCH');
      const body = JSON.parse(String(init?.body)) as { bubbleThemeId: string | null };
      return new Response(JSON.stringify({ ...profile, bubbleThemeId: body.bubbleThemeId }));
    }
    if (path === '/api/accounts/me/card-back') {
      expect(init?.method).toBe('PATCH');
      const body = JSON.parse(String(init?.body)) as { cardBackId: string | null };
      return new Response(JSON.stringify({ ...profile, cardBackId: body.cardBackId }));
    }
    if (path === '/api/accounts/me/loading-animation') {
      expect(init?.method).toBe('PATCH');
      expect(JSON.parse(String(init?.body))).toEqual({ loadingAnimation: 'random' });
      return Response.json({ ...profile, loadingAnimation: 'random' });
    }
    throw new Error(`Unexpected endpoint ${path}`);
  });
  vi.stubGlobal('fetch', fetcher);
  expect(await remoteUpdateProfile(localProfile, { displayName: '新名字' })).toMatchObject({ displayName: '新名字', email: 'traveler@demo.invalid' });
  expect(await remoteUpdateProfile(localProfile, { avatar: png })).toMatchObject({ avatar: avatarUrl });
  expect(await remoteUpdateProfile(localProfile, { avatarFrameId: 'frame_one' })).toMatchObject({ avatarFrameId: 'frame_one' });
  expect(await remoteUpdateProfile(localProfile, { bubbleThemeId: 'bubble_one' })).toMatchObject({ bubbleThemeId: 'bubble_one' });
  expect((await remoteUpdateProfile(localProfile, { bubbleThemeId: null })).bubbleThemeId).toBeUndefined();
  expect(await remoteUpdateProfile(localProfile, { cardBackId: 'back_dusk' })).toMatchObject({ cardBackId: 'back_dusk' });
  expect((await remoteUpdateProfile(localProfile, { cardBackId: null })).cardBackId).toBeUndefined();
  expect(await remoteUpdateProfile(localProfile, { loadingAnimation: 'random' })).toMatchObject({ loadingAnimation: 'random' });
});

it('loads another player profile and toggles the visibility of your own', async () => {
  const publicProfile = { id: 'player-9', username: 'player9', displayName: '玩家九', avatar: null, createdAt: 1 };
  const fetcher = vi.fn(async (path: string, init?: RequestInit) => {
    if (path === '/api/accounts/player-9/profile') {
      expect(init?.method).toBe('GET');
      return new Response(JSON.stringify({ visible: true, recordsHidden: false, profile: publicProfile }));
    }
    if (path === '/api/accounts/private-player/profile') {
      return new Response(JSON.stringify({
        visible: true,
        recordsHidden: true,
        profile: { ...publicProfile, id: 'private-player', username: 'private9', displayName: '玩家密' },
      }));
    }
    if (path === '/api/accounts/missing-player/profile') {
      return new Response(JSON.stringify({ visible: false }));
    }
    if (path === '/api/accounts/me/records-visibility') {
      expect(init?.method).toBe('PATCH');
      expect(JSON.parse(String(init?.body))).toEqual({ recordsVisibility: 'private' });
      return new Response(JSON.stringify({ ...profile, recordsVisibility: 'private' }));
    }
    throw new Error(`Unexpected endpoint ${path}`);
  });
  vi.stubGlobal('fetch', fetcher);
  expect(await remotePlayerProfile('player-9')).toEqual({
    profile: { id: 'player-9', username: 'player9', displayName: '玩家九', avatar: undefined, createdAt: 1 },
    recordsHidden: false,
  });
  expect(await remotePlayerProfile('private-player')).toMatchObject({
    recordsHidden: true, profile: { id: 'private-player', displayName: '玩家密' },
  });
  expect(await remotePlayerProfile('missing-player')).toBeNull();
  expect(await remoteUpdateProfile(localProfile, { recordsVisibility: 'private' })).toMatchObject({ recordsVisibility: 'private' });
});
