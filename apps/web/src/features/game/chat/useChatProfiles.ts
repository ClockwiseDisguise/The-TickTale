import { useEffect, useMemo, useState } from 'react';
import { remotePlayerProfile } from '../../account/remoteTransport';

export interface ChatProfile {
  readonly avatar?: string;
  readonly avatarFrameId?: string;
  readonly bubbleThemeId?: string;
}

/** 已离开房间的发言人按账号缓存公开资料；聊天记录本身不再携带头像资源。 */
const cache = new Map<string, ChatProfile | null>();
const pending = new Set<string>();
const listeners = new Set<() => void>();

function load(accountId: string): void {
  if (cache.has(accountId) || pending.has(accountId)) return;
  pending.add(accountId);
  void remotePlayerProfile(accountId).then(result => {
    cache.set(accountId, result
      ? { avatar: result.profile.avatar, avatarFrameId: result.profile.avatarFrameId, bubbleThemeId: result.profile.bubbleThemeId }
      : null);
  }, () => { /* 失败不缓存，下次挂载重试 */ }).finally(() => {
    pending.delete(accountId);
    for (const listener of listeners) listener();
  });
}

export function useChatProfiles(accountIds: readonly string[]): ReadonlyMap<string, ChatProfile | null> {
  const [version, setVersion] = useState(0);
  const key = accountIds.join('\u0000');
  const ids = useMemo(() => [...new Set(accountIds)], [key]);
  useEffect(() => {
    if (!ids.length) return;
    const listener = () => setVersion(value => value + 1);
    listeners.add(listener);
    for (const accountId of ids) load(accountId);
    return () => { listeners.delete(listener); };
  }, [ids]);
  return useMemo(() => new Map(ids.map(accountId => [accountId, cache.get(accountId) ?? null])),
    [ids, version]);
}