// @vitest-environment jsdom
import { afterEach, expect, it } from 'vitest';
import { readAuthorizedRoom, readSessionProfile, SESSION_KEY, saveSession } from '../../src/shared/session';
import { ACTIVE_ROOM_KEY, readActiveRoom } from '../../src/shared/types';
import { profile, room } from '../fixtures/snapshots';
afterEach(()=>sessionStorage.clear());
it('accepts only the canonical cache shape and never grants authority from an old TTL',()=>{saveSession(profile);expect(readSessionProfile()).toEqual(profile);sessionStorage.setItem(SESSION_KEY,JSON.stringify({profile,expiresAt:Date.now()+1000}));expect(readSessionProfile()).toBeNull();});
it('rejects malformed and old source-discriminated records',()=>{for(const data of ['{',JSON.stringify({profile:{...profile,source:'remote'}}),JSON.stringify({profile:{...profile,createdAt:null}})]){sessionStorage.setItem(SESSION_KEY,data);expect(readSessionProfile()).toBeNull();}});

it('rejects old demo room shape and mismatched cached identities', () => {
  sessionStorage.setItem(ACTIVE_ROOM_KEY, JSON.stringify({ ...room, demo: true, mode: 'preview' }));
  expect(readActiveRoom()).toBeNull();
  sessionStorage.setItem(ACTIVE_ROOM_KEY, JSON.stringify(room));
  saveSession({ ...profile, id: 'other' });
  expect(readAuthorizedRoom()).toBeNull();
  saveSession(profile);
  expect(readAuthorizedRoom()).toEqual(room);
});
