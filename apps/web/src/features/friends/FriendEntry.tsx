import { useEffect, useState } from 'react';
import { Users } from 'lucide-react';
import { friendsApi } from './remoteTransport';

/** Refresh at user checkpoints, without maintaining a second socket or polling. */
export function FriendEntry({ onOpen }: { onOpen(): void }) {
  const [count, setCount] = useState(0);
  useEffect(() => {
    let alive = true;
    let sequence = 0;
    const refresh = () => {
      const current = ++sequence;
      void friendsApi.count().then(result => { if (alive && sequence === current) setCount(result.incoming); }).catch(() => { /* Opening the page offers explicit retry. */ });
    };
    refresh();
    window.addEventListener('focus', refresh);
    window.addEventListener('ticktale:friends-changed', refresh);
    return () => { alive = false; window.removeEventListener('focus', refresh); window.removeEventListener('ticktale:friends-changed', refresh); };
  }, []);
  return <button className="button button--ghost friend-entry" type="button" onClick={onOpen} aria-label={count ? `好友，${count} 条待处理申请` : '好友'}>
    <Users size={18} aria-hidden="true" /><span>好友</span>{count > 0 && <span className="friend-count">{count > 99 ? '99+' : count}</span>}
  </button>;
}
