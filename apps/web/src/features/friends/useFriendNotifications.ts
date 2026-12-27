import { useCallback, useEffect, useRef, useState } from 'react';
import type { SiteBanner } from '@ticktale/protocol';
import { friendsApi } from './remoteTransport';

export type FriendNotifications = { requests: number; invitations: number; banner?: SiteBanner | undefined };
const empty: FriendNotifications = { requests: 0, invitations: 0 };

/** Shared wording for the badge tooltip and accessible names. */
export const pendingSummary = (counts: FriendNotifications): string => [
  counts.requests > 0 ? `${counts.requests} 条好友申请` : '',
  counts.invitations > 0 ? `${counts.invitations} 条对局邀请` : '',
].filter(Boolean).join('，');

/** Focus fires on every tab switch; throttle background checks so they stay lightweight. */
const MIN_REFRESH_MS = 30_000;

/**
 * Pending friend requests and room invitations share one lightweight checkpoint.
 * Reads happen on mount, window focus and `ticktale:friends-changed`; focus is
 * throttled, while local writes bypass the interval so the badge updates at once.
 */
export function useFriendNotifications(enabled: boolean): FriendNotifications {
  const [counts, setCounts] = useState(empty);
  const alive = useRef(true);
  const sequence = useRef(0);
  const lastAttempt = useRef(0);
  const refresh = useCallback((force: boolean) => {
    if (!enabled) return;
    const now = Date.now();
    if (!force && now - lastAttempt.current < MIN_REFRESH_MS) return;
    lastAttempt.current = now;
    const current = ++sequence.current;
    void friendsApi.pendingCount().then(result => {
      if (!alive.current || current !== sequence.current) return;
      setCounts(result);
    }).catch(() => { /* Keep the previous counts; a failed attempt still fills the throttle window. */ });
  }, [enabled]);
  useEffect(() => {
    alive.current = true;
    if (!enabled) { sequence.current++; lastAttempt.current = 0; setCounts(empty); return; }
    refresh(true);
    const onFocus = () => refresh(false);
    const onChanged = () => refresh(true);
    window.addEventListener('focus', onFocus);
    window.addEventListener('ticktale:friends-changed', onChanged);
    return () => {
      alive.current = false; sequence.current++;
      window.removeEventListener('focus', onFocus);
      window.removeEventListener('ticktale:friends-changed', onChanged);
    };
  }, [enabled, refresh]);
  return counts;
}
