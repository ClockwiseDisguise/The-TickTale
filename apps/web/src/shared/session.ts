import { readActiveRoom } from './types';
import type { RoomEntry, UserProfile } from './types';

export function readSessionProfile(): UserProfile | null {
  try {
    const saved: unknown = JSON.parse(sessionStorage.getItem('ticktale.profile.v1') ?? 'null');
    if (!saved || typeof saved !== 'object') return null;
    const { profile, expiresAt } = saved as { profile?: Partial<UserProfile>; expiresAt?: number };
    if (typeof expiresAt !== 'number' || !Number.isFinite(expiresAt) || expiresAt <= Date.now()
      || typeof profile?.id !== 'string' || typeof profile.username !== 'string'
      || typeof profile.displayName !== 'string' || typeof profile.email !== 'string'
      || typeof profile.createdAt !== 'number' || !Number.isFinite(profile.createdAt)
      || (profile.source !== undefined && profile.source !== 'remote')
      || (profile.avatar !== undefined && typeof profile.avatar !== 'string')) return null;
    return profile as UserProfile;
  } catch { return null; }
}

export function readAuthorizedRoom(): RoomEntry | null {
  const profile = readSessionProfile();
  const room = readActiveRoom();
  return room && profile && room.profile.id === profile.id ? { ...room, profile } : null;
}
