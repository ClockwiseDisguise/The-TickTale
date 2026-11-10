import {
  accountProfileSchema, activeRoomResponseSchema, inspectRegistrationInvitationResponseSchema, loginResponseSchema, publicAccountProfileResponseSchema,
  roomViewSchema, type AccountProfileDto, type PublicAccountProfileDto, type RegistrationMode, type RoomViewDto,
} from '@ticktale/protocol';
import type { PublicPlayerProfile, PublicUserProfile, RecordsVisibility, RoomEntry, UserProfile } from '../../shared/types';
import { http, HttpFailure } from '../../shared/network';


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

export function remoteProfile(profile: AccountProfileDto): UserProfile {
  return {
    id: profile.id, username: profile.username, displayName: profile.displayName,
    email: profile.email, avatar: profile.avatar ?? undefined, createdAt: profile.createdAt,
    recordsVisibility: profile.recordsVisibility, role: profile.role,
  };
}
function publicProfile(profile: PublicAccountProfileDto): PublicUserProfile {
  return {
    id: profile.id, username: profile.username, displayName: profile.displayName,
    avatar: profile.avatar ?? undefined, createdAt: profile.createdAt,
  };
}
/** 返回 null 表示账号不存在或不可用；recordsHidden 只影响对局记录，基本信息照常展示。 */
export async function remotePlayerProfile(accountId: string): Promise<PublicPlayerProfile | null> {
  const result = publicAccountProfileResponseSchema.parse(
    await http(`/accounts/${encodeURIComponent(accountId)}/profile`, undefined, 'GET'),
  );
  return result.visible ? { profile: publicProfile(result.profile), recordsHidden: result.recordsHidden } : null;
}
export async function remoteCurrentProfile(silent = false): Promise<UserProfile> {
  return remoteProfile(accountProfileSchema.parse(await http('/auth/me', undefined, 'GET', !silent)));
}
export async function remoteUpdateProfile(profile: UserProfile, patch: { displayName?: string; avatar?: string; recordsVisibility?: RecordsVisibility }): Promise<UserProfile> {
  const updated = patch.avatar !== undefined
    ? await http('/accounts/me/avatar', { avatar: patch.avatar })
    : patch.displayName !== undefined
      ? await http('/accounts/me', { displayName: patch.displayName }, 'PATCH')
      : await http('/accounts/me/records-visibility', { recordsVisibility: patch.recordsVisibility }, 'PATCH');
  const next = remoteProfile(accountProfileSchema.parse(updated));
  if (next.id !== profile.id) throw new HttpFailure('登录账号已变化，请重新登录', 401);
  return next;
}
export async function remoteLogin(username: string, password: string, captchaId: string, captcha: string): Promise<UserProfile> {
  const browserId = browserScopedId();
  const grant = loginResponseSchema.parse(await http('/auth/login', {
    username: username.trim(), password, captchaId, captcha, ...(browserId ? { browserId } : {}),
  }));
  return remoteProfile(grant.profile);
}
export async function remoteRegister(input: { username: string; email: string; displayName: string; password: string; captchaId: string; captcha: string; invitationCode?: string; invitationToken?: string }): Promise<UserProfile> {
  return remoteProfile(accountProfileSchema.parse(await http('/auth/register', input)));
}
export async function inspectRegistrationInvitation(token: string) {
  // This is a public endpoint: an inspection failure must not invalidate a session.
  return inspectRegistrationInvitationResponseSchema.parse(await http('/auth/registration-invitations/inspect', { token }, 'POST', false));
}
export async function remoteLogout(): Promise<void> { await http('/auth/logout', {}); }

function roomEntry(room: RoomViewDto, profile: UserProfile, mode: 'created' | 'joined'): RoomEntry {
  const member = room.members.find(candidate => candidate.accountId === profile.id);
  if (!member) throw new HttpFailure('你已不在房间中', 403, 'not-member');
  const viewer = room.storytellerId === profile.id ? 'storyteller' : member.seat === null ? 'spectator' : 'player';
  return { id: room.id, title: room.title, viewer, profile, mode };
}
async function authenticatedProfile(profile: UserProfile): Promise<UserProfile> {
  const current = await remoteCurrentProfile();
  if (current.id !== profile.id) throw new HttpFailure('登录账号已变化，请重新登录', 401);
  return current;
}
export async function createRemoteRoom(profile: UserProfile, title: string, roomKey: string): Promise<RoomEntry> {
  const current = await authenticatedProfile(profile);
  return roomEntry(roomViewSchema.parse(await http('/rooms', { title, roomKey })), current, 'created');
}
export async function joinRemoteRoom(profile: UserProfile, code: string, roomKey: string): Promise<RoomEntry> {
  const current = await authenticatedProfile(profile);
  return roomEntry(roomViewSchema.parse(await http(`/rooms/${encodeURIComponent(code.trim())}/join`, { roomKey })), current, 'joined');
}
/** 服务端当前账号所在的未结束房间；跨设备时无需本地缓存也能恢复入口。 */
export async function remoteActiveRoom(profile: UserProfile): Promise<RoomEntry | null> {
  const current = await authenticatedProfile(profile);
  const { activeRoom: room } = activeRoomResponseSchema.parse(await http('/rooms/mine', undefined, 'GET'));
  return room ? roomEntry(room, current, room.hostId === current.id ? 'created' : 'joined') : null;
}
/** Cached room/profile fields are UI hints. Cookie and room membership authorize entry. */
export async function checkRemoteRoom(room: RoomEntry): Promise<RoomEntry> {
  const [current, view] = await Promise.all([
    authenticatedProfile(room.profile),
    http(`/rooms/${encodeURIComponent(room.id)}`),
  ]);
  return roomEntry(roomViewSchema.parse(view), current, room.mode === 'created' ? 'created' : 'joined');
}

export interface Captcha { id: string; image: string; expiresAt: number }
export const getCaptcha = () => http<Captcha>('/auth/captcha');
export const getCapabilities = () => http<{ registrationMode: RegistrationMode }>('/config');
