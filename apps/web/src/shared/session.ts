import { readActiveRoom, validProfile } from './types';
import type { RoomEntry, UserProfile } from './types';
export const SESSION_KEY = 'ticktale.profile.v3';
export function browserStorage(): Storage | undefined { try { return sessionStorage; } catch { return undefined; } }
export function saveSession(profile: UserProfile) { try { browserStorage()?.setItem(SESSION_KEY, JSON.stringify({ profile })); } catch { /* Cache is optional. */ } }
/** Cache is only a display hint. The Cookie and server authorize every entry. */
export function readSessionProfile(): UserProfile | null {
  try { const saved = JSON.parse(browserStorage()?.getItem(SESSION_KEY) ?? 'null'); return saved && Object.keys(saved).length === 1 && validProfile(saved.profile) ? saved.profile : null; } catch { return null; }
}
export function readAuthorizedRoom(): RoomEntry | null { const profile = readSessionProfile(); const room = readActiveRoom(); return room && profile && room.profile.id === profile.id ? { ...room, profile } : null; }

/** 旧历史条目不能借用当前账号的另一间房。 */
export function routedRoom(): RoomEntry | null {
  if (!location.hash.startsWith('#room/')) return null;
  const room = readAuthorizedRoom();
  return room && location.hash === '#room/' + encodeURIComponent(room.id) ? room : null;
}
