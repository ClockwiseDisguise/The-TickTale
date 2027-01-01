import { useCopy } from '../../shared/i18n';
import { Users } from 'lucide-react';
import { pendingSummary } from './useFriendNotifications';
import type { FriendNotifications } from './useFriendNotifications';

export function FriendEntry({ onOpen, counts }: { onOpen(): void; counts: FriendNotifications }) {
  const { nav } = useCopy();
  const total = counts.requests + counts.invitations;
  const pending = pendingSummary(counts, nav);
  return <button className="friend-entry" type="button" onClick={onOpen} aria-label={[nav.friends, pending].filter(Boolean).join(nav.separator)} title={pending || undefined}>
    <Users size={17} aria-hidden="true" /><span>{nav.friends}</span>
    {total > 0 && <span className="friend-count" aria-hidden="true">{total > 99 ? '99+' : total}</span>}
  </button>;
}
