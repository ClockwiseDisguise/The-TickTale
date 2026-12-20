import { isHumanStoryteller } from '../../shared/roomIdentity';
import { activeRoomResponseSchema, roomInvitePreviewSchema, roomViewSchema, type RoomInvitePreviewDto, type RoomViewDto } from '@ticktale/protocol';
import { http, HttpFailure } from '../../shared/network';
import { remoteCurrentProfile } from '../../shared/sessionApi';
import type { RoomEntry, UserProfile } from '../../shared/types';

function roomEntry(room: RoomViewDto, profile: UserProfile, mode: 'created' | 'joined'): RoomEntry {
  const member = room.members.find(candidate => candidate.accountId === profile.id);
  if (!member) throw new HttpFailure('你已不在房间中', 403, 'not-member');
  const viewer = isHumanStoryteller(room, profile.id) ? 'storyteller' : member.seat === null ? 'spectator' : 'player';
  return { id: room.id, title: room.title, viewer, profile, mode };
}

async function authenticatedProfile(profile: UserProfile): Promise<UserProfile> {
  const current = await remoteCurrentProfile();
  if (current.id !== profile.id) throw new HttpFailure('登录账号已变化，请重新登录', 401);
  return current;
}

export async function createRemoteRoom(profile: UserProfile, title: string, roomKey?: string): Promise<RoomEntry> {
  const current = await authenticatedProfile(profile);
  return roomEntry(roomViewSchema.parse(await http('/rooms', { title, roomKey: roomKey || undefined })), current, 'created');
}

export async function previewRoomInvite(token: string): Promise<RoomInvitePreviewDto> {
  return roomInvitePreviewSchema.parse(await http('/room-invites/preview', { token }));
}

export async function joinRemoteRoom(profile: UserProfile, code: string, roomKey?: string, inviteToken?: string): Promise<RoomEntry> {
  const current = await authenticatedProfile(profile);
  const body = { roomKey: roomKey || undefined, inviteToken };
  return roomEntry(roomViewSchema.parse(await http(`/rooms/${encodeURIComponent(code.trim())}/join`, body)), current, 'joined');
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
