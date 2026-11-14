import { useState } from 'react';
import type { UserProfile } from '../types';

export function Avatar({ profile, size = 40 }: { profile: Pick<UserProfile, 'displayName' | 'avatar'>; size?: number }) {
  const [failedUrl, setFailedUrl] = useState<string>();
  return <span className="avatar" style={{ width: size, height: size }} aria-hidden="true">
    {profile.avatar && profile.avatar !== failedUrl
      ? <img src={profile.avatar} alt="" onError={() => setFailedUrl(profile.avatar)} />
      : <span>{Array.from(profile.displayName)[0] ?? '客'}</span>}
  </span>;
}
