import { CompactMenu } from '../../shared/ui/CompactControls';
import { compactViewportQuery, useViewportMatch } from '../../shared/useViewportMatch';
import { useCallback, useEffect, useRef, useState } from 'react';
import { ChevronDown, ChevronRight, RefreshCw, Search, Shield, ShieldClose } from 'lucide-react';
import { LoadingDots } from '../../shared/ui/LoadingDots';
import { AccountPageHeader } from '../../shared/ui/AccountPageHeader';
import type { AdminAccountDto, AdminRoomDto } from '@ticktale/protocol';
import { Avatar } from '../../shared/ui/Avatar';
import { EmptyState } from '../../shared/ui/EmptyState';
import { Field } from '../../shared/ui/Field';
import { Modal } from '../../shared/ui/Modal';
import { notify } from '../../shared/ui/useToast';
import { preservePanelViewport } from '../../shared/motion';
import { isOffset, isRecord, isString, useHashTab, useViewState, ViewStateProvider } from '../../shared/pageState';
import { HttpFailure } from '../../shared/network';
import type { UserProfile } from '../../shared/types';
import { PlayerProfileModal } from '../account/PlayerProfileModal';
import { closeRoom, listAccounts, listRooms, resetAccountPassword, updateAccountEmail, updateAccountStatus } from './remoteTransport';
import { AdmissionPanel } from './AdmissionPanel';
import { AiPresets } from './AiPresets';
import { AiTrial } from './AiTrial';
import { AvatarFrames } from './AvatarFrames';
import { BubbleThemes } from './BubbleThemes';
import { CardBacks } from './CardBacks';
import { ServerStatus } from './ServerStatus';
import { VoiceAdmin } from './VoiceAdmin';
import { GameArchive } from '../records/GameArchive';
import { LlmRequests } from './LlmRequests';
import { AdminNavigation, adminTabFromHash, type AdminTab } from './AdminNavigation';
import './admin.css';

const PAGE_SIZE = 20;
const roomStatus: Record<AdminRoomDto['status'], string> = { lobby: '准备中', playing: '进行中', finished: '已结束', closed: '已关闭' };
type Action =
  | { kind: 'account'; account: AdminAccountDto }
  | { kind: 'room'; room: AdminRoomDto }
  | { kind: 'email'; account: AdminAccountDto }
  | { kind: 'password'; account: AdminAccountDto };
type Data = { kind: 'accounts'; rows: AdminAccountDto[]; total: number } | { kind: 'rooms'; rows: AdminRoomDto[]; total: number };
type LoadState =
  | { status: 'loading'; resource: string; data?: Data }
  | { status: 'ready'; resource: string; data: Data }
  | { status: 'error'; resource: string; message: string; data?: Data };

const accountFilters = { search: '', query: '', status: '', offset: 0 };
const roomFilters = { status: '', offset: 0 };
const validAccountFilters = (value: unknown): value is typeof accountFilters => isRecord(value)
  && isString(value.search) && isString(value.query) && isString(value.status) && ['', 'active', 'disabled'].includes(value.status) && isOffset(value.offset);
const validRoomFilters = (value: unknown): value is typeof roomFilters => isRecord(value)
  && isString(value.status) && ['', 'lobby', 'playing', 'finished', 'closed'].includes(value.status) && isOffset(value.offset);

export function AdminPage({ profile, onHome }: { profile: UserProfile; onHome(): void }) {
  if (profile.role !== 'admin') return <main className="account-main"><EmptyState icon={<ShieldClose size={30} />} title="没有后台管理权限" description="请使用管理员账号登录。" /><button className="button button--secondary" onClick={onHome}>返回上一页</button></main>;
  const scope = location.hash.slice(1).split(/[/?]/)[0] === 'admin' ? `admin:${profile.id}` : undefined;
  return <ViewStateProvider key={profile.id} scope={scope}><AdminWorkspace profile={profile} onHome={onHome} /></ViewStateProvider>;
}
function AdminWorkspace({ profile, onHome }: { profile: UserProfile; onHome(): void }) {
  const compact = useViewportMatch(compactViewportQuery);
  const [tab, setTab] = useHashTab('admin', adminTabFromHash, 'accounts');
  const [gameId, setGameId] = useState('');
  const [archiveDenied, setArchiveDenied] = useState(false);
  const revokeArchive = useCallback(() => setArchiveDenied(true), []);
  const panel = useRef<HTMLElement>(null);
  const [accounts, setAccounts] = useViewState('accounts', accountFilters, validAccountFilters);
  const [rooms, setRooms] = useViewState('rooms', roomFilters, validRoomFilters);
  const { search, query } = accounts;
  const { status, offset } = tab === 'rooms' ? rooms : accounts;
  const setSearch = (search: string) => setAccounts(current => ({ ...current, search }));
  const setQuery = (query: string) => setAccounts(current => ({ ...current, query }));
  function setStatus(status: string) {
    if (tab === 'rooms') setRooms(current => ({ ...current, status }));
    else setAccounts(current => ({ ...current, status }));
  }
  function setOffset(next: number | ((current: number) => number)) {
    const update = <T extends { offset: number }>(current: T): T => ({ ...current, offset: typeof next === 'function' ? next(current.offset) : next });
    if (tab === 'rooms') setRooms(update);
    else setAccounts(update);
  }
  const [revision, setRevision] = useState(0);
  const [state, setState] = useState<LoadState>({ status: 'loading', resource: '' });
  const reading = useRef(true);
  const accessGeneration = useRef(0);
  const [action, setAction] = useState<Action | null>(null);
  const [busy, setBusy] = useState(false);
  const writing = useRef(false);
  const [actionError, setActionError] = useState('');
  const [fieldError, setFieldError] = useState('');
  const [confirmError, setConfirmError] = useState('');
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [passwordConfirmation, setPasswordConfirmation] = useState('');
  const [viewed, setViewed] = useViewState<{ id: string; displayName: string } | null>('viewedAccount', null,
    (value): value is { id: string; displayName: string } | null => value === null || (isRecord(value) && isString(value.id) && isString(value.displayName)));
  const resource = JSON.stringify([tab, tab === 'accounts' ? query : '', status, offset]);
  useEffect(() => {
    if (tab !== 'accounts' && tab !== 'rooms') return;
    let active = true;
    const generation = accessGeneration.current;
    reading.current = true;
    setState(current => ({ status: 'loading', resource, data: current.resource === resource && 'data' in current ? current.data : undefined }));
    const request: Promise<Data> = tab === 'accounts'
      ? listAccounts({ query, ...(status ? { status: status as 'active' | 'disabled' } : {}), offset, limit: PAGE_SIZE }).then(result => ({ kind: 'accounts', rows: result.accounts, total: result.total }))
      : listRooms({ ...(status ? { status: status as AdminRoomDto['status'] } : {}), offset, limit: PAGE_SIZE }).then(result => ({ kind: 'rooms', rows: result.rooms, total: result.total }));
    void request.then(data => {
      if (!active || generation !== accessGeneration.current) return;
      if (data.total > 0 && offset >= data.total) { setOffset(Math.floor((data.total - 1) / PAGE_SIZE) * PAGE_SIZE); return; }
      reading.current = false;
      setState({ status: 'ready', resource, data });
    }, error => {
      if (!active || generation !== accessGeneration.current) return;
      if (error instanceof HttpFailure && error.status === 403) { clearPermission(); return; }
      reading.current = false;
      setState(current => ({ status: 'error', resource, message: '暂时无法读取管理数据，请重试。', data: current.resource === resource && 'data' in current ? current.data : undefined }));
    });
    return () => { active = false; };
  }, [tab, query, status, offset, resource, revision]);
  function clearPermission() {
    accessGeneration.current++;
    reading.current = false;
    setState(current => ({ status: 'error', resource: current.resource, message: '管理权限已失效，请重新登录管理员账号。' }));
    setAction(null); setViewed(null); setEmail(''); setPassword(''); setPasswordConfirmation('');
    setActionError(''); setFieldError(''); setConfirmError('');
  }
  function refresh() {
    if (reading.current || writing.current) return;
    reading.current = true;
    setRevision(value => value + 1);
  }
  function confirm(next: Action) {
    if (reading.current || writing.current || state.status !== 'ready' || state.resource !== resource) return;
    setActionError(''); setFieldError(''); setConfirmError(''); setAction(next);
  }
  function changeTab(next: AdminTab) {
    if (next === tab) return;
    preservePanelViewport(panel.current);
    setState({ status: 'loading', resource: '' });
    setGameId(''); setTab(next); setViewed(null);
  }
  function openEmail(account: AdminAccountDto) { setEmail(account.email); confirm({ kind: 'email', account }); }
  function openPassword(account: AdminAccountDto) { setPassword(''); setPasswordConfirmation(''); confirm({ kind: 'password', account }); }
  async function execute() {
    if (!action || writing.current || reading.current || state.status !== 'ready' || state.resource !== resource) return;
    setActionError(''); setFieldError(''); setConfirmError('');
    if (action.kind === 'email') {
      const error = validateEmail(email);
      if (error) { setFieldError(error); return; }
    }
    if (action.kind === 'password') {
      if ([...password].length < 8) { setFieldError('新密码需为 8–128 个字符'); return; }
      if (password !== passwordConfirmation) { setConfirmError('两次输入的密码不一致'); return; }
    }
    writing.current = true; setBusy(true);
    try {
      if (action.kind === 'room') {
        await closeRoom(action.room.id);
        notify(`房间「${action.room.title}」已关闭。`, 'success');
      } else if (action.kind === 'account') {
        await updateAccountStatus(action.account.id, action.account.status === 'active' ? 'disabled' : 'active');
        notify(`账号「${action.account.displayName}」已${action.account.status === 'active' ? '停用' : '启用'}。`, 'success');
      } else if (action.kind === 'email') {
        const updated = await updateAccountEmail(action.account.id, email.trim());
        notify(`账号「${updated.account.displayName}」的邮箱已更新。`, 'success');
      } else {
        await resetAccountPassword(action.account.id, password);
        notify(`账号「${action.account.displayName}」的密码已重置。`, 'success');
      }
      setAction(null); setRevision(value => value + 1);
    } catch (error) {
      if (error instanceof HttpFailure && error.status === 403) clearPermission();
      else {
        const message = describeActionError(error);
        if (error instanceof HttpFailure && ['invalid-email', 'email-taken', 'invalid-password'].includes(error.code ?? '')) setActionError(message);
        else notify(message, 'error');
      }
    } finally { writing.current = false; setBusy(false); }
  }
  const loading = state.resource !== resource || state.status === 'loading';
  const stale = loading || state.status !== 'ready';
  const data = state.resource === resource && 'data' in state ? state.data : null;
  const modalTitle = !action ? '' : action.kind === 'room' ? '确认解散房间？'
    : action.kind === 'email' ? `修改「${action.account.displayName}」的邮箱`
    : action.kind === 'password' ? `重置「${action.account.displayName}」的密码`
    : `确认${action.account.status === 'active' ? '停用' : '启用'}账号？`;
  const confirmText = action?.kind === 'email' ? '保存邮箱' : action?.kind === 'password' ? '确认重置' : '确认操作';
  const busyText = action?.kind === 'email' ? '正在保存…' : action?.kind === 'password' ? '正在重置…' : '正在处理…';
  const statusOptions: Record<string, string> = tab === 'rooms' ? roomStatus : { active: '正常', disabled: '已停用' };
  const accountActions = (account: AdminAccountDto) => <div className="admin-table__row-actions"><button className="button button--ghost" type="button" onClick={() => setViewed({ id: account.id, displayName: account.displayName })}>查看主页</button>
            <button className="button button--ghost" type="button" disabled={stale || busy || account.role === 'admin' && account.id !== profile.id} title={account.role === 'admin' && account.id !== profile.id ? '不能修改其他管理员的邮箱' : undefined} onClick={() => openEmail(account)}>改邮箱</button>
            <button className="button button--ghost" type="button" disabled={stale || busy || account.role === 'admin' && account.id !== profile.id} title={account.role === 'admin' && account.id !== profile.id ? '不能重置其他管理员的密码' : undefined} onClick={() => openPassword(account)}>重置密码</button>
            <button type="button" className={`button ${account.status === 'active' ? 'button--danger' : 'button--secondary'}`} disabled={stale || busy || account.status === 'active' && (account.id === profile.id || account.role === 'admin')} title={account.status === 'active' && account.role === 'admin' ? '不能停用管理员账号' : undefined} onClick={() => confirm({ kind: 'account', account })}>{account.status === 'active' ? '停用账号' : '启用账号'}</button></div>;
  const roomAction = (room: AdminRoomDto) => <button type="button" className="button button--danger" disabled={stale || busy || room.status === 'closed'} onClick={() => confirm({ kind: 'room', room })}>{room.status === 'closed' ? '已关闭' : '解散房间'}</button>;

  return <main className="account-main admin-page account-section-page">
    <AccountPageHeader title="后台管理" description={<>账号、房间、<em>对局记录</em>与系统服务管理。</>} onHome={onHome}
      actions={<span className="admin-identity"><Shield size={16} />{profile.displayName}</span>} />
    <div className="admin-layout">
    <AdminNavigation tab={tab} onChange={changeTab} />
    <section ref={panel} className="admin-body panel" role="tabpanel" id={`admin-panel-${tab}`} aria-labelledby={`admin-tab-${tab}`} aria-busy={tab === 'accounts' || tab === 'rooms' ? loading : undefined}>
      {(tab === 'games' || tab === 'traces') && archiveDenied ? <p role="alert">管理权限已失效，请重新登录管理员账号。</p>
        : tab === 'voice' ? <VoiceAdmin />
        : tab === 'games' ? <GameArchive key={gameId} initialGame={gameId || undefined} onDenied={revokeArchive} onDebug={id => { changeTab('traces'); setGameId(id); }} />
        : tab === 'traces' ? <LlmRequests key={gameId} gameId={gameId} onDenied={revokeArchive} onGame={id => { changeTab('games'); setGameId(id); }} />
        : tab === 'admission' ? <AdmissionPanel /> : tab === 'avatarFrames' ? <AvatarFrames /> : tab === 'bubbleThemes' ? <BubbleThemes /> : tab === 'cardBacks' ? <CardBacks /> : tab === 'aiPresets' ? <AiPresets /> : tab === 'aiTrial' ? <AiTrial /> : tab === 'status' ? <ServerStatus /> : <>
      <div className="admin-section-heading"><h2>{tab === 'accounts' ? '账号管理' : '房间管理'}</h2><p>{tab === 'accounts' ? '检索账号并管理资料与登录状态。' : '查看房间状态与成员，可按需解散房间。'}</p></div>
      <form className="admin-filters" onSubmit={event => {
        event.preventDefault();
        const nextQuery = search.trim();
        if (nextQuery === query && offset === 0) { refresh(); return; }
        setQuery(nextQuery); setOffset(0);
      }}>
        {tab === 'accounts' && <Field label="搜索账号"><div className="admin-search"><input type="search" maxLength={64} placeholder={compact ? '搜索账号' : '用户名、昵称或邮箱'} value={search} onChange={event => setSearch(event.target.value)} /><button type="submit" className="button button--secondary" aria-label="搜索账号"><Search size={17} /></button></div></Field>}
        {compact ? <CompactMenu title="状态筛选" trigger={<>{statusOptions[status] ?? '全部状态'}<ChevronDown size={15} /></>}>
          {Object.entries({ '': '全部状态', ...statusOptions }).map(([key, label]) =>
            <button type="button" key={key} aria-pressed={status === key} onClick={() => { setStatus(key); setOffset(0); }}>{label}</button>)}
        </CompactMenu> : <Field label="状态筛选"><select value={status} onChange={event => { setStatus(event.target.value); setOffset(0); }}><option value="">全部状态</option>{tab === 'accounts' ? <><option value="active">正常</option><option value="disabled">已停用</option></> : Object.entries(roomStatus).map(([value, label]) => <option key={value} value={value}>{label}</option>)}</select></Field>}
        <button type="button" aria-label="刷新列表" className="button button--ghost refresh-button" disabled={loading || busy} aria-busy={loading} onClick={refresh}><RefreshCw className={loading ? 'spin' : undefined} size={16} />{!compact && '刷新列表'}</button>
      </form>
      {loading && !data && <LoadingDots label={`正在读取${tab === 'accounts' ? '账号' : '房间'}…`} />}
      {state.resource === resource && state.status === 'error' && <div className="records-message" role="alert"><p>{state.message}</p><button type="button" className="button button--secondary" onClick={refresh}>重新加载</button></div>}
      {data && <>{data.rows.length === 0 ? <EmptyState title={tab === 'accounts' ? '没有符合条件的账号' : '没有符合条件的房间'} description="试试其他搜索条件，或稍后刷新列表。" />
        : compact ? <ul className="management-rows">
          {data.kind === 'accounts' ? data.rows.map(account => <li key={account.id}>
            <CompactMenu title={account.displayName} className="management-row" trigger={<>
              <Avatar profile={{ displayName: account.displayName, avatar: account.avatar ?? undefined }} size={32} />
              <span><strong>{account.displayName}</strong><small>@{account.username} · {account.role === 'admin' ? '管理员' : '用户'}</small></span>
              <small className={account.status === 'active' ? 'ok' : 'warning'}>{account.status === 'active' ? '正常' : '已停用'}</small>
              <ChevronRight size={15} />
            </>}>
              <p>@{account.username} · {account.email}</p>
              {accountActions(account)}
            </CompactMenu>
          </li>) : data.rows.map(room => <li key={room.id}>
            <CompactMenu title={room.title} className="management-row" trigger={<>
              <span><strong>{room.title}</strong><small>{room.script?.name ?? '未选剧本'} · {room.occupiedSeats}/{room.seatCount} 座 · {room.memberCount} 人</small></span>
              <small className={room.hasActiveGame ? 'ok' : ''}>{roomStatus[room.status]}</small><ChevronRight size={15} />
            </>}>
              <p>房间号 {room.id} · {room.hasActiveGame ? '对局中' : roomStatus[room.status]}</p>
              <p>房主　{room.hostDisplayName ?? '暂无'}</p>
              <p>说书人　{room.storytellerDisplayName ?? '暂无'}</p>
              {roomAction(room)}
            </CompactMenu>
          </li>)}
        </ul> : data.kind === 'accounts' ? <div className="admin-table-wrap" role="region" aria-label="账号列表，支持横向滚动" tabIndex={0}>
          <table className="admin-table" aria-label="账号列表">
          <thead><tr><th scope="col">账号</th><th scope="col">邮箱</th><th scope="col">权限</th><th scope="col">状态</th><th scope="col" className="admin-table__actions">操作</th></tr></thead>
          <tbody>{data.rows.map(account => <tr key={account.id}>
          <td><div className="admin-table__person">
            <Avatar profile={{ displayName: account.displayName, avatar: account.avatar ?? undefined }} size={32} />
            <div><span className="admin-table__primary">{account.displayName}</span><span className="admin-table__muted">@{account.username}</span></div>
          </div></td>
          <td className="admin-table__contact">{account.email}</td>
          <td className="admin-table__nowrap"><span className={`admin-badge ${account.role === 'admin' ? 'admin-badge--active' : 'admin-badge--muted'}`}>{account.role === 'admin' ? '管理员' : '用户'}</span></td>
          <td className="admin-table__nowrap"><span className={`admin-badge ${account.status === 'active' ? 'admin-badge--ok' : 'admin-badge--muted'}`}>{account.status === 'active' ? '正常' : '已停用'}</span></td>
          <td className="admin-table__actions">{accountActions(account)}</td>
        </tr>)}</tbody></table></div>
        : <div className="admin-table-wrap"><table className="admin-table">
          <thead><tr><th>房间</th><th>状态</th><th>剧本</th><th>房主 / 说书人</th><th>人数</th><th className="admin-table__actions">操作</th></tr></thead>
          <tbody>{data.rows.map(room => <tr key={room.id}>
            <td><span className="admin-table__primary">{room.title}</span></td>
            <td className="admin-table__nowrap"><span className={`admin-badge ${room.status === 'playing' ? 'admin-badge--active' : room.status === 'closed' ? 'admin-badge--muted' : ''}`}>{roomStatus[room.status]}</span>{room.hasActiveGame && <span className="admin-table__muted"> · 对局中</span>}</td>
            <td className="admin-table__nowrap">{room.script?.name ?? '未选剧本'}</td>
            <td className="admin-table__nowrap">{room.hostDisplayName ?? '暂无'}<span className="admin-table__muted"> / {room.storytellerDisplayName ?? '暂无'}</span></td>
            <td className="admin-table__nowrap">{room.occupiedSeats}/{room.seatCount} 座<span className="admin-table__muted"> · {room.memberCount} 人</span></td>
            <td className="admin-table__actions">{roomAction(room)}</td>
          </tr>)}</tbody>
        </table></div>}
        <nav className="pagination" aria-label="管理列表分页"><span>共 {data.total} 项{data.total > 0 ? ` · ${offset + 1}–${Math.min(offset + PAGE_SIZE, data.total)}` : ''}</span><div><button type="button" className="button button--ghost" disabled={stale || busy || offset === 0} onClick={() => setOffset(value => Math.max(0, value - PAGE_SIZE))}>上一页</button><button type="button" className="button button--ghost" disabled={stale || busy || offset + PAGE_SIZE >= data.total} onClick={() => setOffset(value => value + PAGE_SIZE)}>下一页</button></div></nav></>}
      </>}
    </section>
    </div>
    {action && <Modal title={modalTitle} dismissible={!busy} onClose={() => setAction(null)} footer={<><button type="button" className="button button--ghost" disabled={busy} onClick={() => setAction(null)}>取消</button><button type="button" className={action.kind === 'email' || action.kind === 'password' ? 'button button--primary' : 'button button--danger'} disabled={busy || stale} onClick={() => void execute()}>{busy ? busyText : confirmText}</button></>}>
      {action.kind === 'email' ? <>
        <p>修改「{action.account.displayName}」（@{action.account.username}）的邮箱；邮箱仅用于账号展示，不参与登录。</p>
        <Field label="新邮箱" error={fieldError} hint="仅支持主流邮箱服务商，如 gmail.com、qq.com、163.com。">
          <input type="email" autoFocus maxLength={254} value={email} onChange={event => { setEmail(event.target.value); setFieldError(''); }} />
        </Field>
      </> : action.kind === 'password' ? <>
        <p>直接为「{action.account.displayName}」（@{action.account.username}）设置新密码，旧密码会立即失效。</p>
        <Field label="新密码" error={fieldError} hint="8–128 个字符，重置后请私下告知用户。">
          <input type="password" autoComplete="new-password" autoFocus maxLength={256} value={password} onChange={event => { setPassword(event.target.value); setFieldError(''); setConfirmError(''); }} />
        </Field>
        <Field label="确认新密码" error={confirmError}>
          <input type="password" autoComplete="new-password" maxLength={256} value={passwordConfirmation} onChange={event => { setPasswordConfirmation(event.target.value); setConfirmError(''); }} />
        </Field>
      </> : <p>{action.kind === 'room' ? `房间「${action.room.title}」（${action.room.id}）将关闭，所有成员会被移出${action.room.hasActiveGame ? '，正在进行的对局也会中断' : ''}。` : action.account.status === 'active' ? `停用「${action.account.displayName}」（@${action.account.username}）后，该账号将无法继续登录，并取消其待处理的好友申请。` : `恢复「${action.account.displayName}」（@${action.account.username}）的登录权限。`}</p>}
      {actionError && <p className="form-error" role="alert">{actionError}</p>}
    </Modal>}
    {viewed && <PlayerProfileModal accountId={viewed.id} fallbackName={viewed.displayName} onClose={() => setViewed(null)} />}
  </main>;
}

const EMAIL_PATTERN = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;

function validateEmail(value: string): string | undefined {
  const trimmed = value.trim();
  if (!trimmed) return '请输入新邮箱';
  if (trimmed.length > 254 || !EMAIL_PATTERN.test(trimmed)) return '请输入有效的邮箱地址';
  return undefined;
}

/** 只给可预期错误码具体文案；服务商白名单与唯一性仍以服务端裁定为准。 */
function describeActionError(error: unknown): string {
  if (!(error instanceof HttpFailure)) return '操作未成功，请刷新后重试。';
  if (error.code === 'invalid-email') return '该邮箱不受支持，请使用主流邮箱服务商。';
  if (error.code === 'email-taken') return '该邮箱已被其他账号使用。';
  if (error.code === 'invalid-password') return '新密码需为 8–128 个字符。';
  if (error.code === 'account-not-found') return '账号不存在，请刷新列表后重试。';
  if (error.status === 403) return '没有权限执行此操作，请刷新后确认账号状态。';
  return '操作未成功，请刷新后重试。';
}
