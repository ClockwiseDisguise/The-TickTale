import { useCallback, useEffect, useState } from 'react';
import { Archive, Copy, Eye, FileClock, Link, Megaphone, PencilLine, Pin, PinOff, Plus, RefreshCw, ScrollText, Undo2, Wrench } from 'lucide-react';
import { formatNoticeTime, isNoticePinned, noticeInputOf, noticeScopeLabels, noticeStatus, noticeStatusLabels, type AdminNotice, type NoticeInput } from '@ticktale/protocol';
import { HttpFailure } from '../../shared/network';
import { CompactMenu } from '../../shared/ui/CompactControls';
import { EmptyState } from '../../shared/ui/EmptyState';
import { LoadingDots } from '../../shared/ui/LoadingDots';
import { Modal } from '../../shared/ui/Modal';
import { notify } from '../../shared/ui/useToast';
import { beijingTime } from './activity';
import { NoticeEditor } from './NoticeEditor';
import { createNotice, duplicate, noticeKinds, type Editor, type NoticeKind } from './noticeEditing';
import { AdminNoticePreview } from './ReminderPolicyFields';
import { listNotices, noticeHistory, saveNotice } from './remoteTransport';
import { useAdminList } from './useAdminList';
import './admin-notices.css';

const icons = { maintenance: Wrench, release: ScrollText, announcement: Megaphone };
const kinds = Object.keys(icons) as NoticeKind[];
const operations = { withdrawn: '撤下', archived: '归档', draft: '恢复为草稿' } as const;
type Dialog = { action: 'edit'; editor: Editor } | { action: 'preview' | 'history'; item: AdminNotice }
  | { action: keyof typeof operations; item: AdminNotice };

async function list() {
  const { notices, now } = await listNotices();
  return { notices, offset: now - Date.now() };
}

function metadata(item: AdminNotice) {
  if (item.kind === 'maintenance') return [
    formatNoticeTime(item.startsAt) + ' 至 ' + formatNoticeTime(item.endsAt),
    item.scopes.map(key => noticeScopeLabels[key]).join('、'),
  ].filter(Boolean).join(' · ');
  if (item.kind === 'release') return item.version && 'v' + item.version;
  return [item.priority === 'important' && '重要', item.expiresAt !== null && '截至 ' + formatNoticeTime(item.expiresAt)].filter(Boolean).join(' · ');
}

function History({ item, close, denied }: { item: AdminNotice; close(): void; denied(): void }) {
  const load = useCallback(() => noticeHistory(item.id), [item.id]);
  const { items, loading, loadError, refresh } = useAdminList(load, '暂时无法读取操作历史。', denied);
  return <Modal title="操作历史" onClose={close}>
    {loading && <LoadingDots label="正在读取操作历史…" />}
    {loadError && <p role="alert">{loadError}<button className="text-button" type="button" onClick={refresh}>重试</button></p>}
    <div className="notice-admin-history">
      {items?.notices.map(entry => <details key={entry.revision}>
        <summary>
          第 {entry.revision} 版 · {noticeStatusLabels[noticeStatus(entry, entry.updatedAt)]} · {beijingTime(entry.updatedAt)}
          <small>{entry.updatedBy}</small>
        </summary>
        <AdminNoticePreview notice={entry} now={entry.updatedAt} />
      </details>)}
    </div>
  </Modal>;
}

async function copyLink(item: AdminNotice) {
  const link = new URL('/#notices/' + encodeURIComponent(item.id), location.origin);
  try { await navigator.clipboard.writeText(link.href); notify('已复制公告链接', 'success'); }
  catch { notify('复制失败，请检查剪贴板权限', 'error'); }
}

export function AdminNotices() {
  const [dialog, setDialog] = useState<Dialog>();
  const [error, setError] = useState('');
  const [kind, setKind] = useState('');
  const [status, setStatus] = useState('');
  const [query, setQuery] = useState('');
  const [, setTick] = useState(0);
  const close = useCallback(() => { setDialog(undefined); setError(''); }, []);
  const { items, loading, loadError, busy, refresh, write, setItems } = useAdminList(list, '暂时无法读取公告，请重试。', close);
  const denied = useCallback(() => { close(); setItems(null); void refresh(); }, [close, refresh, setItems]);
  useEffect(() => {
    const timer = window.setInterval(() => setTick(t => t + 1), 30_000);
    return () => window.clearInterval(timer);
  }, []);
  const now = Date.now() + (items?.offset ?? 0);
  const notices = items?.notices ?? [];
  const shown = notices.filter(item => {
    if (kind && item.kind !== kind) return false;
    const phase = noticeStatus(item, now);
    if (status && status !== (phase === 'scheduled' ? phase : item.state)) return false;
    return [item.title, item.summary, item.kind === 'release' ? item.version : ''].join(' ').toLowerCase().includes(query.trim().toLowerCase());
  });
  const disabled = !items || loading || !!loadError || busy;
  function togglePin(item: AdminNotice) {
    void write(() => saveNotice({ ...noticeInputOf(item), pinned: !item.pinned }, item), saved => {
      notify(saved.pinned ? '公告已置顶' : '已取消置顶', 'success');
    }, problem => {
      notify(problem instanceof HttpFailure && problem.status < 500 ? problem.message : '置顶设置保存失败，请稍后重试。', 'error');
      if (problem instanceof HttpFailure && problem.status === 409) void refresh();
    });
  }
  function save(input: NoticeInput, previous?: AdminNotice) {
    setError('');
    void write(() => saveNotice(input, previous), saved => {
      close();
      const scheduled = noticeStatus(saved, saved.updatedAt) === 'scheduled';
      notify(scheduled ? '已预约发布' : saved.state === 'draft' ? '已保存草稿' : '公告' + noticeStatusLabels[saved.state], 'success');
    }, problem => {
      setError(problem instanceof HttpFailure && problem.status < 500 ? problem.message : '保存失败，请稍后重试。');
      if (problem instanceof HttpFailure && problem.status === 409) void refresh();
    });
  }
  function edit(initial: NoticeInput, previous?: AdminNotice) { setDialog({ action: 'edit', editor: { initial, previous } }); }
  return <>
    <div className="admin-section-heading notice-admin-heading">
      <h2>公告与更新</h2>
      <p>时间均为北京时间。维护公告只提醒玩家，不会暂停服务。</p>
      <button type="button" className="refresh-button" aria-label="刷新公告" title="刷新公告" disabled={loading || busy} onClick={refresh}>
        <RefreshCw size={18} />
      </button>
    </div>
    <div className="notice-admin-create" role="group" aria-label="新建公告">
      {kinds.map(key => {
        const Icon = icons[key];
        return <button key={key} type="button" disabled={disabled} aria-label={'新建' + noticeKinds[key]}
          onClick={() => edit(createNotice(key, now))}>
          <Icon size={20} strokeWidth={1.6} aria-hidden="true" />{noticeKinds[key]}<Plus size={16} aria-hidden="true" />
        </button>;
      })}
    </div>
    {loadError && <p className="field__error" role="alert">{loadError}</p>}
    {loading && !items && <LoadingDots label="正在读取公告…" />}
    {items && (!notices.length ? <EmptyState title="还没有公告" description="选择上方的公告类型，开始撰写第一篇。" icon={<ScrollText size={32} />} /> : <>
      <div className="notice-admin-filter">
        <input type="search" placeholder="搜索标题、摘要或版本号" aria-label="搜索公告" value={query} onChange={e => setQuery(e.target.value)} />
        <select value={kind} aria-label="公告类型" onChange={e => setKind(e.target.value)}>
          <option value="">全部类型</option>
          {kinds.map(key => <option key={key} value={key}>{noticeKinds[key]}</option>)}
        </select>
        <select value={status} aria-label="发布状态" onChange={e => setStatus(e.target.value)}>
          <option value="">全部状态</option>
          {(['draft', 'scheduled', 'published', 'withdrawn', 'archived'] as const).map(key =>
            <option key={key} value={key}>{noticeStatusLabels[key]}</option>)}
        </select>
      </div>
      {!shown.length && <EmptyState title="没有符合条件的公告" />}
      <ul className="notice-admin-list" aria-label="公告列表">
        {shown.map(item => {
          const phase = noticeStatus(item, now);
          const publicNow = item.state === 'published' && phase !== 'scheduled';
          const details = metadata(item);
          return <li key={item.id}>
            <div>
              <div className="notice-admin-meta">
                <span className="admin-badge" data-phase={phase}>{noticeStatusLabels[phase]}</span>
                {isNoticePinned(item, now) && <span className="admin-badge">置顶</span>}
                <span>{noticeKinds[item.kind]}</span>
                <span>{phase === 'scheduled' ? formatNoticeTime(item.publishAt!) + ' 发布' : formatNoticeTime(item.updatedAt) + ' 修改'}</span>
              </div>
              <strong>{item.title}</strong>
              {details && <p>{details}</p>}
            </div>
            <div className="notice-admin-actions">
              <button type="button" className="button button--ghost button--small" onClick={() => setDialog({ action: 'preview', item })}><Eye size={16} />预览</button>
              {item.state !== 'archived' && <button type="button" className="button button--secondary button--small" disabled={disabled}
                onClick={() => edit(noticeInputOf(item), item)}><PencilLine size={15} />编辑</button>}
              <CompactMenu title={'管理「' + item.title + '」'} disabled={disabled}>
                <div className="notice-admin-menu">
                  {item.state === 'published' && phase !== 'expired' && <button type="button" className="button button--ghost" disabled={disabled}
                    onClick={() => togglePin(item)}>
                    {item.pinned ? <><PinOff size={16} />取消置顶</> : <><Pin size={16} />置顶公告</>}
                  </button>}
                  <button type="button" className="button button--ghost" onClick={() => setDialog({ action: 'history', item })}><FileClock size={16} />操作历史</button>
                  <button type="button" className="button button--ghost" onClick={() => edit(duplicate(noticeInputOf(item), now))}><Copy size={16} />复制为新公告</button>
                  {publicNow && <button type="button" className="button button--ghost" onClick={() => copyLink(item)}><Link size={16} />复制公开链接</button>}
                  {item.kind === 'maintenance' && item.outcome === 'completed' && item.state === 'withdrawn' && <button type="button" className="button button--ghost"
                    onClick={() => edit(createNotice('release', now, item.id))}><ScrollText size={16} />撰写关联日志</button>}
                  {item.state === 'published' && <button type="button" className="button button--ghost" onClick={() => setDialog({ action: 'withdrawn', item })}>
                    <Undo2 size={16} />{phase === 'scheduled' ? '撤下预约' : '撤下公告'}
                  </button>}
                  {item.state === 'archived'
                    ? <button type="button" className="button button--ghost" onClick={() => setDialog({ action: 'draft', item })}><Undo2 size={16} />恢复为草稿</button>
                    : <button type="button" className="button button--ghost" onClick={() => setDialog({ action: 'archived', item })}><Archive size={16} />归档公告</button>}
                </div>
              </CompactMenu>
            </div>
          </li>;
        })}
      </ul>
    </>)}
    {dialog?.action === 'edit' && <NoticeEditor editor={dialog.editor} notices={notices} offset={items?.offset ?? 0} busy={busy} error={error}
      close={close} save={(input, asNew) => save(input, asNew ? undefined : dialog.editor.previous)} />}
    {dialog?.action === 'history' && <History item={dialog.item} close={close} denied={denied} />}
    {dialog?.action === 'preview' && <Modal title="预览公告" onClose={close}>
      <AdminNoticePreview notice={dialog.item} now={now} />
    </Modal>}
    {dialog && (dialog.action === 'archived' || dialog.action === 'withdrawn' || dialog.action === 'draft') &&
      <Modal title={operations[dialog.action] + '？'} onClose={close} dismissible={!busy} footer={<>
        <button className="button button--secondary" type="button" disabled={busy} onClick={close}>取消</button>
        <button className={'button button--' + (dialog.action === 'draft' ? 'primary' : 'danger')} type="button" disabled={busy}
          onClick={() => save({ ...noticeInputOf(dialog.item), state: dialog.action, publishAt: null }, dialog.item)}>
          {busy ? '处理中…' : '确认' + operations[dialog.action]}
        </button>
      </>}>
        <p className="notice-admin-confirm">「{dialog.item.title}」{dialog.action === 'draft' ? '将回到草稿列表，发布前仅管理员可见。' :
          '将从公开列表中移除，操作历史仍会保留。'}</p>
        {dialog.item.kind === 'maintenance' && dialog.item.state === 'published' && dialog.item.outcome === 'planned' && dialog.action !== 'draft' &&
          <p>如果计划取消，请在编辑中选择「已取消维护」并更新公告，玩家才能收到取消提醒。</p>}
        {error && <p className="field__error" role="alert">{error}</p>}
      </Modal>}
  </>;
}
