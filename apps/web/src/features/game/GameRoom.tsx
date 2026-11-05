import { GameSky, useSkyPhase } from './GameSky';
import { NightInformationNotice } from './night/NightInformation';
import { canViewGrimoire } from './night/SpyAction';
import { useEffect, useMemo, useRef, useState, useSyncExternalStore } from 'react';
import { ArrowLeft, BookOpen, Check, Copy, Eye, Moon, Shield, Sun, Trophy, UserRound, Users } from 'lucide-react';
import type { RoomEntry } from '../../shared/types';
import { AppHeader, EmptyState, Modal, useToast } from '../../shared/ui';
import { MotionTabs, usePanelMotion } from '../../shared/motion';
import { recordDemoMatch } from '../../shared/matchHistory';
import { createDemoAdapter } from './demoAdapter';
import { createRemoteAdapter } from './remoteAdapter';
import { CATEGORY_NAMES, roleById, scriptById } from './catalog';
import type { Category } from './rules';
import type { Command, GameAdapter, RoomMember, Seat } from './model';
import { isStoryteller, remoteWriteBlocked } from './model';
import { PanelBanner } from './PanelBanner';
import { RoleIcon, RoomMembersPanel, ScriptInfo, SeatDisplaySettings, SeatRing, SelectionBanner, StaticSummary } from './StaticPanels';
import type { Selection } from './StaticPanels';
import { ChatPanel, DeclarationPanel, DecisionsPanel, LogsPanel, MyRolePanel, SettingsPanel, SettlementPanel, VotingPanel } from './GamePanels';

type Props = { room: RoomEntry; onLeave(): void; onProfile(): void; onLogout?(): void };
export function GameRoom(props: Props) {
  return <GameWorkspace {...props} />;
}

function GameWorkspace({ room, onLeave, onProfile, onLogout }: Props) {
  const adapter: GameAdapter = useMemo(() => room.demo ? createDemoAdapter(room) : createRemoteAdapter(room), [room.id, room.viewer, room.profile.id, room.demo]);
  const adapterLease = useRef<{ adapter: GameAdapter; active: boolean } | null>(null);
  useEffect(() => {
    const lease = adapterLease.current?.adapter === adapter ? adapterLease.current : { adapter, active: false };
    lease.active = true; adapterLease.current = lease;
    return () => { lease.active = false; queueMicrotask(() => { if (!lease.active) adapter.dispose?.(); }); };
  }, [adapter]);
  const snapshot = useSyncExternalStore(adapter.subscribe, adapter.getSnapshot);
  const viewRoom = room.demo ? room : { ...room, viewer: snapshot.viewer };
  const tableSnapshot = snapshot.remote ? { ...snapshot, paused: false } : snapshot;
  const phaseSky = useSkyPhase(snapshot.phase);
  const [skyPreview, setSkyPreview] = useState<'day' | 'night' | null>(null);
  const sky = skyPreview ?? phaseSky;
  useEffect(() => { setSkyPreview(null); }, [snapshot.phase]);
  const [now, setNow] = useState(Date.now());
  const [staticTab, setStaticTab] = useState<'status' | 'script' | 'members'>('status');
  const [spyView, setSpyView] = useState<{ actionId: string; previousTab: 'status' | 'script' | 'members' } | null>(null);
  const grimoireAvailable = canViewGrimoire(snapshot, now);
  const viewingGrimoire = grimoireAvailable && spyView?.actionId === snapshot.grimoire?.actionId;
  const grimoire = viewingGrimoire ? snapshot.grimoire : undefined;
  function toggleGrimoire() {
    if (viewingGrimoire && spyView) { setStaticTab(spyView.previousTab); setSpyView(null); }
    else if (grimoireAvailable && snapshot.grimoire) {
      setSpyView({ actionId: snapshot.grimoire.actionId, previousTab: staticTab }); setStaticTab('status');
      cancelAnimationFrame(navigationFrame.current ?? 0);
      navigationFrame.current = requestAnimationFrame(() => { staticPanel.current?.scrollIntoView({ behavior: 'instant', block: 'nearest' }); staticPanel.current?.focus({ preventScroll: true }); });
    }
  }
  useEffect(() => {
    if (spyView && !viewingGrimoire) { setStaticTab(spyView.previousTab); setSpyView(null); }
  }, [spyView, viewingGrimoire]);
  const [dynamicTab, setDynamicTab] = useState(room.viewer === 'storyteller' ? 'settings' : 'role');
  const [avatars, setAvatars] = useState(false);
  const [selection, setSelection] = useState<Selection | null>(null);
  const [collapsedRoleGroups, setCollapsedRoleGroups] = useState<Category[]>([]);
  const [closingSelection, setClosingSelection] = useState<Selection | null>(null);
  const [confirmation, setConfirmation] = useState<{ title: string; body: string; action(): void } | null>(null);
  const [distributionOpen, setDistributionOpen] = useState(false);
  const [managedSeat, setManagedSeat] = useState<Seat | null>(null);
  const [resultSeen, setResultSeen] = useState<number>();
  const [noticeSeen, setNoticeSeen] = useState<string>();
  const [closingNoticeId, setClosingNoticeId] = useState<string>();
  const staticPanel = useRef<HTMLElement>(null); const dynamicPanel = useRef<HTMLElement>(null); const previousPhase = useRef(snapshot.phase); const previousDay = useRef(snapshot.dayStage);
  const staticContent = useRef<HTMLDivElement>(null); const dynamicContent = useRef<HTMLDivElement>(null);
  usePanelMotion(staticContent, staticTab);
  usePanelMotion(dynamicContent, dynamicTab);
  const navigationFrame = useRef<number | undefined>(undefined);
  const selectionOrigin = useRef<{ staticTab: 'status' | 'script' | 'members'; dynamicTab: string; staticScroll: number; dynamicScroll: number; x: number; y: number; trigger: HTMLElement | null; panel: 'static' | 'dynamic' } | null>(null);
  const { notify, toast } = useToast();
  const host = isStoryteller(snapshot);
  const roomHost = snapshot.roomMembers?.some(member => member.self && member.host) ?? false;
  const [commandError, setCommandError] = useState('');
  const pendingWrite = useRef(false);
  const localCommands = new Set(['preset', 'randomize', 'selectAnswer', 'selectInformation', 'ack', 'tick']);
  function send(command: Command, message?: string) { try {
    if (snapshot.remote && !localCommands.has(command.type) && (remoteWriteBlocked(snapshot) || pendingWrite.current)) throw new Error('请等待服务器连接或上一项操作完成。');
    setCommandError('');
    const active = isStoryteller(snapshot) ? snapshot.queue.find(item => ['active', 'delegated'].includes(item.status)) : snapshot.myAction;
    const bounded = { ...command, ...(['selectAnswer', 'selectInformation', 'offer', 'submitAction', 'resolve', 'demoResolve', 'ack', 'skip'].includes(command.type) ? { actionId: command.actionId ?? active?.id } : {}), ...(['vote', 'demoVote'].includes(command.type) ? { voterId: command.voterId ?? (command.type === 'vote' ? snapshot.selfSeatId : snapshot.nomination?.order[snapshot.nomination.cursor]), voteTargetId: command.voteTargetId ?? snapshot.nomination?.targetId } : {}) };
    const result = adapter.dispatch(bounded);
    if (result && typeof result.then === 'function') {
      pendingWrite.current = true;
      void result.then(() => { if (message) notify(message, 'success'); if (command.type === 'distribute') setDistributionOpen(false); })
        .catch(error => { const text = error instanceof Error ? error.message : '操作失败，请重试'; setCommandError(text); notify(text, 'error'); })
        .finally(() => { pendingWrite.current = false; });
    } else if (message) notify(message, 'success');
    return true;
  } catch (error) { const text = error instanceof Error ? error.message : '操作失败，请重试'; setCommandError(text); notify(text, 'error'); return false; } }
  function confirm(title: string, body: string, action: () => void) { setConfirmation({ title, body, action }); }
  function leave() { confirm(room.demo ? host ? '解散房间' : '离开房间' : '返回大厅', room.demo ? host ? '说书人离开将结束这个本地房间。确认返回大厅？' : '确认离开当前房间？本地对局恢复状态将清除。' : '返回大厅后，对局继续保留在服务器。可重新进入恢复最新状态。', () => { if (room.demo) adapter.clear(); onLeave(); }); }
  function logout() { confirm('登出账号', room.demo ? '登出将保留本地演示快照，重新登录后可恢复。' : '登出将断开当前页面。服务器对局保留，使用同一账号进入可恢复。', () => { (onLogout ?? onLeave)(); }); }
  function begin(request: Omit<Selection, 'selected'>, originPanel?: 'static' | 'dynamic') {
    setClosingSelection(null);
    if (request.kind === 'roles') {
      const roles = scriptById(snapshot.scriptId)?.roles ?? [];
      // Initialize once for this picker; later room updates and manual toggles keep their state.
      setCollapsedRoleGroups((Object.keys(CATEGORY_NAMES) as Category[]).filter(category => !roles.some(id => roleById(id)?.category === category && request.eligible.includes(id))));
    }
    const trigger = document.activeElement instanceof HTMLElement ? document.activeElement : null;
    selectionOrigin.current ??= { staticTab, dynamicTab, staticScroll: staticContent.current?.scrollTop ?? 0, dynamicScroll: dynamicContent.current?.scrollTop ?? 0, x: window.scrollX, y: window.scrollY, trigger, panel: originPanel ?? (staticPanel.current?.contains(trigger) ? 'static' : 'dynamic') };
    setSelection({ ...request, selected: [] }); setStaticTab(request.kind === 'players' ? 'status' : 'script');
    cancelAnimationFrame(navigationFrame.current ?? 0);
    navigationFrame.current = requestAnimationFrame(() => {
      if (staticContent.current) staticContent.current.scrollTop = 0;
      staticPanel.current?.scrollIntoView({ behavior: 'instant', block: 'nearest' });
      staticPanel.current?.focus({ preventScroll: true });
    });
  }
  function choose(id: string) {
    if (!selection?.eligible.includes(id)) return;
    const selected = selection.selected.includes(id) ? selection.selected.filter(item => item !== id) : [...selection.selected, id];
    if (selected.length === selection.count) {
      const origin = selectionOrigin.current;
      selectionOrigin.current = null;
      setSelection(null);
      if (origin) { setStaticTab(origin.staticTab); setDynamicTab(origin.dynamicTab); }
      selection.complete(selected);
      cancelAnimationFrame(navigationFrame.current ?? 0);
      navigationFrame.current = requestAnimationFrame(() => {
        if (!origin) return;
        if (staticContent.current) staticContent.current.scrollTop = origin.staticScroll;
        if (dynamicContent.current) dynamicContent.current.scrollTop = origin.dynamicScroll;
        window.scrollTo({ left: origin.x, top: origin.y, behavior: 'instant' });
        // A role's setup confirmation owns focus until the dialog is dismissed.
        if (document.querySelector('dialog[open]')) return;
        const target = origin.trigger?.isConnected ? origin.trigger : origin.panel === 'static' ? staticPanel.current : dynamicPanel.current;
        target?.focus({ preventScroll: true });
      });
    }
    else setSelection({ ...selection, selected });
  }
  function cancelSelection() {
    if (!selection) return;
    setClosingSelection(selection);
    setSelection(null); selectionOrigin.current = null;
    cancelAnimationFrame(navigationFrame.current ?? 0);
  }
  function preset(seat: Seat) {
    if (!host || snapshot.phase !== 'setup') return;
    if (!snapshot.scriptId) { notify('请先选择剧本', 'info'); setDynamicTab('settings'); return; }
    const previous = snapshot.secretSeats.find(item => item.id === seat.id)?.presetRole;
    const eligible = (scriptById(snapshot.scriptId)?.roles ?? []).filter(id => {
      if (snapshot.remote && !snapshot.remote.enabledRoleIds.includes(id)) return false;
      if (snapshot.secretSeats.some(item => item.id !== seat.id && item.presetRole === id)) return false;
      const role = roleById(id); if (!role || !snapshot.distribution) return false;
      const category = role.category; const current = snapshot.distribution.current[category] - (roleById(previous)?.category === category ? 1 : 0);
      return current < snapshot.distribution.target[category];
    });
    setManagedSeat(null); setDynamicTab('settings');
    begin({ kind: 'roles', count: 1, eligible, title: `为 ${seat.number} 号${seat.name ? ` · ${seat.name}` : ''}预设角色`, complete: ids => { const role = roleById(ids[0]); const apply = () => send({ type: 'preset', id: seat.id, text: ids[0] }); if (role?.setup && role.id !== 'Drunk') confirm(`${role.name}的设置能力`, role.setup, apply); else apply(); } }, 'static');
  }
  function arrangeMember(member: RoomMember) {
    const free = snapshot.seats.filter(seat => !seat.playerId);
    if (!free.length) { notify('当前没有空座位', 'info'); return; }
    begin({ kind: 'players', count: 1, eligible: free.map(seat => seat.id), title: `为「${member.name}」选择座位`, complete: ids => { const seat = free.find(item => item.id === ids[0]); if (seat) send({ type: 'assignSeat', id: member.id, value: seat.number }, `已将 ${member.name} 安排到 ${seat.number} 号座位`); } }, 'static');
  }
  function unseatMember(member: RoomMember) {
    if (member.seat === null) return;
    confirm('移出座位', `确认将 ${member.name} 移出 ${member.seat} 号座位？玩家仍留在房间。`, () => send({ type: 'removePlayer', id: String(member.seat) }, `${member.name} 已移出座位`));
  }
  function kickMember(member: RoomMember) {
    confirm('移出成员', `确认将 ${member.name} 移出房间？`, () => send({ type: 'kick', id: member.id }, `${member.name} 已移出房间`));
  }
  function chooseDrunkRole(seat: Seat) {
    if (!host || snapshot.phase !== 'setup') return;
    setManagedSeat(null); setDynamicTab('settings');
    begin({ kind: 'roles', count: 1, eligible: snapshot.drunkRoleChoices?.[seat.id] ?? [], title: `为 ${seat.number} 号选择酒鬼认知角色`, complete: ids => { send({ type: 'presetDrunkRole', id: seat.id, text: ids[0] }, '酒鬼认知角色已保存'); } }, 'static');
  }
  function seatClick(seat: Seat) { if (snapshot.phase === 'setup') { if (host) preset(seat); else if (seat.id === snapshot.selfSeatId) setManagedSeat(seat); else if (!seat.playerId && (room.viewer === 'player' || !!snapshot.remote)) send({ type: 'sit', id: seat.id }, '你已落座'); } else if (snapshot.phase === 'finished') setManagedSeat(seat); }
  useEffect(() => () => cancelAnimationFrame(navigationFrame.current ?? 0), []);
  useEffect(() => { const timer = setInterval(() => { setNow(Date.now()); try { const result = adapter.dispatch({ type: 'tick' }); if (result) void result.catch(() => {}); } catch { /* A stale timer cannot mutate a completed session. */ } }, 500); return () => clearInterval(timer); }, [adapter]);
  useEffect(() => {
    if (previousPhase.current !== snapshot.phase) { setSelection(null); setClosingSelection(null); selectionOrigin.current = null; cancelAnimationFrame(navigationFrame.current ?? 0); if (snapshot.phase === 'night') setDynamicTab(host ? 'decisions' : 'role'); if (snapshot.phase === 'day') setDynamicTab(host ? 'settings' : room.demo ? 'chat' : 'vote'); if (snapshot.phase === 'setup') setDynamicTab(host ? 'settings' : 'role'); if (snapshot.phase === 'finished') setDynamicTab('settlement'); }
    if (previousDay.current !== snapshot.dayStage && snapshot.phase === 'day' && ['nominations', 'debate', 'vote', 'execution'].includes(snapshot.dayStage)) setDynamicTab(host ? 'decisions' : 'vote');
    previousPhase.current = snapshot.phase; previousDay.current = snapshot.dayStage;
  }, [snapshot.phase, snapshot.dayStage, host]);
  useEffect(() => { if (snapshot.phase !== 'finished' || !snapshot.resultAt) return; const timer = setTimeout(() => setResultSeen(snapshot.resultAt), Math.max(0, 30000 - (Date.now() - snapshot.resultAt))); return () => clearTimeout(timer); }, [snapshot.phase, snapshot.resultAt]);
  useEffect(() => {
    if (!room.demo || snapshot.phase !== 'finished' || room.viewer !== 'player' || !snapshot.winner) return;
    const me = snapshot.seats.find(item => item.id === snapshot.selfSeatId); if (!me?.revealedRole || !me.revealedFaction) return;
    recordDemoMatch(room.profile.id, { id: `demo-${room.id}-${snapshot.startedAt}`, time: snapshot.resultAt ?? Date.now(), script: scriptById(snapshot.scriptId)?.name ?? '', playerCount: snapshot.seats.length, duration: Math.max(1, Math.round(((snapshot.resultAt ?? Date.now()) - snapshot.startedAt) / 60000)), role: roleById(me.revealedRole)?.name ?? me.revealedRole, faction: me.revealedFaction, result: snapshot.winnerReason?.includes('手动结束') ? 'aborted' : me.revealedFaction === snapshot.winner ? 'win' : 'loss', seats: snapshot.seats.map(item => ({ seat: item.number, name: item.name ?? '', role: roleById(item.revealedRole)?.name ?? '', faction: item.revealedFaction ?? 'good', alive: item.alive })), events: snapshot.logs.filter(item => item.public).map(item => ({ phase: item.phase, text: item.text })) });
  }, [snapshot, room.id, room.profile.id, room.viewer]);
  const bannerSelection = selection ?? closingSelection;
  const noticeId = `${snapshot.startedAt}:${snapshot.round}:${snapshot.eventNotice ?? ''}`;
  const showDawnNotice = snapshot.phase === 'day' && !!snapshot.eventNotice && noticeSeen !== noticeId;
  const tabs = host ? [{ id: 'settings', name: '对局设置' }, { id: 'decisions', name: '能力决策' }, { id: 'logs', name: '全局日志' }, { id: 'chat', name: '聊天室' }] : [{ id: 'role', name: '我的角色' }, { id: 'logs', name: '全局日志' }, { id: 'chat', name: '聊天室' }, { id: 'declaration', name: '公开声明' }, { id: 'vote', name: '提名投票' }];
  if (snapshot.phase === 'finished') tabs.unshift({ id: 'settlement', name: '本局结算' });
  const common = { room: viewRoom, snapshot, send, begin, now };
  const content = dynamicTab === 'settlement' && snapshot.phase === 'finished' ? <SettlementPanel snapshot={snapshot} send={send} confirm={confirm} leave={leave} /> : dynamicTab === 'settings' ? <SettingsPanel {...common} confirm={confirm} distribute={() => setDistributionOpen(true)} /> : dynamicTab === 'decisions' ? snapshot.phase === 'finished' ? <EmptyState title="本局已结束" description="能力决策已归档，请前往全局日志复盘。" /> : <DecisionsPanel {...common} confirm={confirm} /> : dynamicTab === 'logs' ? <LogsPanel snapshot={snapshot} /> : dynamicTab === 'chat' ? <ChatPanel {...common} /> : dynamicTab === 'declaration' ? <DeclarationPanel {...common} /> : dynamicTab === 'vote' ? <VotingPanel {...common} /> : <MyRolePanel {...common} spyView={{ open: viewingGrimoire, toggle: toggleGrimoire }} />;
  return <div className="game-app" data-phase={snapshot.phase} data-sky={sky}><GameSky /><AppHeader profile={room.profile} onHome={leave} onProfile={() => { if (snapshot.phase === 'setup' || snapshot.phase === 'finished') onProfile(); else confirm('前往个人主页', room.demo ? '对局快照会保留。本地演示可从主页继续恢复。' : '服务器对局会保留，可从大厅重新进入。', onProfile); }} onLogout={logout} />
    <main className="game-workspace"><div className="room-heading"><div className="room-heading__identity"><button className="icon-button" aria-label="返回大厅" onClick={leave}><ArrowLeft size={18} /></button><div className="room-heading__title"><h1>{room.title}</h1>{room.demo && <button type="button" className="sky-demo-toggle" aria-label="切换昼夜背景（演示）" aria-pressed={sky === 'night'} title={`演示${sky === 'night' ? '白天' : '夜晚'}背景`} onClick={() => setSkyPreview(sky === 'night' ? 'day' : 'night')}>{sky === 'night' ? <Sun size={16} /> : <Moon size={16} />}<span>昼夜演示</span></button>}<span className="room-heading__status"><span className={`room-status${(snapshot.remote ? snapshot.remote.connection !== 'connected' : snapshot.paused) ? ' room-status--offline' : ''}`} role="status" title={snapshot.remote ? '重连后恢复服务器的最新状态。' : snapshot.paused ? '对局已暂停，操作和倒计时将在恢复连接后继续。' : '房间运行中'}><i aria-hidden="true" />{snapshot.remote ? snapshot.remote.connection === 'connected' ? '已连接服务器' : snapshot.remote.connection === 'connecting' ? '连接服务器中' : '连接中断，正在重连' : snapshot.paused ? '说书人断线' : '在线'}</span><SeatDisplaySettings avatars={avatars} onAvatarsChange={setAvatars} /></span></div></div><div className="room-heading__meta"><button className="room-code" title="复制房间号" onClick={() => { void navigator.clipboard.writeText(room.id).then(() => notify('房间号已复制', 'success')).catch(() => notify(`房间号：${room.id}`, 'info')); }}>#{room.id}<Copy size={13} /></button><span className={`identity-badge identity-badge--${viewRoom.viewer}`}>{host ? <Shield size={14} /> : viewRoom.viewer === 'spectator' ? <Eye size={14} /> : <Moon size={14} />}{host ? '说书人' : viewRoom.viewer === 'spectator' ? '观众' : '玩家'}</span></div></div>
      {snapshot.remote && (snapshot.remote.busy || snapshot.remote.error || commandError) && <div className="remote-game-notice" role={snapshot.remote.error || commandError ? 'alert' : 'status'}>{snapshot.remote.error || commandError || '操作已发送，等待服务器回应…'}</div>}
      <div className={`game-columns ${selection ? 'game-columns--selecting' : ''}`}>
        <section ref={staticPanel} className={`game-box game-box--static ${selection ? 'game-box--selecting' : ''}`} tabIndex={-1} aria-label="对局静态展示"><div className="game-box__heading"><MotionTabs activeKey={staticTab} className="game-tabs" label="对局展示"><button role="tab" aria-selected={staticTab === 'status'} aria-controls="static-panel" id="tab-status" onClick={() => setStaticTab('status')} className={staticTab === 'status' ? 'is-active' : ''}><Users size={16} />对局状态</button><button role="tab" aria-selected={staticTab === 'members'} aria-controls="static-panel" id="tab-members" onClick={() => setStaticTab('members')} className={staticTab === 'members' ? 'is-active' : ''}><UserRound size={16} />房间成员</button><button role="tab" aria-selected={staticTab === 'script'} aria-controls="static-panel" id="tab-script" onClick={() => setStaticTab('script')} className={staticTab === 'script' ? 'is-active' : ''}><BookOpen size={16} />剧本信息</button></MotionTabs><StaticSummary snapshot={grimoire ? { ...snapshot, seats: grimoire.seats } : snapshot} tab={staticTab} />{bannerSelection ? <SelectionBanner key={staticTab} contentRef={staticContent} selection={bannerSelection} cancel={cancelSelection} exiting={!selection} onExited={() => setClosingSelection(null)} /> : showDawnNotice && <PanelBanner key={staticTab + noticeId} label="黎明公告" compact title={snapshot.eventNotice!} actionLabel="知道了" contentRef={staticContent} onAction={() => setClosingNoticeId(noticeId)} exiting={closingNoticeId === noticeId} onExited={() => { setNoticeSeen(noticeId); setClosingNoticeId(undefined); }} />}</div><div ref={staticContent} id="static-panel" role="tabpanel" aria-labelledby={`tab-${staticTab}`} className="game-box__content">{staticTab === 'status' ? <SeatRing snapshot={tableSnapshot} avatars={avatars} grimoire={grimoire} selection={selection} onChoose={choose} onSeat={seatClick} onDrunkRole={chooseDrunkRole} onManage={seat => snapshot.phase === 'setup' || snapshot.phase === 'finished' ? setManagedSeat(seat) : undefined} now={now} /> : staticTab === 'members' ? <RoomMembersPanel snapshot={snapshot} canArrange={host && snapshot.phase === 'setup' && !!snapshot.remote} canKick={roomHost && snapshot.phase === 'setup' && !!snapshot.remote} busy={remoteWriteBlocked(snapshot)} onArrange={arrangeMember} onUnseat={unseatMember} onKick={kickMember} /> : <ScriptInfo snapshot={snapshot} selection={selection} choose={choose} collapsedCategories={collapsedRoleGroups} onToggleCategory={category => setCollapsedRoleGroups(list => list.includes(category) ? list.filter(id => id !== category) : [...list, category])} />}</div></section>
        <section ref={dynamicPanel} className="game-box game-box--dynamic" tabIndex={-1} aria-label="角色与对局操作"><MotionTabs activeKey={dynamicTab} className="game-tabs game-tabs--dynamic" style={{ gridTemplateColumns: `repeat(${tabs.length}, minmax(0, 1fr))` }} label="对局操作">{tabs.map(tab => <button key={tab.id} role="tab" id={`tab-${tab.id}`} aria-selected={dynamicTab === tab.id} aria-controls="dynamic-panel" className={dynamicTab === tab.id ? 'is-active' : ''} onClick={() => setDynamicTab(tab.id)}>{tab.name}{tab.id === 'decisions' && host && snapshot.decisions.length > 0 && <span className="tab-count">{snapshot.decisions.length}</span>}</button>)}</MotionTabs><div ref={dynamicContent} className="game-box__content" id="dynamic-panel" role="tabpanel" aria-labelledby={`tab-${dynamicTab}`}>{content}</div></section>
      </div>
    </main>
    {viewRoom.viewer === 'player' && <NightInformationNotice key={room.id + room.profile.id} information={snapshot.nightInformation ?? []} storageKey={'ticktale.information-seen:' + room.id + ':' + room.profile.id} blocked={!!confirmation || distributionOpen || !!managedSeat} onView={() => {
      setSelection(null); selectionOrigin.current = null; setDynamicTab('role');
      cancelAnimationFrame(navigationFrame.current ?? 0);
      navigationFrame.current = requestAnimationFrame(() => { const target = document.getElementById('night-information'); target?.scrollIntoView({ behavior: 'instant', block: 'center' }); target?.focus({ preventScroll: true }); });
    }} />}
    {confirmation && <Modal title={confirmation.title} onClose={() => setConfirmation(null)} footer={<><button className="button button--secondary" onClick={() => setConfirmation(null)}>取消</button><button className="button button--primary" onClick={() => { const action = confirmation.action; setConfirmation(null); action(); }}>确认</button></>}><p>{confirmation.body}</p></Modal>}
    {distributionOpen && host && <Modal title="确认分发角色" onClose={() => setDistributionOpen(false)} footer={<><button className="button button--secondary" onClick={() => setDistributionOpen(false)}>返回修改</button><button className="button button--primary" disabled={remoteWriteBlocked(snapshot)} onClick={() => { if (send({ type: 'distribute' }, '角色已分发，夜幕降临') && room.demo) setDistributionOpen(false); }}>确认分发</button></>}><p>核对角色预设。分发后座位结构将锁定，玩家只会收到自己的认知角色。</p><div className="distribution-review">{snapshot.seats.map(seat => { const secret = snapshot.secretSeats.find(item => item.id === seat.id); const role = roleById(secret?.presetRole); return <div key={seat.id}><span>{seat.number}号</span><strong>{seat.name}</strong><RoleIcon role={role} size={32} /><span>{role?.name ?? '未分配'}{secret?.presetPerceivedRole && <small className="drunk-perception">认知：{roleById(secret.presetPerceivedRole)?.name}</small>}</span></div>; })}</div></Modal>}
    {managedSeat && <Modal title={`${managedSeat.number}号 · ${managedSeat.name ?? '空座位'}`} onClose={() => setManagedSeat(null)}><div className="game-stack">{snapshot.phase === 'setup' ? host ? <><button className="button button--secondary" onClick={() => preset(managedSeat)}>选择 / 更换预设角色</button><button className="button button--ghost" onClick={() => { send({ type: 'preset', id: managedSeat.id, text: '' }); setManagedSeat(null); }}>清除角色预设</button>{!managedSeat.playerId && !!snapshot.roomMembers?.some(member => member.seat === null && !member.storyteller) && <div className="game-stack"><p className="muted">选择一名未落座成员坐到 {managedSeat.number} 号座位：</p>{snapshot.roomMembers.filter(member => member.seat === null && !member.storyteller).map(member => <button key={member.id} type="button" className="button button--secondary" aria-label={`安排${member.name}入座`} disabled={remoteWriteBlocked(snapshot)} onClick={() => { send({ type: 'assignSeat', id: member.id, value: managedSeat.number }, `已将 ${member.name} 安排到 ${managedSeat.number} 号座位`); setManagedSeat(null); }}>安排「{member.name}」入座</button>)}</div>}{managedSeat.playerId && <button className="button button--secondary" onClick={() => { const target = managedSeat; setManagedSeat(null); confirm('移出座位', `确认将 ${target.name} 移出座位？玩家仍留在房间。`, () => send({ type: 'removePlayer', id: target.id })); }}>将玩家移出座位</button>}<button className="button button--danger" disabled={!!snapshot.remote || snapshot.seats.length <= 5} onClick={() => { const target = managedSeat; setManagedSeat(null); confirm('移除座位', `确认${target.playerId ? '移出玩家并' : ''}移除 ${target.number} 号座位？全部角色预设会清空。`, () => send({ type: 'removeSeat', id: target.id })); }}>移除{managedSeat.playerId ? '玩家及' : ''}座位</button></> : managedSeat.id === snapshot.selfSeatId ? <button className="button button--secondary" onClick={() => { send({ type: 'stand' }); setManagedSeat(null); }}>离开座位</button> : <p className="muted">{managedSeat.playerId ? '这个座位已有玩家。' : '点击圆形座位即可落座。'}</p> : <><div className="revealed-role"><RoleIcon role={roleById(managedSeat.revealedRole)} size={90} /><h3>{roleById(managedSeat.revealedRole)?.name}</h3><p>{managedSeat.revealedFaction === 'good' ? '善良' : '邪恶'}阵营 · {managedSeat.alive ? '存活' : '死亡'}</p>{managedSeat.perceivedReveal && <p>自以为：{roleById(managedSeat.perceivedReveal)?.name}</p>}</div><p>{roleById(managedSeat.revealedRole)?.text}</p></>}</div></Modal>}
    {snapshot.phase === 'finished' && snapshot.resultAt !== resultSeen && <Modal title="故事落幕" dismissible={false} onClose={() => undefined} footer={<button className="button button--primary" onClick={() => { setResultSeen(snapshot.resultAt); setDynamicTab('settlement'); }}>查看结算<Check size={16} /></button>}><div className={`game-result game-result--${snapshot.winner}`}><Trophy size={52} strokeWidth={1} /><h2>{snapshot.winner === 'good' ? '善良' : '邪恶'}阵营获胜！</h2><p>{snapshot.winnerReason}</p>{snapshot.selfSeatId && <p>你的阵营：{snapshot.seats.find(seat => seat.id === snapshot.selfSeatId)?.revealedFaction === 'good' ? '善良' : '邪恶'} · {snapshot.seats.find(seat => seat.id === snapshot.selfSeatId)?.revealedFaction === snapshot.winner ? '获胜' : '落败'}</p>}</div></Modal>}
    {toast}
  </div>;
}

