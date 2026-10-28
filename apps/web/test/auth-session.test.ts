import { afterEach, describe, expect, it, vi } from 'vitest';
import { readAuthorizedRoom, readSessionProfile } from '../src/shared/session';
import { ACTIVE_ROOM_KEY } from '../src/shared/types';

const profile = { id: 'traveler', username: 'traveler', displayName: '旅人', email: 'traveler@example.test', createdAt: 1 };
const room = { id: '314159', title: '钟楼', viewer: 'player', demo: true, mode: 'preview', profile };
function storage(session: unknown, entry: unknown = room) {
  vi.stubGlobal('sessionStorage', { getItem: (key: string) => JSON.stringify(key === ACTIVE_ROOM_KEY ? entry : session) });
}
afterEach(() => vi.unstubAllGlobals());

describe('room authentication restoration', () => {
  it('rejects an expired session even when a room snapshot survives', () => {
    storage({ profile, expiresAt: Date.now() - 1 });
    expect(readAuthorizedRoom()).toBeNull();
    expect(readSessionProfile()).toBeNull();
  });
  it('rejects a room belonging to another logged-in account', () => {
    storage({ profile: { ...profile, id: 'other' }, expiresAt: Date.now() + 60_000 });
    expect(readAuthorizedRoom()).toBeNull();
  });
  it('restores only a valid matching session and uses its latest profile', () => {
    storage({ profile: { ...profile, displayName: '新昵称' }, expiresAt: Date.now() + 60_000 });
    expect(readAuthorizedRoom()?.profile.displayName).toBe('新昵称');
  });
  it('rejects malformed profiles and unavailable browser storage', () => {
    storage({ profile: { displayName: '不完整' }, expiresAt: Date.now() + 60_000 });
    expect(readSessionProfile()).toBeNull();
    vi.stubGlobal('sessionStorage', { getItem: () => { throw new Error('blocked'); } });
    expect(readAuthorizedRoom()).toBeNull();
  });
});
