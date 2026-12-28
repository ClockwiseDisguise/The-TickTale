import { useCallback, useEffect, useLayoutEffect, useRef, useState } from 'react';
import { maintenanceSnapshotSchema, noticeListSchema, noticeStatus, type Notice } from '@ticktale/protocol';

type Feed = { notices: Notice[]; offset: number; expiresAt?: number };

async function readFeed(full: boolean, signal: AbortSignal): Promise<Feed> {
  const get = async (path: string) => {
    const request = new AbortController();
    const abort = () => request.abort();
    signal.addEventListener('abort', abort, { once: true });
    const timeout = window.setTimeout(abort, 8_000);
    try {
      const result = await fetch(path, { signal: request.signal, cache: 'no-store', credentials: 'omit' });
      if (!result.ok) throw new Error('公告暂不可用');
      return await result.json();
    } finally {
      signal.removeEventListener('abort', abort);
      window.clearTimeout(timeout);
    }
  };
  try {
    const { now, notices } = noticeListSchema.parse(await get(full ? '/api/notices' : '/api/notices?active=1'));
    return { notices, offset: now - Date.now() };
  } catch (error) {
    if (signal.aborted) throw error;
    // 静态文件的 now 是生成时间，不是当前服务器时间。断网、普通 503 和失效快照均不能宣称维护中。
    const { notices, expiresAt, now } = maintenanceSnapshotSchema.parse(await get('/maintenance.json'));
    if (now > Date.now() || Date.now() >= expiresAt || !notices.length) throw error;
    return { notices, offset: 0, expiresAt };
  }
}

export function useNotices(full: boolean) {
  const [feed, setFeed] = useState<Feed>();
  const [clock, setClock] = useState(Date.now);
  const [failed, setFailed] = useState(false);
  const [loading, setLoading] = useState(true);
  const controller = useRef<AbortController | null>(null);
  const refresh = useCallback(() => {
    controller.current?.abort();
    const next = controller.current = new AbortController();
    setLoading(true);
    void readFeed(full, next.signal).then(data => {
      if (controller.current !== next) return;
      setFeed(data);
      setFailed(false);
      setClock(Date.now());
    }).catch(() => {
      if (controller.current === next) setFailed(true);
    }).finally(() => {
      if (controller.current === next) { controller.current = null; setLoading(false); }
    });
  }, [full]);
  useEffect(() => {
    const visible = () => {
      if (document.hidden) return;
      setClock(Date.now());
      if (!controller.current) refresh();
    };
    refresh();
    const timer = window.setInterval(visible, 60_000);
    window.addEventListener('ticktale:notices-changed', refresh);
    window.addEventListener('online', refresh);
    window.addEventListener('focus', visible);
    document.addEventListener('visibilitychange', visible);
    return () => {
      controller.current?.abort();
      controller.current = null;
      window.clearInterval(timer);
      window.removeEventListener('ticktale:notices-changed', refresh);
      window.removeEventListener('online', refresh);
      window.removeEventListener('focus', visible);
      document.removeEventListener('visibilitychange', visible);
    };
  }, [refresh]);
  useEffect(() => {
    if (!feed) return;
    const tick = window.setInterval(() => { if (!document.hidden) setClock(Date.now()); }, 15_000);
    const expiry = feed.expiresAt && window.setTimeout(() => setClock(Date.now()), Math.max(0, feed.expiresAt - Date.now()));
    return () => { window.clearInterval(tick); window.clearTimeout(expiry); };
  }, [feed]);
  const now = clock + (feed?.offset ?? 0);
  const expired = feed?.expiresAt !== undefined && now >= feed.expiresAt;
  return {
    now, refresh, loading, failed: failed || expired, fallback: !expired && feed?.expiresAt !== undefined,
    ready: !!feed && !expired && feed.expiresAt === undefined,
    notices: expired ? [] : (feed?.notices ?? []).filter(n => n.state === 'published' && n.publishAt !== null && noticeStatus(n, now) !== 'scheduled'),
  };
}

type Marks = { firstVisit: number; read: Record<string, number>; closed: Record<string, string> };

function readMarks(key: string): Marks {
  try {
    const stored = JSON.parse(localStorage.getItem(key) ?? 'null');
    if (Number.isSafeInteger(stored?.firstVisit) && stored?.read && stored?.closed) return stored;
  } catch { /* 无本地存储时本次仍能阅读、收起。 */ }
  return { firstVisit: 0, read: {}, closed: {} };
}

export function useNoticeMarks(accountId: string | undefined, serverTime: number | undefined) {
  const key = 'ticktale:notices:' + (accountId ? 'account:' + accountId : 'visitor');
  const [current, setCurrent] = useState(() => ({ key, marks: readMarks(key) }));
  const marks = current.key === key ? current.marks : readMarks(key);
  // 首次校时、打开直链和用户收起提醒可能在同一帧发生。基于最新记录合并，防止互相覆盖。
  const save = useCallback((update: (previous: Marks) => Marks) => {
    setCurrent(prev => ({ key, marks: update(prev.key === key ? prev.marks : readMarks(key)) }));
  }, [key]);
  useLayoutEffect(() => {
    if (current.key !== key || !current.marks.firstVisit) return;
    try { localStorage.setItem(key, JSON.stringify(current.marks)); } catch { /* 仅保留当前页面状态。 */ }
  }, [current, key]);
  useEffect(() => {
    if (current.key !== key) setCurrent({ key, marks: readMarks(key) });
    const sync = (event: StorageEvent) => {
      if (event.key === key || !event.key) setCurrent({ key, marks: readMarks(key) });
    };
    window.addEventListener('storage', sync);
    return () => window.removeEventListener('storage', sync);
  }, [key, current.key]);
  useEffect(() => {
    if (!marks.firstVisit && serverTime) save(prev => ({ ...prev, firstVisit: prev.firstVisit || serverTime }));
  }, [marks.firstVisit, serverTime, save]);
  return {
    markRead(items: Notice[]) {
      if (!accountId || items.every(item => marks.read[item.id] === item.reminderRevision)) return;
      save(prev => {
        const read = { ...prev.read };
        for (const item of items) read[item.id] = item.reminderRevision;
        return { ...prev, firstVisit: prev.firstVisit || serverTime || 0, read };
      });
    },
    unread(item: Notice) {
      if (!accountId) return false;
      const read = marks.read[item.id];
      if (read) return read !== item.reminderRevision;
      if (item.kind === 'maintenance') return item.outcome === 'planned' || item.updatedAt > (marks.firstVisit || Infinity);
      if (item.kind === 'announcement') return item.expiresAt === null || item.expiresAt > (serverTime ?? 0);
      return (item.publishAt ?? item.updatedAt) > (marks.firstVisit || Infinity);
    },
    visible: (item: Notice, stage: string) => marks.closed[(stage === 'lobby' ? 'lobby:' : 'room:') + item.id] !== item.reminderRevision + '/' + stage,
    dismiss(item: Notice, stage: string) {
      const id = (stage === 'lobby' ? 'lobby:' : 'room:') + item.id;
      save(prev => ({ ...prev, closed: { ...prev.closed, [id]: item.reminderRevision + '/' + stage } }));
    },
  };
}
