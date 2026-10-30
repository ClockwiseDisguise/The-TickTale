import { afterEach, describe, expect, it, vi } from 'vitest';
import { readActiveRoom } from '../src/shared/types';

afterEach(() => vi.unstubAllGlobals());

function stored(value: unknown) {
  vi.stubGlobal('sessionStorage', { getItem: () => JSON.stringify(value) });
}

const room = {
  id: '314159', title: '午夜钟楼', viewer: 'player', demo: true, mode: 'preview', scenario: 'night',
  profile: { id: 'demo-player', username: 'demo_player', displayName: '旅人', email: 'demo@example.test', createdAt: 1 },
};

describe('active room restoration', () => {
  it('restores a complete labelled demo entry', () => { stored(room); expect(readActiveRoom()).toEqual(room); });
  it('does not treat a stored entry as a real server session', () => { stored({ ...room, demo: false }); expect(readActiveRoom()).toBeNull(); });
  it('retains a labelled remote entry as a cache hint for the server authorization gate', () => {
    const remote = { ...room, demo: false, mode: 'joined', profile: { ...room.profile, source: 'remote', email: '' } };
    stored(remote); expect(readActiveRoom()).toEqual(remote);
  });
  it('rejects a malformed profile instead of crashing the profile screen', () => {
    stored({ ...room, profile: { displayName: '缺少身份' } }); expect(readActiveRoom()).toBeNull();
  });
  it('rejects unknown modes and phase names', () => {
    stored({ ...room, mode: 'admin' }); expect(readActiveRoom()).toBeNull();
    stored({ ...room, scenario: 'unknown' }); expect(readActiveRoom()).toBeNull();
  });
  it('ignores unavailable or corrupted browser storage', () => {
    vi.stubGlobal('sessionStorage', { getItem: () => '{broken' }); expect(readActiveRoom()).toBeNull();
    vi.stubGlobal('sessionStorage', { getItem: () => { throw new Error('storage disabled'); } }); expect(readActiveRoom()).toBeNull();
  });
});
