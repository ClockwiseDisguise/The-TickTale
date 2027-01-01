import { createContext, useCallback, useContext, useEffect, useRef, useState } from 'react';
import type { Copy } from '../../shared/i18n';
import { friendsApi } from './remoteTransport';

export type FriendNotifications = { requests: number; invitations: number };
const empty: FriendNotifications = { requests: 0, invitations: 0 };
export const FriendCountsContext = createContext<FriendNotifications | null>(null);

/** Shared wording for the badge tooltip and accessible names. */
export const pendingSummary = (counts: FriendNotifications, nav: Copy['nav']): string => [
  counts.requests > 0 ? nav.requests(counts.requests) : '',
  counts.invitations > 0 ? nav.invites(counts.invitations) : '',
].filter(Boolean).join(nav.separator);

/** Focus fires on every tab switch; throttle background checks so they stay lightweight. */
const MIN_REFRESH_MS = 30_000;

/**
 * Pending friend requests and room invitations share one lightweight checkpoint.
 * Reads happen on mount, window focus and `ticktale:friends-changed`; focus is
 * throttled, while local writes bypass the interval so the badge updates at once.
 */
export function useFriendNotifications(accountId?: string): FriendNotifications {
  const shared = useContext(FriendCountsContext);
  const enabled = accountId && !shared;
  const [snapshot, setSnapshot] = useState<{ accountId: string; counts: FriendNotifications }>();
  const alive = useRef(true);
  const sequence = useRef(0);
  const lastAttempt = useRef(0);
  const refresh = useCallback((force: boolean) => {
    if (!enabled || !accountId) return;
    const now = Date.now();
    if (!force && now - lastAttempt.current < MIN_REFRESH_MS) return;
    lastAttempt.current = now;
    const current = ++sequence.current;
    void friendsApi.pendingCount().then(result => {
      if (!alive.current || current !== sequence.current) return;
      setSnapshot({ accountId, counts: result });
    }).catch(() => { /* Keep the previous counts; a failed attempt still fills the throttle window. */ });
  }, [enabled, accountId]);
  useEffect(() => {
    alive.current = true;
    if (!enabled) { sequence.current++; lastAttempt.current = 0; setSnapshot(undefined); return; }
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
  if (!accountId) return empty;
  return shared ?? (snapshot?.accountId === accountId ? snapshot.counts : empty);
}
