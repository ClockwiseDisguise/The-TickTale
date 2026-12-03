import { useEffect, useSyncExternalStore } from 'react';
import { friendsApi } from './remoteTransport';

type FriendLike = { readonly profile: { readonly id: string }; readonly remark: string | null };

let remarks = new Map<string, string>();
let ownerId: string | null = null;
let version = 0;
/** 已按权威列表 hydrate 的账号；备注只由本人修改，挂载/聚焦无需重复全量同步。 */
let hydratedFor: string | null = null;
let inflight: { readonly owner: string; readonly token: number } | null = null;
let inflightToken = 0;
/** 映射被重置（换号/清空）时递增，用来丢弃迟到的旧响应。 */
let epoch = 0;
const listeners = new Set<() => void>();

function emit(): void {
  version += 1;
  for (const listener of listeners) listener();
}

/** 好友备注只在查看者本地生效；没有条目时回退到真实昵称。 */
export function remarkName(accountId: string | null | undefined, fallback: string): string {
  return (accountId ? remarks.get(accountId) : undefined) ?? fallback;
}

function subscribe(listener: () => void): () => void {
  listeners.add(listener);
  return () => { listeners.delete(listener); };
}
const snapshot = (): number => version;

export function useRemarkName(accountId: string | null | undefined, fallback: string): string {
  useSyncExternalStore(subscribe, snapshot, snapshot);
  return remarkName(accountId, fallback);
}

/** 给需要手动重算派生数据的组件订阅：对局投影、档案、筛选串。 */
export function useRemarkVersion(): number {
  return useSyncExternalStore(subscribe, snapshot, snapshot);
}

function adoptOwner(owner: string): void {
  if (ownerId === owner) return;
  ownerId = owner;
  remarks = new Map();
  hydratedFor = null;
  epoch += 1;
}

/** 好友列表刷新后整体重建映射，顺带清掉已删除好友的旧备注。 */
export function replaceRemarksFromFriends(owner: string, friends: readonly FriendLike[]): void {
  adoptOwner(owner);
  hydratedFor = owner;
  remarks = new Map(friends.flatMap(friend => friend.remark === null ? [] : [[friend.profile.id, friend.remark] as const]));
  emit();
}

/** 单条写入后立即生效，不需要等待下一次列表刷新。 */
export function setRemarkInStore(owner: string, accountId: string, remark: string | null): void {
  adoptOwner(owner);
  const next = new Map(remarks);
  if (remark === null) next.delete(accountId);
  else next.set(accountId, remark);
  remarks = next;
  emit();
}

/** 好友关系解除后单条移除，不触发整表重建。 */
export function forgetFriendRemark(owner: string, accountId: string): void {
  if (ownerId !== owner || !remarks.has(accountId)) return;
  const next = new Map(remarks);
  next.delete(accountId);
  remarks = next;
  emit();
}

/** 仅用于测试与换号兜底。 */
export function clearRemarks(): void {
  remarks = new Map();
  ownerId = null;
  hydratedFor = null;
  inflight = null;
  epoch += 1;
  emit();
}

function hydrate(owner: string): void {
  if (hydratedFor === owner || inflight?.owner === owner) return;
  adoptOwner(owner);
  const startedAt = epoch;
  const token = ++inflightToken;
  inflight = { owner, token };
  void friendsApi.list().then(result => {
    if (ownerId !== owner || epoch !== startedAt) return;
    replaceRemarksFromFriends(owner, result.friends);
  }).catch(() => { /* 保留空映射；下次挂载或好友页刷新会重建。 */ })
    .finally(() => { if (inflight?.token === token) inflight = null; });
}

/**
 * 备注是查看者私有、只能由本人修改，所以每个账号只 hydrate 一次。
 * 之后本页写入走 setRemarkInStore、删好友走 forgetFriendRemark，
 * 好友页拿到权威列表时再用 replaceRemarksFromFriends 整体重建。
 */
export function useRemarkSync(profileId: string | null | undefined): void {
  useEffect(() => {
    if (profileId) hydrate(profileId);
  }, [profileId]);
}
