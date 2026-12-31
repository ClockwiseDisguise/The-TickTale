import { isRoomCode, LOADING_ANIMATIONS, type LoadingAnimation } from '@ticktale/core';

export type RecordsVisibility = 'public' | 'friends' | 'private';
export interface UserProfile { id: string; username: string; displayName: string; email: string; avatar?: string; avatarFrameId?: string; bubbleThemeId?: string; cardBackId?: string; loadingAnimation?: LoadingAnimation; createdAt: number; recordsVisibility?: RecordsVisibility; tutorialSeen?: boolean; role?: 'user' | 'admin'; guest?: true }
/** 个人资料的可写字段；每个字段分别走各自的账户端点。 */
export interface ProfilePatch {
  displayName?: string; avatar?: string; avatarFrameId?: string | null; bubbleThemeId?: string | null; cardBackId?: string | null; loadingAnimation?: LoadingAnimation; recordsVisibility?: RecordsVisibility;
}
/** 他人可见的主页资料；不包含邮箱与隐私设置。 */
export interface PublicUserProfile { id: string; username: string; displayName: string; avatar?: string; avatarFrameId?: string; bubbleThemeId?: string; createdAt: number }
/** 他人主页：基本信息始终可见；recordsHidden 只影响汇总统计。 */
export interface PublicPlayerProfile { profile: PublicUserProfile; recordsHidden: boolean }
export interface RoomEntry { id: string; title: string; viewer: 'player' | 'storyteller' | 'spectator'; profile: UserProfile; mode: 'created' | 'joined' }
export const ACTIVE_ROOM_KEY = 'ticktale.active-room.v3';
export function validProfile(value: unknown): value is UserProfile {
  if (!value || typeof value !== 'object') return false;
  const p = value as Record<string, unknown>;
  return Object.keys(p).every(key => ['id','username','displayName','email','avatar','avatarFrameId','bubbleThemeId','cardBackId','loadingAnimation','createdAt','recordsVisibility','tutorialSeen','role','guest'].includes(key))
    && (p.loadingAnimation === undefined || LOADING_ANIMATIONS.some(id => id === p.loadingAnimation))
    && (p.guest === undefined || p.guest === true)
    && ['id','username','displayName','email'].every(key => typeof p[key] === 'string') && typeof p.createdAt === 'number' && Number.isFinite(p.createdAt) && (p.avatar === undefined || typeof p.avatar === 'string') && (p.avatarFrameId === undefined || typeof p.avatarFrameId === 'string') && (p.bubbleThemeId === undefined || typeof p.bubbleThemeId === 'string') && (p.cardBackId === undefined || typeof p.cardBackId === 'string') && (p.recordsVisibility === undefined || ['public','friends','private'].includes(p.recordsVisibility as string)) && (p.tutorialSeen === undefined || typeof p.tutorialSeen === 'boolean') && (p.role === undefined || p.role === 'user' || p.role === 'admin');
}
export function readActiveRoom(): RoomEntry | null {
  try {
    const value = JSON.parse(sessionStorage.getItem(ACTIVE_ROOM_KEY) ?? 'null');
    return value && Object.keys(value).every(key => ['id','title','viewer','profile','mode'].includes(key)) && isRoomCode(value.id) && typeof value.title === 'string' && ['player','storyteller','spectator'].includes(value.viewer) && ['created','joined'].includes(value.mode) && validProfile(value.profile) ? value : null;
  } catch { return null; }
}
