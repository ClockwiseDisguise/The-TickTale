import type { AccountProfile } from '@ticktale/accounts';

/** The disposable demo exposes the same public profile fields as formal auth, minus private account state. */
export function liveProfile(profile: AccountProfile) {
  return {
    id: profile.id, username: profile.username, email: profile.email,
    displayName: profile.displayName, avatar: profile.avatar, createdAt: profile.createdAt,
  };
}
