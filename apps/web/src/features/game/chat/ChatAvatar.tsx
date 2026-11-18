import { Avatar } from '../../../shared/ui/Avatar';

export function ChatAvatar({ name, avatar, seat, aiControlled, size = 32 }: {
  name: string; avatar?: string; seat?: number | null; aiControlled?: boolean; size?: number;
}) {
  if (aiControlled && seat != null) return <span className="avatar chat-avatar--seat" style={{ width: size, height: size }} aria-hidden="true">{seat}</span>;
  return <Avatar profile={{ displayName: name, avatar }} size={size} />;
}
