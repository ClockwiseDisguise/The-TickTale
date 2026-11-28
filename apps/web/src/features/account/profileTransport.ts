import type { ProfilePatch, UserProfile } from '../../shared/types';

export interface ProfileTransport {
  updateProfile(profile: UserProfile, patch: ProfilePatch): Promise<UserProfile>;
}