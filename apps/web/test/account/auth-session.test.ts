// @vitest-environment jsdom
import { afterEach, expect, it } from 'vitest';
import { ACTIVE_ROOM_KEY, readActiveRoom } from '../../src/shared/types';
import { readAuthorizedRoom, saveSession } from '../../src/shared/session';
import { room, profile } from '../fixtures/snapshots';
afterEach(()=>sessionStorage.clear());
it('rejects old demo room shape and mismatched cached identities',()=>{sessionStorage.setItem(ACTIVE_ROOM_KEY,JSON.stringify({...room,demo:true,mode:'preview'}));expect(readActiveRoom()).toBeNull();sessionStorage.setItem(ACTIVE_ROOM_KEY,JSON.stringify(room));saveSession({...profile,id:'other'});expect(readAuthorizedRoom()).toBeNull();saveSession(profile);expect(readAuthorizedRoom()).toEqual(room);});
