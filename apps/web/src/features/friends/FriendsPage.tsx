import { useCopy } from '../../shared/i18n';
import { isHumanStoryteller } from '../../shared/roomIdentity';
import { useCallback, useEffect, useRef, useState } from 'react';
import type { ReactNode } from 'react';
import type { AvatarFrameDto, FriendSearchResultDto, PublicAccountProfileDto } from '@ticktale/protocol';
import { Check, DoorOpen, Inbox, LoaderCircle, PencilLine, RefreshCw, Search, UserPlus, Users, Bell } from 'lucide-react';
import { AccountPageHeader } from '../../shared/ui/AccountPageHeader';
import { EmptyState } from '../../shared/ui/EmptyState';
import { LoadingDots } from '../../shared/ui/LoadingDots';
import { Field } from '../../shared/ui/Field';
import { Modal } from '../../shared/ui/Modal';
import { notify } from '../../shared/ui/useToast';
import { MotionTabs } from '../../shared/motion';
import type { RoomEntry, UserProfile } from '../../shared/types';
import { FramedAvatar } from '../account/FramedAvatar';
import { PlayerProfileModal } from '../account/PlayerProfileModal';
import { useAvatarFrames } from '../account/useAvatarFrames';
import { forgetFriendRemark, remarkName, replaceRemarksFromFriends, setRemarkInStore, useRemarkName, useRemarkVersion } from './remarkStore';
import { friendsApi, friendsChanged } from './remoteTransport';

export type FriendsTab = 'friends' | 'requests' | 'search' | 'invitations';
type Snapshot = { list: Awaited<ReturnType<typeof friendsApi.list>>; requests: Awaited<ReturnType<typeof friendsApi.requests>>; invitations: Awaited<ReturnType<typeof friendsApi.invitations>> };
type Confirm = { kind: 'send' | 'remove'; profile: PublicAccountProfileDto };
type Remark = { profile: PublicAccountProfileDto; value: string };
const date = (time: number) => new Intl.DateTimeFormat('zh-CN', { month: 'long', day: 'numeric' }).format(time);
const errorText = (error: unknown) => error instanceof Error ? error.message : '操作未完成，请稍后重试。';
const MAX_REMARK_CODE_POINTS = 24;
/** 十分钟内解析过会话即视为在线；服务端只给原始时间戳，窗口由前端判定。 */
const ONLINE_WINDOW_MS = 10 * 60_000;
const isOnline = (lastActiveAt: number | null, now: number) => lastActiveAt !== null && now - lastActiveAt <= ONLINE_WINDOW_MS;
const remarkTooLong = (value: string) => [...value.normalize('NFC').trim()].length > MAX_REMARK_CODE_POINTS;
const invalidRemark = (value: string) => remarkTooLong(value) || /[\p{Cc}\p{Cf}\p{Cs}\p{Zl}\p{Zp}]/u.test(value);

function Person({ profile, frames, detail, onView, children }: {
  profile: PublicAccountProfileDto; frames?: Map<string, AvatarFrameDto>; detail?: ReactNode; onView(): void; children: ReactNode;
}) {
  const name = useRemarkName(profile.id, profile.displayName);
  return <li className="friend-row">
    <button type="button" className="friend-person" onClick={onView} aria-label={`查看${name}的主页`}>
      <FramedAvatar profile={{ ...profile, avatar: profile.avatar ?? undefined }} frame={frames?.get(profile.avatarFrameId ?? '')} size={48} />
      <span className="friend-person__text"><strong>{name}</strong><span>@{profile.username}</span></span>
    </button>
    {detail && <div className="friend-row__detail">{detail}</div>}
    <div className="friend-row__actions">{children}</div>
  </li>;
}

export function FriendsPage({ profile, activeRoom, onHome, onResume, onEnterRoom, tab: selectedTab, onTabChange }: {
  tab?: FriendsTab; onTabChange?(tab: FriendsTab): void;
  profile: UserProfile; activeRoom: RoomEntry | null; onHome(): void; onResume(): void; onEnterRoom(room: RoomEntry): void;
}) {
  const { t } = useCopy();
  const [localTab, setTab] = useState<FriendsTab>('friends');
  const tab = selectedTab ?? localTab;
  const changeTab = onTabChange ?? setTab;
  const [data, setData] = useState<Snapshot>();
  const [loading, setLoading] = useState(true);
  const [loadError, setLoadError] = useState('');
  const [busy, setBusy] = useState(false);
  const [query, setQuery] = useState('');
  const [filter, setFilter] = useState('');
  const [results, setResults] = useState<FriendSearchResultDto[]>();
  const [searching, setSearching] = useState(false);
  const [searchedQuery, setSearchedQuery] = useState('');
  const [searchError, setSearchError] = useState('');
  const [viewed, setViewed] = useState<PublicAccountProfileDto>();
  const [confirm, setConfirm] = useState<Confirm>();
  const [message, setMessage] = useState('');
  const [remark, setRemark] = useState<Remark>();
  const [now, setNow] = useState(Date.now());
  const frames = useAvatarFrames();
  useRemarkVersion();
  const alive = useRef(true);
  const loadSequence = useRef(0);
  const searchSequence = useRef(0);
  const writing = useRef(false);

  const refresh = useCallback(async () => {
    const sequence = ++loadSequence.current;
    setLoading(true); setLoadError('');
    try {
      const [list, requests, invitations] = await Promise.all([friendsApi.list(), friendsApi.requests(), friendsApi.invitations()]);
      if (alive.current && sequence === loadSequence.current) {
        setData({ list, requests, invitations });
        replaceRemarksFromFriends(profile.id, list.friends);
        // Reconcile retained search cards with this newer authoritative snapshot.
        const friendIds = new Set(list.friends.map(friend => friend.profile.id));
        const incomingIds = new Set(requests.incoming.map(request => request.from.id));
        const outgoingIds = new Set(requests.outgoing.map(request => request.to.id));
        setResults(previous => previous?.map(result => ({ ...result, relation: friendIds.has(result.profile.id) ? 'friend' : incomingIds.has(result.profile.id) ? 'incoming' : outgoingIds.has(result.profile.id) ? 'outgoing' : 'none' })));
      }
    } catch (failure) { if (alive.current && sequence === loadSequence.current) setLoadError(errorText(failure)); }
    finally { if (alive.current && sequence === loadSequence.current) setLoading(false); }
  }, [profile.id]);
  useEffect(() => {
    alive.current = true; void refresh();
    const onFocus = () => { if (!writing.current) void refresh(); };
    window.addEventListener('focus', onFocus);
    window.addEventListener('ticktale:friends-changed', onFocus);
    const timer = window.setInterval(() => setNow(Date.now()), 1000);
    return () => { alive.current = false; loadSequence.current++; searchSequence.current++; clearInterval(timer); window.removeEventListener('focus', onFocus); window.removeEventListener('ticktale:friends-changed', onFocus); };
  }, [refresh]);

  async function search() {
    const normalized = query.normalize('NFC').trim();
    if (!normalized || normalized.length > 32 || /[\p{Cc}\p{Cf}\p{Cs}\p{Zl}\p{Zp}]/u.test(normalized)) { setSearchError('请输入 1–32 个字符的用户名或昵称。'); return; }
    const sequence = ++searchSequence.current;
    setSearching(true); setSearchError('');
    if (normalized !== searchedQuery) setResults(undefined);
    setSearchedQuery(normalized);
    try {
      const found = await friendsApi.search(normalized);
      if (alive.current && sequence === searchSequence.current) setResults(found.results.filter(result => result.profile.id !== profile.id));
    } catch (failure) { if (alive.current && sequence === searchSequence.current) setSearchError(errorText(failure)); }
    finally { if (alive.current && sequence === searchSequence.current) setSearching(false); }
  }

  async function act(operation: () => Promise<unknown>, success: string, after?: () => void) {
    if (writing.current) return;
    writing.current = true; setBusy(true);
    // A response to an older search must not replace the newly changed relation.
    searchSequence.current++; setSearching(false);
    try {
      await operation();
      if (!alive.current) return;
      setConfirm(undefined); notify(success, 'success'); after?.();
      await refresh();
      friendsChanged();
    } catch (failure) { if (alive.current) notify(errorText(failure), 'error'); }
    finally { writing.current = false; if (alive.current) setBusy(false); }
  }
  function ask(kind: Confirm['kind'], target: PublicAccountProfileDto) { setMessage(''); setConfirm({ kind, profile: target }); }
  const incoming = data?.requests.incoming ?? [];
  const invitations = data?.invitations.incoming.filter(item => item.expiresAt > now) ?? [];
  const tabs: { id: FriendsTab; label: string; icon: ReactNode; count?: number }[] = [
    { id: 'friends', label: t('我的好友'), icon: <Users size={17} />, count: data?.list.total },
    { id: 'requests', label: t('好友申请'), icon: <Inbox size={17} />, count: incoming.length },
    { id: 'search', label: t('添加好友'), icon: <UserPlus size={17} /> },
    { id: 'invitations', label: t('对局邀请'), icon: <Bell size={17} />, count: invitations.length },
  ];
  const visibleFriends = data?.list.friends.filter(friend => `${friend.profile.displayName} ${remarkName(friend.profile.id, friend.profile.displayName)} ${friend.profile.username}`.toLocaleLowerCase().includes(filter.trim().toLocaleLowerCase())) ?? [];
  const disabled = busy || loading || !!loadError;
  return <main className="account-main friends-page account-section-page">
    <AccountPageHeader title={t('钟楼好友')} description={t('管理好友、处理申请，或邀请同伴加入房间。')} onHome={onHome}
      actions={<button aria-busy={loading} type="button" className="button button--secondary refresh-button" disabled={busy || loading} onClick={() => void refresh()}><RefreshCw size={16} className={loading ? 'spin' : ''} />{t('刷新')}</button>} />
    {activeRoom && <div className="resume-banner"><DoorOpen size={22} /><div><strong>{t('邀请好友加入你的房间')}</strong><p>{activeRoom.title} · {activeRoom.id}</p></div><button className="button button--secondary" type="button" onClick={onResume}>{t('返回房间')}</button></div>}
    <section className="friends-workspace" aria-label={t('好友管理')}>
      <MotionTabs activeKey={tab} label={t('好友功能')} className="friends-tabs">{tabs.map(item => <button type="button" role="tab" id={`friends-tab-${item.id}`} aria-controls={`friends-panel-${item.id}`} aria-selected={tab === item.id} tabIndex={tab === item.id ? 0 : -1} key={item.id} onClick={() => changeTab(item.id)}>{item.icon}<span>{item.label}</span>{!!item.count && <span className="friend-count">{item.count}</span>}</button>)}</MotionTabs>
      <div className="friends-content" role="tabpanel" id={`friends-panel-${tab}`} aria-labelledby={`friends-tab-${tab}`} aria-busy={loading}>
        {loadError && <div className="friends-load-error" role="alert"><p>{loadError}</p><button className="button button--secondary" type="button" onClick={() => void refresh()} disabled={loading || busy}>{t('重新加载')}</button></div>}
        {loading && !data && <LoadingDots label={t('正在更新好友信息…')} fill />}
        {data && <>
          {tab === 'friends' && <>
            <div className="friends-toolbar"><div><h2>{t('我的好友')}</h2><p className="muted">{data.list.total} / {data.list.limit} {t('位好友')}</p></div><Field label={t('筛选好友')}><input type="search" value={filter} placeholder={t('输入昵称、备注或用户名')} onChange={event => setFilter(event.target.value)} /></Field></div>
            {data.list.friends.length === 0 ? <div className="friends-empty"><EmptyState icon={<Users size={32} />} title={t('还没有好友')} description={t('搜索熟悉的玩家，发送一份好友申请。')} /><button className="button button--primary" type="button" onClick={() => changeTab('search')}><UserPlus size={17} />{t('寻找好友')}</button></div> : visibleFriends.length === 0 ? <EmptyState title={t('没有匹配的好友')} description={t('试试其他昵称或用户名。')} /> : <ul className="friend-list">{visibleFriends.map(friend => <Person key={friend.profile.id} profile={friend.profile} frames={frames} onView={() => setViewed(friend.profile)} detail={<span><span className={`friend-status${isOnline(friend.lastActiveAt, now) ? ' friend-status--online' : ''}`}>{isOnline(friend.lastActiveAt, now) ? t('10 分钟内活跃') : t('离线')}</span>{date(friend.friendsSince)} {t('成为好友')}</span>}>
              {activeRoom && <button className="button button--secondary" disabled={disabled} type="button" onClick={() => void act(() => friendsApi.invite(friend.profile.id), `已邀请${remarkName(friend.profile.id, friend.profile.displayName)}加入房间`)}>{t('邀请入房')}</button>}
              <button className="button button--ghost" type="button" disabled={disabled} aria-label={`设置${remarkName(friend.profile.id, friend.profile.displayName)}的备注`} onClick={() => setRemark({ profile: friend.profile, value: friend.remark ?? '' })}><PencilLine size={16} />{t('备注')}</button>
              <button className="button button--ghost" type="button" disabled={disabled} aria-label={`删除好友${remarkName(friend.profile.id, friend.profile.displayName)}`} onClick={() => ask('remove', friend.profile)}>{t('删除')}</button>
            </Person>)}</ul>}
            {!activeRoom && data.list.friends.length > 0 && <p className="friends-footnote">{t('创建或加入房间后，即可在这里邀请好友同玩。')}</p>}
          </>}
          {tab === 'requests' && <>
            <h2>{t('收到的申请')} <span className="muted">{incoming.length} / {data.requests.incomingLimit}</span></h2>
            {incoming.length ? <ul className="friend-list">{incoming.map(request => <Person key={request.id} profile={request.from} frames={frames} onView={() => setViewed(request.from)} detail={<><p>{request.message || '想和你成为钟楼好友'}</p><span>{date(request.createdAt)} {t('发来申请')}</span></>}>
              <button className="button button--ghost" type="button" disabled={disabled} aria-label={`拒绝${remarkName(request.from.id, request.from.displayName)}的申请`} onClick={() => void act(() => friendsApi.decline(request.id), '已拒绝好友申请')}>{t('拒绝')}</button>
              <button className="button button--primary" type="button" disabled={disabled} aria-label={`接受${remarkName(request.from.id, request.from.displayName)}的申请`} onClick={() => void act(() => friendsApi.accept(request.id), `已和${remarkName(request.from.id, request.from.displayName)}成为好友`)}>{t('接受')}</button>
            </Person>)}</ul> : <EmptyState title={t('没有待处理的申请')} description={t('新的好友申请会出现在这里。')} />}
            <h2 className="friends-section-title">{t('已发出的申请')} <span className="muted">{data.requests.outgoing.length} / {data.requests.outgoingLimit}</span></h2>
            {data.requests.outgoing.length ? <ul className="friend-list">{data.requests.outgoing.map(request => <Person key={request.id} profile={request.to} frames={frames} onView={() => setViewed(request.to)} detail={<><p>{request.message || t('等待对方回应')}</p><span>{date(request.createdAt)} {t('发出')}</span></>}><button className="button button--secondary" type="button" disabled={disabled} onClick={() => void act(() => friendsApi.cancel(request.id), '已撤回好友申请', () => setResults(previous => previous?.map(result => result.profile.id === request.to.id ? { ...result, relation: 'none' } : result)))}>{t('撤回申请')}</button></Person>)}</ul> : <p className="muted">{t('暂无发出的申请。')}</p>}
          </>}
          {tab === 'search' && <>
            <h2>{t('查找玩家')}</h2><p className="muted">{t('按用户名前缀或昵称搜索，最多显示 20 位玩家。')}</p>
            <form className="friends-search" onSubmit={event => { event.preventDefault(); void search(); }}><Field label={t('用户名或昵称')}><input type="search" maxLength={32} value={query} placeholder={t('输入用户名或昵称')} onChange={event => { searchSequence.current++; setSearching(false); setQuery(event.target.value); setResults(undefined); setSearchError(''); }} /></Field><button className="button button--primary" type="submit" disabled={disabled || searching || !query.trim()}>{searching ? <LoaderCircle size={17} className="spin" /> : <Search size={17} />}{t('搜索玩家')}</button></form>
            {searchError && <p role="alert" className="inline-error">{searchError}</p>}
            {searching && !results && <LoadingDots label={t('正在寻找玩家…')} />}
            {results && <p className="friends-footnote" role="status">“{searchedQuery}” 的搜索结果 · {results.length} {t('位玩家')}</p>}
            {results?.length === 0 && <EmptyState title={t('没有找到这位玩家')} description={t('检查拼写，或换一个昵称再试。')} />}
            {!results && !searching && !searchError && <EmptyState icon={<Search size={32} />} title={t('输入用户名或昵称开始查找')} description={t('找到玩家后，可先查看主页，再发送申请。')} />}
            {results && <ul className="friend-list">{results.map(result => <Person key={result.profile.id} profile={result.profile} frames={frames} onView={() => setViewed(result.profile)}>
              {result.relation === 'none' ? <button className="button button--secondary" type="button" disabled={disabled || searching || data.list.total >= data.list.limit || data.requests.outgoing.length >= data.requests.outgoingLimit} aria-label={`添加${remarkName(result.profile.id, result.profile.displayName)}为好友`} onClick={() => ask('send', result.profile)}><UserPlus size={16} />{t('添加好友')}</button> : result.relation === 'incoming' ? <button className="button button--secondary" type="button" onClick={() => changeTab('requests')}>{t('处理申请')}</button> : <span className="friend-relation"><Check size={16} />{result.relation === 'friend' ? t('已是好友') : t('已申请')}</span>}
            </Person>)}</ul>}
            {data.list.total >= data.list.limit && <p className="inline-error">好友数量已达上限，请先整理好友列表。</p>}
            {data.requests.outgoing.length >= data.requests.outgoingLimit && <p className="inline-error">发出的申请已达上限，可在好友申请中撤回旧申请。</p>}
          </>}
          {tab === 'invitations' && <>
            <h2>{t('收到的对局邀请')}</h2><p className="muted">{t('接受后直接加入好友的房间，无需输入密钥。')}</p>
            {activeRoom && <p className="friends-footnote">{t('你已在一个房间中。加入其他房间前，请先返回原房间并退出。')}</p>}
            {invitations.length ? <ul className="friend-list">{invitations.map(invitation => <Person key={invitation.id} profile={invitation.from} frames={frames} onView={() => setViewed(invitation.from)} detail={<><p>{invitation.room.title}</p><span>{t('房间')} {invitation.room.id} · {invitation.room.memberCount}/{invitation.room.memberLimit} 人 · {Math.ceil((invitation.expiresAt - now) / 60000)} 分钟内有效</span></>}>
              <button className="button button--ghost" type="button" disabled={disabled} onClick={() => void act(() => friendsApi.declineInvitation(invitation.id), '已拒绝对局邀请')}>{t('拒绝')}</button>
              <button className="button button--primary" type="button" disabled={disabled || (!!activeRoom && activeRoom.id !== invitation.room.id)} onClick={() => void act(async () => {
                const { room } = await friendsApi.acceptInvitation(invitation.id);
                const member = room.members.find(item => item.accountId === profile.id);
                if (!member || room.status === 'closed') throw new Error('房间已关闭或成员状态已变化，请刷新后重试。');
                onEnterRoom({ id: room.id, title: room.title, profile, mode: 'joined', viewer: isHumanStoryteller(room, profile.id) ? 'storyteller' : member.seat === null ? 'spectator' : 'player' });
              }, '已接受邀请')}>{t('接受并加入')}</button>
            </Person>)}</ul> : <EmptyState icon={<DoorOpen size={32} />} title={t('暂无对局邀请')} description={t('好友发来的房间邀请会显示在此处。')} />}
            <h2 className="friends-section-title">{t('已发出的邀请')}</h2>
            {data.invitations.outgoing.filter(item => item.expiresAt > now).length ? <ul className="friend-list">{data.invitations.outgoing.filter(item => item.expiresAt > now).map((invitation, index) => <li className="friend-row" key={invitation.id}><div className="friend-row__detail"><strong>{invitation.room.title}</strong><p>{t('邀请')} {index + 1} · 房间 {invitation.room.id} · {Math.ceil((invitation.expiresAt - now) / 60000)} 分钟内有效</p></div><button className="button button--secondary" type="button" disabled={disabled} onClick={() => void act(() => friendsApi.cancelInvitation(invitation.id), '已撤回对局邀请')}>{t('撤回邀请')}</button></li>)}</ul> : <p className="muted">{t('暂无发出的邀请。')}</p>}
          </>}
        </>}
      </div>
    </section>
    {viewed && <PlayerProfileModal accountId={viewed.id} fallbackName={viewed.displayName} onClose={() => setViewed(undefined)} />}
    {remark && <Modal title={`设置「${remarkName(remark.profile.id, remark.profile.displayName)}」的备注`} onClose={() => setRemark(undefined)} dismissible={!busy} footer={<><button className="button button--ghost" type="button" disabled={busy} onClick={() => setRemark(undefined)}>{t('取消')}</button><button className="button button--primary" type="button" disabled={disabled || invalidRemark(remark.value)} onClick={() => {
      const target = remark.profile.id;
      const value = remark.value.normalize('NFC').trim();
      void act(() => friendsApi.updateRemark(target, value || null), value ? t('备注已更新') : t('备注已清除'), () => { setRemark(undefined); setRemarkInStore(profile.id, target, value || null); });
    }}>{busy ? t('正在保存…') : t('保存备注')}</button></>}>
      <div className="friend-remark-target"><FramedAvatar profile={{ ...remark.profile, avatar: remark.profile.avatar ?? undefined }} frame={frames?.get(remark.profile.avatarFrameId ?? '')} size={40} /><span><strong>{remark.profile.displayName}</strong><span>@{remark.profile.username}</span></span></div>
      <Field label={t('备注名称')} hint={`${[...remark.value.normalize('NFC').trim()].length}/${MAX_REMARK_CODE_POINTS} 字`}><input autoFocus value={remark.value} maxLength={48} placeholder={t('留空恢复显示对方昵称')} onChange={event => setRemark({ ...remark, value: event.target.value })} /></Field>
      {invalidRemark(remark.value) && <p role="alert" className="inline-error">备注不能超过 {MAX_REMARK_CODE_POINTS} 个字符，且不能包含特殊控制字符。</p>}
    </Modal>}
    {confirm && <Modal title={confirm.kind === 'send' ? `添加${remarkName(confirm.profile.id, confirm.profile.displayName)}为好友` : t('删除好友')} onClose={() => setConfirm(undefined)} dismissible={!busy} footer={<><button className="button button--ghost" type="button" disabled={busy} onClick={() => setConfirm(undefined)}>{t('取消')}</button><button className={`button button--${confirm.kind === 'send' ? 'primary' : 'danger'}`} type="button" disabled={disabled || (confirm.kind === 'send' && ([...message.normalize('NFC').trim()].length > 80 || /[\p{Cc}\p{Cf}\p{Cs}\p{Zl}\p{Zp}]/u.test(message)))} onClick={() => {
      const target = confirm.profile.id;
      void act(() => confirm.kind === 'send' ? friendsApi.send(target, message.normalize('NFC').trim()) : friendsApi.remove(target), confirm.kind === 'send' ? t('好友申请已发送，等待对方回应') : t('已删除好友'), () => {
        if (confirm.kind === 'remove') forgetFriendRemark(profile.id, target);
        setResults(previous => previous?.map(result => result.profile.id === target ? { ...result, relation: confirm.kind === 'send' ? 'outgoing' : 'none' } : result));
      });
    }}>{busy ? t('正在处理…') : confirm.kind === 'send' ? t('发送申请') : t('确认删除')}</button></>}>
      {confirm.kind === 'send' ? <><p>给 {remarkName(confirm.profile.id, confirm.profile.displayName)} 留句话，让对方认出你。</p><Field label={t('申请附言（选填）')} hint={`${[...message.normalize('NFC').trim()].length}/80 字`}><input value={message} maxLength={160} placeholder={t('你好，我们在钟楼见过…')} onChange={event => setMessage(event.target.value)} /></Field>{([...message.normalize('NFC').trim()].length > 80 || /[\p{Cc}\p{Cf}\p{Cs}\p{Zl}\p{Zp}]/u.test(message)) && <p role="alert" className="inline-error">附言不能超过 80 个字符，且不能包含特殊控制字符。</p>}</> : <p>确定删除好友「{remarkName(confirm.profile.id, confirm.profile.displayName)}」吗？删除后将解除好友关系并取消待处理的房间邀请，如需恢复需重新申请。</p>}
      {loadError && <p role="alert" className="inline-error">{loadError} 请关闭弹窗后重新加载。</p>}
    </Modal>}
  </main>;
}
