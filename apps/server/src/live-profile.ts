import type { AccountProfile } from '@ticktale/accounts';

/** The disposable demo keeps its own public profile contract; formal auth exposes its v2 profile. */
export function liveProfile(profile: AccountProfile) {
  return { id: profile.id, username: profile.username, displayName: profile.displayName, createdAt: profile.createdAt };
}
