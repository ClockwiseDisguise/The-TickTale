import { useEffect, useRef, useState } from 'react';
import { ArrowLeft, LoaderCircle, Search, Shield } from 'lucide-react';
import type { AdminAccountDto, AdminRoomDto } from '@ticktale/protocol';
import { Avatar, EmptyState, Field, Modal } from '../../shared/ui';
import { MotionTabs } from '../../shared/motion';
import { HttpFailure } from '../../shared/network';
import type { UserProfile } from '../../shared/types';
import { PlayerProfileModal } from '../account/PlayerProfileModal';
import { closeRoom, listAccounts, listRooms, updateAccountStatus } from './remoteTransport';
import '../../styles/admin.css';

const PAGE_SIZE = 20;
const roomStatus: Record<AdminRoomDto['status'], string> = { lobby: '准备中', playing: '进行中', finished: '已结束', closed: '已关闭' };
type Action = { kind: 'account'; account: AdminAccountDto } | { kind: 'room'; room: AdminRoomDto };
type Data = { kind: 'accounts'; rows: AdminAccountDto[]; total: number } | { kind: 'rooms'; rows: AdminRoomDto[]; total: number };
type LoadState = { status: 'loading' } | { status: 'ready'; data: Data } | { status: 'error'; message: string };

export function AdminPage({ profile, onHome }: { profile: UserProfile; onHome(): void }) {
  if (profile.role !== 'admin') return <main className="account-main"><EmptyState icon={<Shield size={30} />} title="没有后台管理权限" description="请使用管理员账号登录。" /><button className="button button--secondary" onClick={onHome}>返回大厅</button></main>;
  return <AdminWorkspace key={profile.id} profile={profile} onHome={onHome} />;
}
function AdminWorkspace({ profile, onHome }: { profile: UserProfile; onHome(): void }) {
  const [tab, setTab] = useState<'accounts' | 'rooms'>('accounts');
  const [search, setSearch] = useState('');
  const [query, setQuery] = useState('');
  const [status, setStatus] = useState('');
  const [offset, setOffset] = useState(0);
  const [revision, setRevision] = useState(0);
  const [state, setState] = useState<LoadState>({ status: 'loading' });
  const [action, setAction] = useState<Action | null>(null);
  const [busy, setBusy] = useState(false);
  const writing = useRef(false);
  const [actionError, setActionError] = useState('');
  const [notice, setNotice] = useState('');
  const [viewed, setViewed] = useState<AdminAccountDto | null>(null);
  useEffect(() => {
    let active = true;
    setState({ status: 'loading' });
    const request: Promise<Data> = tab === 'accounts'
      ? listAccounts({ query, ...(status ? { status: status as 'active' | 'disabled' } : {}), offset, limit: PAGE_SIZE }).then(result => ({ kind: 'accounts', rows: result.accounts, total: result.total }))
      : listRooms({ ...(status ? { status: status as AdminRoomDto['status'] } : {}), offset, limit: PAGE_SIZE }).then(result => ({ kind: 'rooms', rows: result.rooms, total: result.total }));
    void request.then(data => {
      if (!active) return;
      if (data.total > 0 && offset >= data.total) { setOffset(Math.floor((data.total - 1) / PAGE_SIZE) * PAGE_SIZE); return; }
      setState({ status: 'ready', data });
    }, error => { if (active) setState({ status: 'error', message: error instanceof HttpFailure && error.status === 403 ? '管理权限已失效，请重新登录管理员账号。' : '暂时无法读取管理数据，请重试。' }); });
    return () => { active = false; };
  }, [tab, query, status, offset, revision]);
  function confirm(next: Action) { setActionError(''); setAction(next); }
  async function execute() {
    if (!action || writing.current) return;
    writing.current = true; setBusy(true); setActionError(''); setNotice('');
    try {
      if (action.kind === 'room') await closeRoom(action.room.id);
      else await updateAccountStatus(action.account.id, action.account.status === 'active' ? 'disabled' : 'active');
      setNotice(action.kind === 'room' ? `房间「${action.room.title}」已关闭。` : `账号「${action.account.displayName}」已${action.account.status === 'active' ? '停用' : '启用'}。`);
      setAction(null); setRevision(value => value + 1);
    } catch (error) {
      setActionError(error instanceof HttpFailure && error.status === 403 ? '没有权限执行此操作，请刷新后确认账号状态。' : '操作未成功，请刷新列表确认最新状态后重试。');
    } finally { writing.current = false; setBusy(false); }
  }
  const data = state.status === 'ready' && state.data.kind === tab ? state.data : null;
  return <main className="account-main admin-page">
    <button className="back-link" type="button" onClick={onHome}><ArrowLeft size={16} />返回大厅</button>
    <div className="profile-heading"><div><h1>后台管理</h1><p className="muted">管理账号状态与当前服务器中的房间。</p></div><span className="admin-identity"><Shield size={16} />{profile.displayName}</span></div>
    <MotionTabs className="profile-tabs" activeKey={tab} label="后台管理模块">{(['accounts', 'rooms'] as const).map(id => <button key={id} type="button" id={`admin-tab-${id}`} role="tab" tabIndex={tab === id ? 0 : -1} aria-selected={tab === id} aria-controls={`admin-panel-${id}`} onClick={() => { setTab(id); setStatus(''); setOffset(0); setNotice(''); }}>{id === 'accounts' ? '账号管理' : '房间管理'}</button>)}</MotionTabs>
    <section className="admin-body panel" role="tabpanel" id={`admin-panel-${tab}`} aria-labelledby={`admin-tab-${tab}`}>
      <form className="admin-filters" onSubmit={event => { event.preventDefault(); setQuery(search.trim()); setOffset(0); setRevision(value => value + 1); }}>
        {tab === 'accounts' && <Field label="搜索账号"><div className="admin-search"><input type="search" maxLength={64} placeholder="用户名、昵称或邮箱" value={search} onChange={event => setSearch(event.target.value)} /><button type="submit" className="button button--secondary" aria-label="搜索账号"><Search size={17} /></button></div></Field>}
        <Field label="状态筛选"><select value={status} onChange={event => { setStatus(event.target.value); setOffset(0); }}><option value="">全部状态</option>{tab === 'accounts' ? <><option value="active">正常</option><option value="disabled">已停用</option></> : Object.entries(roomStatus).map(([value, label]) => <option key={value} value={value}>{label}</option>)}</select></Field>
        <button type="button" className="button button--ghost" disabled={state.status === 'loading' || busy} onClick={() => setRevision(value => value + 1)}>刷新列表</button>
      </form>
      {notice && <p className="admin-notice text-success" role="status">{notice}</p>}
      {state.status === 'loading' && <p className="records-message" role="status"><LoaderCircle className="spin" size={18} />正在读取{tab === 'accounts' ? '账号' : '房间'}…</p>}
      {state.status === 'error' && <div className="records-message" role="alert"><p>{state.message}</p><button type="button" className="button button--secondary" onClick={() => setRevision(value => value + 1)}>重新加载</button></div>}
      {data && <>{data.rows.length === 0 ? <EmptyState title={tab === 'accounts' ? '没有符合条件的账号' : '没有符合条件的房间'} description="试试其他搜索条件，或稍后刷新列表。" />
        : <ul className="admin-list">{data.kind === 'accounts' ? data.rows.map(account => <li key={account.id}>
          <Avatar profile={{ displayName: account.displayName, avatar: account.avatar ?? undefined }} />
          <div className="admin-row-main"><strong>{account.displayName}<span className="admin-status">{account.role === 'admin' ? '管理员' : '用户'} · {account.status === 'active' ? '正常' : '已停用'}</span></strong><span>@{account.username}</span><small>{account.email}</small></div>
          <div className="admin-row-actions"><button className="button button--ghost" type="button" onClick={() => setViewed(account)}>查看主页</button>
            <button type="button" className={`button ${account.status === 'active' ? 'button--danger' : 'button--secondary'}`} disabled={account.status === 'active' && (account.id === profile.id || account.role === 'admin')} title={account.status === 'active' && account.role === 'admin' ? '不能停用管理员账号' : undefined} onClick={() => confirm({ kind: 'account', account })}>{account.status === 'active' ? '停用账号' : '启用账号'}</button></div>
        </li>) : data.rows.map(room => <li key={room.id}><div className="admin-row-main"><strong>{room.title}<span className="admin-status">{roomStatus[room.status]}</span></strong><span>房间 {room.id} · 房主 {room.hostDisplayName ?? '不可用'} · 说书人 {room.storytellerDisplayName ?? '不可用'}</span><small>{room.occupiedSeats} / {room.seatCount} 座 · {room.memberCount} 位成员 · {room.script?.name ?? '未选剧本'}{room.hasActiveGame ? ' · 对局进行中' : ''}</small></div><button type="button" className="button button--danger" disabled={room.status === 'closed'} onClick={() => confirm({ kind: 'room', room })}>{room.status === 'closed' ? '已关闭' : '解散房间'}</button></li>)}</ul>}
        <nav className="pagination" aria-label="管理列表分页"><span>共 {data.total} 项{data.total > 0 ? ` · ${offset + 1}–${Math.min(offset + PAGE_SIZE, data.total)}` : ''}</span><div><button type="button" className="button button--ghost" disabled={offset === 0} onClick={() => setOffset(value => Math.max(0, value - PAGE_SIZE))}>上一页</button><button type="button" className="button button--ghost" disabled={offset + PAGE_SIZE >= data.total} onClick={() => setOffset(value => value + PAGE_SIZE)}>下一页</button></div></nav></>}
    </section>
    {action && <Modal title={action.kind === 'room' ? '确认解散房间？' : `确认${action.account.status === 'active' ? '停用' : '启用'}账号？`} dismissible={!busy} onClose={() => setAction(null)} footer={<><button type="button" className="button button--ghost" disabled={busy} onClick={() => setAction(null)}>取消</button><button type="button" className="button button--danger" disabled={busy} onClick={() => void execute()}>{busy ? '正在处理…' : '确认操作'}</button></>}>
      <p>{action.kind === 'room' ? `房间「${action.room.title}」（${action.room.id}）将关闭，所有成员会被移出${action.room.hasActiveGame ? '，正在进行的对局也会中断' : ''}。` : action.account.status === 'active' ? `停用「${action.account.displayName}」（@${action.account.username}）后，该账号将无法继续登录，待处理好友申请会被清理。` : `恢复「${action.account.displayName}」（@${action.account.username}）的登录权限。`}</p>
      {actionError && <p className="form-error" role="alert">{actionError}</p>}
    </Modal>}
    {viewed && <PlayerProfileModal accountId={viewed.id} fallbackName={viewed.displayName} onClose={() => setViewed(null)} />}
  </main>;
}
