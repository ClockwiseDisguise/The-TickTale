import { useState } from 'react';
import type { AvatarFrameDto } from '@ticktale/protocol';
import { Avatar } from '../../shared/ui/Avatar';

export function FramedAvatar({ profile, frame, size = 40 }: {
  profile: { displayName: string; avatar?: string }; frame?: AvatarFrameDto; size?: number;
}) {
  const [failed, setFailed] = useState<string>();
  return <span className="framed-avatar" style={{ width: size, height: size }}>
    <Avatar profile={profile} size={size} />
    {frame && frame.url !== failed && <img className="framed-avatar__frame" src={frame.url} alt="" onError={() => setFailed(frame.url)} />}
  </span>;
}