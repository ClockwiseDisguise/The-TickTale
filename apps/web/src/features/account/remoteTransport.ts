import { liveAccountProfileSchema, liveLoginResponseSchema, liveRoomViewSchema, type LiveAccountProfileDto, type LiveRoomViewDto } from '@ticktale/protocol';
import type { RoomEntry, UserProfile } from '../../shared/types';
import { http, HttpFailure } from '../live/client';
import { FlowError } from './demoTransport';

export const REMOTE_DEMO_PASSWORD = 'Ticktale2026';
export const REMOTE_DEMO_ACCOUNTS = [
  { username: 'traveler', label: '旅人 · 说书人' },
  ...Array.from({ length: 5 }, (_, index) => ({ username: `player${index + 1}`, label: `玩家 ${index + 1}` })),
];
const BROWSER_KEY = 'ticktale.browser.v1';

/** 同一浏览器标签页共享；登录时用于区分“另一台设备”和“新开一个标签页”。 */
function browserScopedId(): string | undefined {
  try {
    if (typeof localStorage === 'undefined') return undefined;
    const saved = localStorage.getItem(BROWSER_KEY);
    if (saved && /^[A-Za-z0-9_-]{16,128}$/.test(saved)) return saved;
    const created = typeof crypto.randomUUID === 'function'
      ? crypto.randomUUID().replaceAll('-', '')
      : Array.from(crypto.getRandomValues(new Uint8Array(16)), byte => byte.toString(16).padStart(2, '0')).join('');
    localStorage.setItem(BROWSER_KEY, created);
    return created;
  } catch { return undefined; }
}

export function remoteProfile(profile: LiveAccountProfileDto): UserProfile {
  return {
    id: profile.id, username: profile.username, displayName: profile.displayName,
    email: profile.email, avatar: profile.avatar ?? undefined, createdAt: profile.createdAt, source: 'remote',
  };
}
export async function remoteCurrentProfile(): Promise<UserProfile> {
  return remoteProfile(liveAccountProfileSchema.parse(await http('/auth/me')));
}
export async function remoteUpdateProfile(profile: UserProfile, patch: { displayName?: string; avatar?: string }): Promise<UserProfile> {
  const updated = patch.avatar === undefined
    ? await http('/accounts/me', { displayName: patch.displayName }, 'PATCH')
    : await http('/accounts/me/avatar', { avatar: patch.avatar });
  const next = remoteProfile(liveAccountProfileSchema.parse(updated));
  if (next.id !== profile.id) throw new HttpFailure('登录账号已变化，请重新登录', 401);
  return next;
}
export async function remoteLogin(username: string, password = REMOTE_DEMO_PASSWORD): Promise<UserProfile> {
  const browserId = browserScopedId();
  const grant = liveLoginResponseSchema.parse(await http('/auth/login', {
    username: username.trim(), password, ...(browserId ? { browserId } : {}),
  }));
  return remoteProfile(grant.profile);
}
export async function remoteRegister(input: { username: string; email: string; displayName: string; password: string }): Promise<UserProfile> {
  liveAccountProfileSchema.parse(await http('/auth/register', input));
  return remoteLogin(input.username, input.password);
}
export async function remoteLogout(): Promise<void> { await http('/auth/logout', {}); }

function roomEntry(room: LiveRoomViewDto, profile: UserProfile, mode: 'created' | 'joined'): RoomEntry {
  const member = room.members.find(candidate => candidate.accountId === profile.id);
  if (!member || room.status === 'closed') throw new FlowError('room-closed', '房间已关闭，或你已不在房间中');
  const viewer = room.storytellerId === profile.id ? 'storyteller' : member.seat === null ? 'spectator' : 'player';
  return { id: room.id, title: room.title, viewer, profile, demo: false, mode, scenario: 'setup' };
}
async function authenticatedProfile(profile: UserProfile): Promise<UserProfile> {
  const current = await remoteCurrentProfile();
  if (current.id !== profile.id) throw new HttpFailure('登录账号已变化，请重新登录', 401);
  return current;
}
export async function createRemoteRoom(profile: UserProfile, title: string): Promise<RoomEntry> {
  const current = await authenticatedProfile(profile);
  return roomEntry(liveRoomViewSchema.parse(await http('/rooms', { title, seatCount: 5 })), current, 'created');
}
export async function joinRemoteRoom(profile: UserProfile, code: string): Promise<RoomEntry> {
  const current = await authenticatedProfile(profile);
  return roomEntry(liveRoomViewSchema.parse(await http(`/rooms/${encodeURIComponent(code.trim())}/join`, {})), current, 'joined');
}
/** Cached room/profile fields are UI hints. Cookie and room membership authorize entry. */
export async function checkRemoteRoom(room: RoomEntry): Promise<RoomEntry> {
  const current = await authenticatedProfile(room.profile);
  return roomEntry(liveRoomViewSchema.parse(await http(`/rooms/${encodeURIComponent(room.id)}`)), current, room.mode === 'created' ? 'created' : 'joined');
}
