import { useCopy } from '../../shared/i18n';
import { useLayoutEffect, useRef, useState } from 'react';
import { ArrowLeft, ArrowRight, Check, ChevronRight, Link2, RefreshCw, ScrollText, X } from 'lucide-react';
import { compareNoticeOrder, formatNoticeTime, type Notice } from '@ticktale/protocol';
import { NoticeArticle, noticeLabels, NoticeMeta } from './NoticeArticle';
import type { useNoticeMarks, useNotices } from './useNotices';
import type { FriendNotifications } from '../friends/useFriendNotifications';

const filters = { all: '全部', ...noticeLabels };
type Filter = keyof typeof filters;
export type NoticeView = { filter: Filter; id?: string; room?: boolean };

function CopyLink({ id }: { id: string }) {
  const { t } = useCopy();
  const [result, setResult] = useState<'copied' | 'manual'>();
  const url = new URL('/#notices/' + encodeURIComponent(id), location.origin).href;
  async function copy() {
    try { await navigator.clipboard.writeText(url); setResult('copied'); }
    catch { setResult('manual'); }
  }
  return <div className="notice-copy">
    <button type="button" onClick={() => void copy()}>{result === 'copied' ? <><Check size={16} />{t('链接已复制')}</> : <><Link2 size={16} />{t('复制链接')}</>}</button>
    {result === 'manual' && <input type="text" value={url} aria-label="请手动复制此链接" readOnly onFocus={e => e.target.select()} />}
  </div>;
}

function related(item: Notice, record: Notice) {
  return (item.kind === 'release' && item.maintenanceId === record.id)
    || (record.kind === 'release' && record.maintenanceId === item.id);
}

export function NoticeDrawer({ view, change, close, feed, marks, counts, onPending }: {
  counts: FriendNotifications; onPending(tab: keyof FriendNotifications): void;
  view: NoticeView; change(next: NoticeView): void; close(): void;
  feed: ReturnType<typeof useNotices>; marks: ReturnType<typeof useNoticeMarks>;
}) {
  const { t, label } = useCopy();
  const dialog = useRef<HTMLDialogElement>(null);
  const scroll = useRef<HTMLDivElement>(null);
  const position = useRef(0);
  const { notices, now, loading, failed, fallback, refresh } = feed;
  const selected = notices.find(n => n.id === view.id);
  const list = notices.filter(n => view.filter === 'all' ? n.kind !== 'release' : n.kind === view.filter)
    .sort((a, b) => compareNoticeOrder(a, b, now));
  const unavailable = failed || fallback;
  const pending = (['requests', 'invitations'] as const).filter(tab => view.filter === 'all' && counts[tab] > 0);
  useLayoutEffect(() => {
    const el = dialog.current!;
    const previous = document.activeElement;
    el.showModal();
    return () => {
      el.close();
      if (previous instanceof HTMLElement && previous.isConnected) previous.focus({ preventScroll: true });
    };
  }, []);
  useLayoutEffect(() => {
    scroll.current!.scrollTop = view.id ? 0 : position.current;
    scroll.current!.focus({ preventScroll: true });
  }, [view.id, view.filter]);
  useLayoutEffect(() => {
    // 打开时先显示大厅缓存，完整列表到达后也按当前筛选补记已读。
    if (!view.id) marks.markRead(list.filter(marks.unread));
    else if (selected) marks.markRead([selected]);
  }, [view.id, selected, list, marks]);

  return <dialog ref={dialog} className="notice-drawer" aria-label={t('通知')}
    onKeyDown={event => event.stopPropagation()}
    onCancel={event => { event.preventDefault(); close(); }}
    onClick={event => {
      if (event.target === event.currentTarget && event.clientX < event.currentTarget.getBoundingClientRect().left) close();
    }}>
    <header className="notice-head">
      {view.id ? <button type="button" className="notice-back" onClick={() => change({ ...view, id: undefined })}><ArrowLeft size={18} />{t('返回列表')}</button>
        : <h2>{t('通知')}</h2>}
      <button type="button" className="notice-close" aria-label={t('关闭通知')} onClick={close}><X size={21} /></button>
    </header>
    {!view.id && <nav aria-label={t('筛选公告')} className="notice-filters">
      {(Object.keys(filters) as Filter[]).map(filter => <button key={filter} type="button" aria-pressed={filter === view.filter}
        onClick={() => { position.current = 0; change({ ...view, filter }); }}>{label(filters[filter])}</button>)}
    </nav>}
    {unavailable && <div className="notice-failure" role="status">
      <span>{fallback ? t('暂时无法连接，以下为此前发布的维护安排。') : t('公告暂时无法更新。')}</span>
      <button type="button" onClick={refresh} disabled={loading}><RefreshCw size={15} />{t('重试')}</button>
    </div>}
    <div className="notice-scroll" ref={scroll} tabIndex={-1}>
      {view.id ? selected ? <>
        <NoticeArticle notice={selected} now={now} />
        {notices.filter(n => related(selected, n)).map(n => <button type="button" className="notice-related" key={n.id}
          onClick={() => change({ ...view, id: n.id })}><span>{n.kind === 'maintenance' ? t('相关维护') : t('相关更新')} · {n.title}</span><ArrowRight size={17} /></button>)}
        <CopyLink id={selected.id} key={selected.id} />
      </> : <p className="notice-empty">{loading ? t('正在读取公告…') : unavailable ? t('暂时无法查看这条公告。') : t('这条公告不存在或已撤下。')}</p>
        : list.length || pending.length ? <ol className="notice-timeline">
          {pending.map(tab => <li key={tab}>
            <button type="button" onClick={() => onPending(tab)}>
              <strong><i className="notice-dot" />{counts[tab]} 条{tab === 'requests' ? t('好友申请') : t('对局邀请')}</strong>
              <ChevronRight className="notice-arrow" size={18} aria-hidden="true" />
            </button>
          </li>)}
          {list.map(n => <li key={n.id}>
            <button type="button" onClick={() => {
              position.current = scroll.current!.scrollTop;
              change({ ...view, id: n.id });
            }}>
              <NoticeMeta notice={n} now={now} />
              <strong>{n.title}</strong>
              {n.kind === 'maintenance' && n.outcome === 'planned' && <span className="notice-schedule">{formatNoticeTime(n.startsAt)} 至 {formatNoticeTime(n.endsAt)}（北京时间）</span>}
              {n.title !== n.summary && <span className="notice-summary">{n.summary}</span>}
              <ChevronRight className="notice-arrow" size={18} strokeWidth={1.5} aria-hidden="true" />
            </button>
          </li>)}
        </ol> : <div className="notice-empty"><ScrollText size={32} strokeWidth={1.2} aria-hidden="true" />
          <p>{loading ? t('正在读取公告…') : unavailable ? t('暂时没有可用内容。') : t('暂无') + (view.filter === 'all' ? t('公告') : view.filter === 'maintenance' ? t('维护安排') : label(filters[view.filter]))}</p>
        </div>}
    </div>
  </dialog>;
}
