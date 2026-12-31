import { accountProfileSchema, type AccountProfileDto } from '@ticktale/protocol';
import { http } from './network';
import type { UserProfile } from './types';

export function remoteProfile(profile: AccountProfileDto): UserProfile {
  return {
    id: profile.id, username: profile.username, displayName: profile.displayName,
    email: profile.email, avatar: profile.avatar ?? undefined, avatarFrameId: profile.avatarFrameId ?? undefined,
    bubbleThemeId: profile.bubbleThemeId ?? undefined, cardBackId: profile.cardBackId ?? undefined,
    loadingAnimation: profile.loadingAnimation,
    createdAt: profile.createdAt,
    ...(profile.guest && { guest: profile.guest }),
    recordsVisibility: profile.recordsVisibility, tutorialSeen: profile.tutorialSeen, role: profile.role,
  };
}

export async function remoteCurrentProfile(silent = false): Promise<UserProfile> {
  return remoteProfile(accountProfileSchema.parse(await http('/auth/me', undefined, 'GET', !silent)));
}

export async function remoteGuestProfile(displayName: string): Promise<UserProfile> {
  return remoteProfile(accountProfileSchema.parse(await http('/auth/guest', { displayName: displayName.trim().normalize('NFC') })));
}
