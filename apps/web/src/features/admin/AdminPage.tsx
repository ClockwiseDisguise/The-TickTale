import { CompactMenu } from '../../shared/ui/CompactControls';
import { compactViewportQuery, useViewportMatch } from '../../shared/useViewportMatch';
import { useCallback, useEffect, useRef, useState } from 'react';
import { ChevronDown, ChevronRight, RefreshCw, Search, Shield, ShieldClose } from 'lucide-react';
import { LoadingDots } from '../../shared/ui/LoadingDots';
import { AccountPageHeader } from '../../shared/ui/AccountPageHeader';
import type { AdminAccountDto, AdminRoomDto, AdminRoomListRequest, AdminRoomListResponse, AdminRoomHistoryRequest, AdminRoomHistoryResponse } from '@ticktale/protocol';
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
import { closeRoom, listAccounts, listRooms, listRoomHistory, resetAccountPassword, updateAccountEmail, updateAccountStatus } from './remoteTransport';
import { historyStatus, RoomGames, RoomHistory, RoomOverview } from './RoomHistory';
import { AdmissionPanel } from './AdmissionPanel';
import { AiPresets } from './AiPresets';
import { AiTrial } from './AiTrial';
import { AvatarFrames } from './AvatarFrames';
import { BubbleThemes } from './BubbleThemes';
import { CardBacks } from './CardBacks';
import { AdminNotices } from './AdminNotices';
import { ServerStatus } from './ServerStatus';
import { VoiceAdmin } from './VoiceAdmin';
import { FilteredGames, GameArchive } from '../records/GameArchive';
import { ArchiveDetail } from '../records/ArchiveDetail';
import { beijingTime, type Destination } from './activity';
import { DataCenter } from './DataCenter';
import { AccountStorySaves } from './AccountStorySaves';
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
type Data = { kind: 'accounts'; rows: AdminAccountDto[]; total: number }
  | { kind: 'rooms'; rows: AdminRoomDto[]; total: number; overview: AdminRoomListResponse['overview'] }
  | { kind: 'history'; rows: AdminRoomHistoryResponse['rooms']; total: number; overview: AdminRoomHistoryResponse['overview'] };
type LoadState =
  | { status: 'loading'; resource: string; data?: Data }
  | { status: 'ready'; resource: string; data: Data }
  | { status: 'error'; resource: string; message: string; data?: Data };

const accountFilters = { search: '', query: '', status: '', offset: 0 };
const roomKinds: Record<string, string> = { guest: '含游客', mixed: '账号与游客同桌', 'guest-only': '仅游客', account: '无游客', ai: '含 AI' };
const roomFilters = { ...accountFilters, kind: '', history: false };
function roomMembers(room: AdminRoomDto) {
  return [`${room.memberCount} 名成员`, room.guestCount && `游客 ${room.guestCount}`, room.aiCount && `AI ${room.aiCount}`,
    room.peakMembers && `峰值 ${room.peakMembers} 人`].filter(Boolean).join(' · ');
}
function roomStarter(room: AdminRoomDto) {
  return room.starterDisplayName || (room.status === 'lobby' ? '尚未开局' : '未记录');
}
function roomStoryteller(room: AdminRoomDto) {
  if (room.storyteller.kind === 'ai') return 'AI 说书人';
  return room.starterDisplayName ? '真人说书人' : '说书人 ' + (room.storytellerDisplayName || '暂无');
}
const validAccountFilters = (value: unknown): value is typeof accountFilters => isRecord(value)
  && isString(value.search) && isString(value.query) && isString(value.status) && ['', 'active', 'disabled'].includes(value.status) && isOffset(value.offset);
const validRoomFilters = (value: unknown): value is typeof roomFilters => isRecord(value)
  && isString(value.search) && isString(value.query) && value.query.length <= 64
  && isString(value.kind) && (!value.kind || Object.hasOwn(roomKinds, value.kind))
  && typeof value.history === 'boolean' && isString(value.status)
  && (!value.status || Object.hasOwn(value.history ? historyStatus : roomStatus, value.status)) && isOffset(value.offset);

export function AdminPage({ profile, onHome }: { profile: UserProfile; onHome(): void }) {
  if (profile.role !== 'admin') return <main className="account-main"><EmptyState icon={<ShieldClose size={30} />} title="没有后台管理权限" description="请使用管理员账号登录。" /><button className="button button--secondary" onClick={onHome}>返回上一页</button></main>;
  const scope = location.hash.slice(1).split(/[/?]/)[0] === 'admin' ? `admin:${profile.id}` : undefined;
  return <ViewStateProvider key={profile.id} scope={scope}><AdminWorkspace profile={profile} onHome={onHome} /></ViewStateProvider>;
}
function AdminWorkspace({ profile, onHome }: { profile: UserProfile; onHome(): void }) {
  const compact = useViewportMatch(compactViewportQuery);
  const [tab, setTab] = useHashTab('admin', adminTabFromHash, 'accounts');
  const [gameId, setGameId] = useState('');
  const [storyUser, setStoryUser] = useState('');
  const [linked, setLinked] = useState<Destination | null>(null);
  const [archiveDenied, setArchiveDenied] = useState(false);
  const revokeArchive = useCallback(() => { clearPermission(); setArchiveDenied(true); }, []);
  const panel = useRef<HTMLElement>(null);
  const [accounts, setAccounts] = useViewState('accounts', accountFilters, validAccountFilters);
  const [rooms, setRooms] = useViewState('rooms', roomFilters, validRoomFilters);
  const { search, query, status, offset } = tab === 'rooms' ? rooms : accounts;
  const kind = tab === 'rooms' ? rooms.kind : '';
  const inHistory = tab === 'rooms' && rooms.history;
  const [autoRefresh, setAutoRefresh] = useState(true);
  function updateList(values: Partial<typeof accountFilters>) {
    if (tab === 'rooms') setRooms(current => ({ ...current, ...values }));
    else setAccounts(current => ({ ...current, ...values }));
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
  const resource = JSON.stringify([tab, query, status, kind, offset, inHistory]);
  useEffect(() => {
    if (archiveDenied || (tab !== 'accounts' && tab !== 'rooms') || (tab === 'rooms' && linked)) return;
    let active = true;
    const generation = accessGeneration.current;
    reading.current = true;
    setState(current => ({ status: 'loading', resource, data: current.resource === resource && 'data' in current ? current.data : undefined }));
    const filters = { query, kind: (kind || undefined) as AdminRoomListRequest['kind'], offset, limit: PAGE_SIZE };
    const request: Promise<Data> = tab === 'accounts'
      ? listAccounts({ query, ...(status ? { status: status as 'active' | 'disabled' } : {}), offset, limit: PAGE_SIZE }).then(result => ({ kind: 'accounts', rows: result.accounts, total: result.total }))
      : inHistory ? listRoomHistory({ ...filters, status: (status || undefined) as AdminRoomHistoryRequest['status'] })
        .then(result => ({ kind: 'history', rows: result.rooms, total: result.total, overview: result.overview }))
      : listRooms({ ...filters, status: (status || undefined) as AdminRoomDto['status'] | undefined })
        .then(result => ({ kind: 'rooms', rows: result.rooms, total: result.total, overview: result.overview }));
    void request.then(data => {
      if (!active || generation !== accessGeneration.current) return;
      if (tab === 'rooms' && offset > 0 && offset >= data.total) {
        setOffset(Math.max(0, Math.floor((data.total - 1) / PAGE_SIZE) * PAGE_SIZE));
        return;
      }
      reading.current = false;
      setState({ status: 'ready', resource, data });
    }, error => {
      if (!active || generation !== accessGeneration.current) return;
      if (error instanceof HttpFailure && [401, 403].includes(error.status)) { revokeArchive(); return; }
      reading.current = false;
      setState(current => ({ status: 'error', resource, message: '暂时无法读取管理数据，请重试。', data: current.resource === resource && 'data' in current ? current.data : undefined }));
    });
    return () => { active = false; };
  }, [tab, query, status, kind, offset, resource, revision, archiveDenied, inHistory, linked]);
  useEffect(() => {
    if (tab !== 'rooms' || inHistory || !autoRefresh || linked || archiveDenied || action || busy) return;
    function poll() { if (!document.hidden) refresh(); }
    const timer = window.setInterval(poll, 15_000);
    document.addEventListener('visibilitychange', poll);
    return () => { window.clearInterval(timer); document.removeEventListener('visibilitychange', poll); };
  }, [tab, inHistory, autoRefresh, linked, archiveDenied, action, busy]);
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
    setLinked(null);
    if (next === tab) return;
    preservePanelViewport(panel.current);
    setState({ status: 'loading', resource: '' });
    setGameId(''); setStoryUser(''); setTab(next); setViewed(null);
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
        await closeRoom(action.room.id, action.room.instanceId);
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
      if (error instanceof HttpFailure && [401, 403].includes(error.status)) revokeArchive();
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
  const statusOptions: Record<string, string> = inHistory ? historyStatus : tab === 'rooms'
    ? { lobby: roomStatus.lobby, playing: roomStatus.playing, finished: roomStatus.finished } : { active: '正常', disabled: '已停用' };
  const accountActions = (account: AdminAccountDto) => <div className="admin-table__row-actions"><button className="button button--ghost" type="button" onClick={() => setViewed({ id: account.id, displayName: account.displayName })}>查看主页</button>
            <button className="button button--ghost" type="button" onClick={() => setStoryUser(account.username)}>线下存档</button>
            <button className="button button--ghost" type="button" disabled={stale || busy || account.role === 'admin' && account.id !== profile.id} title={account.role === 'admin' && account.id !== profile.id ? '不能修改其他管理员的邮箱' : undefined} onClick={() => openEmail(account)}>改邮箱</button>
            <button className="button button--ghost" type="button" disabled={stale || busy || account.role === 'admin' && account.id !== profile.id} title={account.role === 'admin' && account.id !== profile.id ? '不能重置其他管理员的密码' : undefined} onClick={() => openPassword(account)}>重置密码</button>
            <button type="button" className={`button ${account.status === 'active' ? 'button--danger' : 'button--secondary'}`} disabled={stale || busy || account.status === 'active' && (account.id === profile.id || account.role === 'admin')} title={account.status === 'active' && account.role === 'admin' ? '不能停用管理员账号' : undefined} onClick={() => confirm({ kind: 'account', account })}>{account.status === 'active' ? '停用账号' : '启用账号'}</button></div>;
  function openGame(id: string) { changeTab('games'); setGameId(id); }
  function openLinkedGame(gameId: string) { setLinked({ view: 'detail', gameId }); }
  function openDebug(id: string) { changeTab('traces'); setGameId(id); }
  const roomAction = (room: AdminRoomDto) => <>
    {room.gameIds ? <RoomGames ids={room.gameIds} open={openLinkedGame} />
      : <button type="button" className="text-button" onClick={() => setLinked({ view: 'games', mode: 'room', roomId: room.id })}>同房号对局</button>}
    <button type="button" className="button button--danger" disabled={stale || busy || room.status === 'closed'} onClick={() => confirm({ kind: 'room', room })}>{room.status === 'closed' ? '已关闭' : '解散房间'}</button>
  </>;
  function filterSelect(label: string, options: Record<string, string>, fallback: string, value: string, choose: (value: string) => void) {
    const choices = Object.entries({ '': fallback, ...options });
    return compact ? <CompactMenu title={label} trigger={<>{options[value] ?? fallback}<ChevronDown size={15} /></>}>
      {choices.map(([key, text]) => <button type="button" key={key} aria-pressed={value === key} onClick={() => choose(key)}>{text}</button>)}
    </CompactMenu> : <Field label={label}><select value={value} onChange={event => choose(event.target.value)}>
      {choices.map(([key, text]) => <option key={key} value={key}>{text}</option>)}
    </select></Field>;
  }
  const searchLabel = tab === 'rooms' ? '搜索房间' : '搜索账号';

  return <main className="account-main admin-page account-section-page">
    <AccountPageHeader title="后台管理" description={<>账号、房间、<em>对局记录</em>与系统服务管理。</>} onHome={onHome}
      actions={<span className="admin-identity"><Shield size={16} />{profile.displayName}</span>} />
    <div className="admin-layout">
    <AdminNavigation tab={tab} onChange={changeTab} />
    <section ref={panel} className="admin-body panel" role="tabpanel" id={`admin-panel-${tab}`} aria-labelledby={`admin-tab-${tab}`} aria-busy={!archiveDenied && !linked && (tab === 'accounts' || tab === 'rooms') ? loading : undefined}>
      {archiveDenied ? <p role="alert">管理权限已失效，请重新登录管理员账号。</p>
        : linked?.view === 'detail' ? <ArchiveDetail gameId={linked.gameId} backLabel={tab === 'rooms' ? '返回房间管理' : storyUser ? '返回线下存档' : '返回数据中心'}
          back={() => setLinked(null)} onDenied={revokeArchive} onDebug={openDebug} />
        : linked ? <FilteredGames filter={linked} onBack={() => setLinked(null)} onDenied={revokeArchive} onDebug={openDebug} />
        : tab === 'accounts' && storyUser ? <AccountStorySaves username={storyUser} onBack={() => setStoryUser('')} onGame={openLinkedGame} onDenied={revokeArchive} />
        : tab === 'usage' ? <DataCenter onDenied={revokeArchive} explore={setLinked} navigate={changeTab}
          onRooms={() => { setRooms({ ...roomFilters, kind: 'guest' }); changeTab('rooms'); }} />
        : tab === 'voice' ? <VoiceAdmin />
        : tab === 'games' ? <GameArchive key={gameId} initialGame={gameId || undefined} onDenied={revokeArchive} onDebug={openDebug} />
        : tab === 'traces' ? <LlmRequests key={gameId} gameId={gameId} onDenied={revokeArchive} onGame={openGame} />
        : tab === 'notices' ? <AdminNotices />
        : tab === 'admission' ? <AdmissionPanel /> : tab === 'avatarFrames' ? <AvatarFrames /> : tab === 'bubbleThemes' ? <BubbleThemes /> : tab === 'cardBacks' ? <CardBacks /> : tab === 'aiPresets' ? <AiPresets /> : tab === 'aiTrial' ? <AiTrial /> : tab === 'status' ? <ServerStatus /> : <>
      <div className="records-toolbar">
        <div className="admin-section-heading"><h2>{tab === 'accounts' ? '账号管理' : '房间管理'}</h2>
          <p>{tab === 'accounts' ? '检索账号并管理资料与登录状态。' : inHistory
            ? '按最近活动排序。仅有对局记录时逐局展示，房号相同也可能来自不同房间。时间为北京时间。'
            : '按最近更新时间排序，时间为北京时间。'}</p>
        </div>
      </div>
      {tab === 'rooms' && <div className="admin-room-tabs" role="group" aria-label="房间范围">
        {[false, true].map(history => <button key={String(history)} type="button" aria-pressed={inHistory === history}
          onClick={() => { if (history !== inHistory) setRooms({ ...rooms, history, status: '', offset: 0 }); }}>
          {history ? '历史房间' : '当前房间'}
        </button>)}
        {!inHistory && <label><input type="checkbox" checked={autoRefresh} onChange={event => setAutoRefresh(event.target.checked)} />每 15 秒刷新</label>}
      </div>}
      {data && data.kind !== 'accounts' && <RoomOverview total={data.total} overview={data.overview} />}
      <form className={tab === 'rooms' ? 'admin-filters room-filters' : 'admin-filters'} onSubmit={event => {
        event.preventDefault();
        const nextQuery = tab === 'rooms' ? search.trim().replace(/^#(?=\d+$)/, '') : search.trim();
        if (nextQuery === query && offset === 0) { refresh(); return; }
        updateList({ query: nextQuery, offset: 0 });
      }}>
        <Field label={searchLabel}><div className="admin-search">
          <input type="search" maxLength={64} placeholder={tab === 'rooms' ? '房号、房名、成员或剧本' : compact ? '搜索账号' : '用户名、昵称或邮箱'}
            value={search} onChange={event => updateList({ search: event.target.value })} />
          <button type="submit" className="button button--secondary" aria-label={searchLabel}><Search size={17} /></button>
        </div></Field>
        {filterSelect('状态筛选', statusOptions, '全部状态', status, status => updateList({ status, offset: 0 }))}
        {tab === 'rooms' && filterSelect('房间成员', roomKinds, '全部成员', kind, kind => setRooms({ ...rooms, kind, offset: 0 }))}
        {tab === 'rooms' && (status || kind || query) && <button className="text-button" type="button" onClick={() => setRooms({ ...roomFilters, history: inHistory })}>清除筛选</button>}
        <button type="button" aria-label="刷新列表" className="button button--ghost refresh-button" disabled={loading || busy} aria-busy={loading} onClick={refresh}><RefreshCw className={loading ? 'spin' : undefined} size={16} />{!compact && '刷新列表'}</button>
      </form>
      {loading && !data && <LoadingDots label={`正在读取${tab === 'accounts' ? '账号' : '房间'}…`} />}
      {state.resource === resource && state.status === 'error' && <div className="records-message" role="alert"><p>{state.message}</p><button type="button" className="button button--secondary" onClick={refresh}>重新加载</button></div>}
      {data && <>{data.rows.length === 0 ? <EmptyState title={tab === 'accounts' ? '没有符合条件的账号' : '没有符合条件的房间'} description="试试其他搜索条件，或稍后刷新列表。" />
        : data.kind === 'history' ? <RoomHistory compact={compact} rows={data.rows} open={openLinkedGame} />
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
          </li>) : data.rows.map(room => <li key={room.instanceId ?? room.id}>
            <CompactMenu title={room.title} className="management-row" trigger={<>
              <span><strong>{room.title} · #{room.id}</strong>
                <small>房主 {room.hostDisplayName || '暂无'}{room.status !== 'lobby' && <> · 开局人 <b className="archive-starter">{roomStarter(room)}</b></>}</small>
                <small>{room.script?.name ?? '未选剧本'} · {room.occupiedSeats}/{room.seatCount} 座 · {roomMembers(room)}</small>
              </span>
              <small className={room.hasActiveGame ? 'ok' : ''}>{roomStatus[room.status]}</small><ChevronRight size={15} />
            </>}>
              <p>房间号 {room.id} · {roomStatus[room.status]}</p>
              <p>创建于 {beijingTime(room.createdAt)} · 更新于 {beijingTime(room.updatedAt)}</p>
              <p>已发牌 {room.gameIds?.length ?? 0} 局</p>
              <p>房主　{room.hostDisplayName ?? '暂无'}</p>
              {room.status !== 'lobby' && <p>开局人　{roomStarter(room)}</p>}
              <p>{roomStoryteller(room)}</p>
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
        : <div className="admin-table-wrap"><table className="admin-table admin-rooms" aria-label="联机房间">
          <thead><tr><th>房间 / 房主</th><th>开局人</th><th>状态 / 更新</th><th>剧本 / 入座</th><th>成员</th><th className="admin-table__actions">操作</th></tr></thead>
          <tbody>{data.rows.map(room => <tr key={room.instanceId ?? room.id}>
            <td><strong className="admin-table__primary">{room.title}</strong><small>#{room.id} · 房主 {room.hostDisplayName ?? '暂无'}</small></td>
            <td><span className={room.starterDisplayName ? 'archive-starter' : 'admin-table__muted'}>{roomStarter(room)}</span>
              <small>{roomStoryteller(room)}</small></td>
            <td><span className={`admin-badge ${room.hasActiveGame ? 'admin-badge--active' : ''}`}>{roomStatus[room.status]}</span>
              <small>创建 {beijingTime(room.createdAt)}</small><small>更新 {beijingTime(room.updatedAt)}</small></td>
            <td>{room.script?.name ?? '未选剧本'}<small>{room.occupiedSeats}/{room.seatCount} 座</small></td>
            <td>{roomMembers(room)}<small>{room.gameIds?.length ?? 0} 局</small></td>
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
