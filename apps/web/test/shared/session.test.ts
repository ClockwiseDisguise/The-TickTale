// @vitest-environment jsdom
import { afterEach, expect, it } from 'vitest';
import { readSessionProfile, SESSION_KEY, saveSession } from '../../src/shared/session';
import { profile } from '../fixtures/snapshots';
afterEach(()=>sessionStorage.clear());
it('accepts only the canonical cache shape and never grants authority from an old TTL',()=>{saveSession(profile);expect(readSessionProfile()).toEqual(profile);sessionStorage.setItem(SESSION_KEY,JSON.stringify({profile,expiresAt:Date.now()+1000}));expect(readSessionProfile()).toBeNull();});
it('rejects malformed and old source-discriminated records',()=>{for(const data of ['{',JSON.stringify({profile:{...profile,source:'remote'}}),JSON.stringify({profile:{...profile,createdAt:null}})]){sessionStorage.setItem(SESSION_KEY,data);expect(readSessionProfile()).toBeNull();}});
