import { Users } from 'lucide-react';
import { pendingSummary } from './useFriendNotifications';
import type { FriendNotifications } from './useFriendNotifications';

export function FriendEntry({ onOpen, counts }: { onOpen(): void; counts: FriendNotifications }) {
  const total = counts.requests + counts.invitations;
  const pending = pendingSummary(counts);
  return <button className="friend-entry" type="button" onClick={onOpen} aria-label={pending ? `好友，${pending}` : '好友'} title={pending || undefined}>
    <Users size={17} aria-hidden="true" /><span>好友</span>
    {total > 0 && <span className="friend-count" aria-hidden="true">{total > 99 ? '99+' : total}</span>}
  </button>;
}
