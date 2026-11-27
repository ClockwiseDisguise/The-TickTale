import type { AvatarFrameDto } from '@ticktale/protocol';
import { FramedAvatar } from '../../account/FramedAvatar';

export function ChatAvatar({ name, avatar, frame, seat, aiControlled, size = 32 }: {
  name: string; avatar?: string; frame?: AvatarFrameDto; seat?: number | null; aiControlled?: boolean; size?: number;
}) {
  if (aiControlled && !avatar && seat != null) return <span className="avatar chat-avatar--seat" style={{ width: size, height: size }} aria-hidden="true">{seat}</span>;
  return <FramedAvatar profile={{ displayName: name, avatar }} frame={frame} size={size} />;
}