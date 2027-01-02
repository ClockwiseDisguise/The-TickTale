import { navigateView } from '../../shared/viewHistory';
import { createRoomTime } from './roomTime';
import { useRoomSelection } from './selection/useRoomSelection';
import { useRoomPanels } from './room/useRoomPanels';
import { useRoomCommands, type DepartureState } from './room/useRoomCommands';
import { useRoomDialogs } from './room/useRoomDialogs';
import { RoomWorkspaceLayout } from './room/RoomWorkspaceLayout';
import { RoomNotice } from '../notices/Notices';
import { useRoomMemberAccess, useSeatManagement } from './seats/useSeatManagement';
import { GameSky, useSkyPhase } from './room/GameSky';
import { GrimoireViewer } from '../grimoire/GrimoireViewer';
import { canViewBook } from '../grimoire/grimoireEntries';
import { GrimoireEditor, grimoireTable, type GrimoirePreview } from './panels/GrimoirePanel';
import { NightInformationNotice } from './night/NightInformation';
import { ActionCard } from './night/ActionCard';
import { useEffect, useLayoutEffect, useMemo, useRef, useState, useSyncExternalStore } from 'react';
import { Eye, Moon } from 'lucide-react';
import { useLive } from '../single-player/live-storytelling/context';
import { useGuestExit } from '../single-player/guest';
import { GuestTour, SeatHistoryHint, tutorialStep } from '../single-player/GuestGuide';
import { SeatHistoryDialog } from '../single-player/live-storytelling/SeatHistory';
import { ACTIVE_ROOM_KEY } from '../../shared/types';
import type { RoomEntry } from '../../shared/types';
import type { ReactNode } from 'react';
import type { RemovalReason } from '@ticktale/protocol';
import { useRemarkVersion } from '../friends/remarkStore';
import { browserStorage } from '../../shared/session';
import { AppHeader, type AccountMenuProps } from '../../app/shell/AppHeader';
import { EmptyState } from '../../shared/ui/EmptyState';
import { useCopy } from '../../shared/i18n';
import { LoadingDots } from '../../shared/ui/LoadingDots';
import { compactViewportQuery, phoneViewportQuery, useViewportMatch } from '../../shared/useViewportMatch';
import { createRemoteAdapter } from './adapter/createRemoteAdapter';
import { roomRoleById } from '../../shared/roles/roomCatalog';
import { isPreparing, isStoryteller, remoteWriteBlocked, type GameAdapter } from './model';
import { DawnDialog, useDawnNotice } from './room/DawnNotice';
import { RoomMembersPanel } from './room/RoomMembersPanel';
import { RoomEndDialog } from './room/RoomEndDialog';
import { RoomConfirmDialog } from './room/RoomConfirmDialog';
import { AiConfigPromptDialog } from './room/AiConfigPromptDialog';
import { DistributionDialog, DrawPool } from './room/DistributionDialog';
import { SeatManageDialog } from './room/SeatManageDialog';
import type { RoomEndOptions } from './room/RoomEndControls';
import { ScriptInfo } from './room/ScriptInfo';
import { RenameRoomDialog } from './room/RenameRoomDialog';
import { SetRoomKeyDialog } from './room/SetRoomKeyDialog';
import { RoomInviteDialog } from './room/RoomInviteDialog';
import { SeatRing } from './seats/SeatRing';
import { SeatNoteDialog } from './seats/SeatNoteDialog';
import { useTableExtras } from './table-extras/useTableExtras';
import { TablePanels, historyActions } from './table-extras/TablePanels';
import { Exile } from './table-extras/Exile';
import { SelectionBanner } from './selection/SelectionBanner';
import { useSeatView } from './seats/SeatBoard';
import { ChatPanel } from './panels/ChatPanel';
import { VoiceRoom } from './voice/VoiceRoom';
import { PublicClaimModal } from './day/PublicClaimModal';
import { DayDraftProvider } from './day/DayForm';
import { PublicDeclarationDialog } from './day/PublicDeclarationDialog';
import { usePublicDeclaration } from './day/usePublicDeclaration';
import { DeclarationFlowDialog } from './day/DeclarationFlowDialog';
import { LiveDeclarationDialog } from './day/LiveInitiative';
import { useDeclarationPresentation } from './day/useDeclarationPresentation';
import { useDeclarationReview } from './day/useDeclarationReview';
import { DecisionsPanel } from './panels/DecisionsPanel';
import { LogsPanel } from './journal/LogsPanel';
import { MyRolePanel } from './panels/MyRolePanel';
import { DealCards } from './deal/DealCards';
import { SettingsPanel } from './preparation/SettingsPanel';
import { PublicSetupPanel } from './preparation/PublicSetupPanel';
import { AiSpeechField } from './preparation/AiSpeechField';
import { StorytellerModeSection } from './preparation/SetupControls';
import { SettlementNotice, SettlementPanel } from './panels/SettlementPanel';
import { VotingPanel } from './day/VotingPanel';
import { PlayerProfileModal } from '../account/PlayerProfileModal';
import { prefetchBubbleThemes } from '../account/useBubbleThemes';
import { prefetchCardBacks } from '../account/useCardBacks';
import type { RoomTab } from './mobile/MobileRoomNav';
import { MobilePhaseTransition } from './mobile/MobilePhaseTransition';

type Props = {
  room: RoomEntry; onLeave(): void; onProfile(): void; onSettings?(): void; onAiSettings?(): void; onFeedback?(): void; onFriends?(): void; onLogout?(): void; onRemoved?(reason: RemovalReason): void;
  adapterFactory?: typeof createRemoteAdapter;
  now?: () => number;
  active?: boolean;
  hideHeader?: boolean;
  roomManagement?: boolean;
  focusPanel?: { key: number; tab: 'decisions' | 'role' | 'vote' };
  simulation?: boolean;
  onRestart?(): void;
  roomHeadingControl?: ReactNode;
  renderRoomTitle?(blocked: boolean, mobileDetails?: ReactNode): ReactNode;
  mobileAccount?: AccountMenuProps;
};

export function GameRoom({ room, onLeave, onRestart, onProfile, onSettings, onAiSettings, onFeedback, onFriends, onLogout, onRemoved, adapterFactory = createRemoteAdapter, now: clock = Date.now, active = true, hideHeader = false, roomManagement = true, focusPanel, simulation = false, roomHeadingControl, renderRoomTitle, mobileAccount }: Props) {
  const { t, common, nav } = useCopy();
  const live = useLive();
  const exitGuest = useGuestExit();
  const onlineGuest = room.profile.guest === true;
  const [tourIndex, setTourIndex] = useState<number>();
  const isCompactViewport = useViewportMatch(compactViewportQuery);
  const isPhone = useViewportMatch(phoneViewportQuery);
  const departure = useRef<DepartureState>('idle');
  function finishDeparture() {
    if (departure.current === 'done') return;
    departure.current = 'done';
    // 主动离开后本地缓存会误导大厅显示“返回房间”；以服务端成员资格为准。
    browserStorage()?.removeItem(ACTIVE_ROOM_KEY);
    onLeave();
  }
  const adapter: GameAdapter = useMemo(() => adapterFactory(room, reason => {
    // 主动离开也会让服务端推送移除事件；此时返回大厅即可，不提示“被移出”。
    if (departure.current !== 'idle') { finishDeparture(); return; }
    (onRemoved ?? onLeave)(reason);
  }), [room.id, room.viewer, room.profile.id, adapterFactory]);
  const adapterLease = useRef<{ adapter: GameAdapter; active: boolean } | null>(null);
  useEffect(() => {
    const lease = adapterLease.current?.adapter === adapter ? adapterLease.current : { adapter, active: false };
    lease.active = true; adapterLease.current = lease;
    return () => { lease.active = false; queueMicrotask(() => { if (!lease.active) adapter.dispose?.(); }); };
  }, [adapter]);
  const currentSnapshot = useSyncExternalStore(adapter.subscribe, adapter.getSnapshot);
  const snapshot = useMemo(()=>{
    if(!isStoryteller(currentSnapshot))return currentSnapshot;
    const table=live?.returned ? {...currentSnapshot,rolesDealt:true,distribution:live.returned.distribution,
      setupChoices:[], secretSeats:currentSnapshot.secretSeats.map(seat=>({...seat,presetRole:undefined,presetPerceivedRole:undefined}))}:currentSnapshot;
    return live?.openingPending?{...table,phase:'night' as const,round:1,queue:[]}:table;
  },[currentSnapshot,live?.returned,live?.openingPending]);
  // 只替换可见内容，实局的快照、页签、草稿和滚动位置都留在原处。
  const tutorialMode = exitGuest && live ? 'guest' : live ? 'live' : 'manual';
  const canShowTutorial = simulation && active && snapshot.phase !== 'finished' && !live?.isShielded();
  const tour = canShowTutorial && tourIndex !== undefined ? tutorialStep(tourIndex, snapshot, tutorialMode) : undefined;
  const displayed = tour?.snapshot ?? snapshot;
  const modeTitle = live ? t('线下说书') : t('单人模拟');
  const roomTitle = exitGuest ? modeTitle + ' · ' + t('游客') : live || simulation ? modeTitle : snapshot.roomTitle ?? room.title;
  useEffect(() => {
    if (!hideHeader && active && snapshot.roomTitle) document.title = `${snapshot.roomTitle} · The TickTale`;
  }, [active, hideHeader, snapshot.roomTitle]);
  // 备注映射可能晚于首个快照到达；版本变化后重投影，座位与烘焙文案同步刷新。
  const remarkVersion = useRemarkVersion();
  useEffect(() => { adapter.refresh?.(); }, [adapter, remarkVersion]);
  // 进房即预取聊天气泡/牌背素材目录，聊天首开不跳动，发牌首帧也不会先回落内置卡背。
  useEffect(() => {
    if (exitGuest || onlineGuest) return;
    prefetchBubbleThemes(); prefetchCardBacks();
  }, [exitGuest, onlineGuest]);
  const host = isStoryteller(snapshot);
  const declarationScope = `${room.id}:${room.profile.id}:D${snapshot.round}:${snapshot.dayStage}`;
  const { notice: legacyDeclaration, acknowledge: continueDeclaration } = usePublicDeclaration(snapshot, declarationScope);
  const declarationReview = useDeclarationReview(snapshot, `${room.id}:${room.profile.id}`);
  const declarationPublication = useDeclarationPresentation(snapshot, declarationScope);
  const privateDeclarationProcessing = host && snapshot.declarationReviewDetails?.stage === 'settling';
  const processingAction = privateDeclarationProcessing
    ? snapshot.queue.find(item => item.decision && ['active', 'delegated'].includes(item.status)) : undefined;
  const liveDeclarations = !!live && host && snapshot.phase === 'day';
  const publicDeclaration = liveDeclarations ? undefined : legacyDeclaration;
  const storytellerDeclarationInline = host && !liveDeclarations && !declarationPublication.presentation && (
    !!declarationReview.review || privateDeclarationProcessing || (!!publicDeclaration && !publicDeclaration.result && !publicDeclaration.interrupted)
  );
  // In the simulator, identity switching and pending tasks must stay accessible during review.
  const publicDeclarationOpen = snapshot.phase === 'day' && !storytellerDeclarationInline && (
    !!declarationPublication.presentation || !!publicDeclaration?.result || !!publicDeclaration?.interrupted
    || (liveDeclarations && (!!declarationReview.review || privateDeclarationProcessing))
    || declarationReview.outcome?.allowed === false
    || (!simulation && (!!publicDeclaration || !!declarationReview.review || !!declarationReview.outcome))
  );
  const viewRoom = { ...room, viewer: snapshot.viewer };
  const [preview, setPreview] = useState<GrimoirePreview>();
  const grant = snapshot.grimoire;
  const tableSnapshot = host ? grimoireTable(snapshot, preview) : grant ? { ...snapshot, grimoire: undefined } : snapshot;
  const editingGrimoire = host && preview && tableSnapshot.grimoire?.players === preview.players ? preview : undefined;
  const sky = useSkyPhase(displayed.phase);
  const now = useMemo(() => createRoomTime(clock()), [clock]);
  const resultKey = snapshot.phase === 'finished' && snapshot.gameId
    ? `ticktale.settlement-seen:${room.id}:${room.profile.id}:${snapshot.gameId}` : undefined;
  const panels = useRoomPanels({ snapshot, initialViewer: room.viewer, live: !!live, isCompactViewport, resultKey });
  const {
    menuSettingsOpen, setMenuSettingsOpen, speechHost, preferSettings, setStaticTab, dynamicTab, setDynamicTab,
    mobileView, setMobileView, viewSettlement, showDynamic, showTable, dynamicPanel, scheduleFocus,
  } = panels;
  const access = useRoomMemberAccess({ room, snapshot, active, roomManagement, simulation, panels });
  const { roomHost, canManageAccess, shouldCheckHostAi, aiConfigIssue, aiTrialMaxSeats, aiSourceSummary, canManageAiSeatsIn } = access;
  const picker = useRoomSelection({ snapshot, adapter, panels, publicDeclarationOpen, canManageAiSeatsIn });
  const {
    selection, publicSelectionContent, collapsedRoleGroups, toggleCategory, begin, choose, finishSelection, cancelSelection, resetSelection,
  } = picker;
  const [chatUnread, setChatUnread] = useState(false);
  const appliedFocus = useRef<number | undefined>(undefined);
  const [avatarPreference, setAvatars] = useState<boolean>();
  const avatars = avatarPreference ?? (!simulation && snapshot.viewer !== 'storyteller' && snapshot.phase !== 'finished');
  const [seatView, setSeatView] = useSeatView(tableSnapshot.seats.length);
  // 只有真正经历过准备期（连接中看到过未发牌快照）的客户端才播发牌动画，刷新/重连进入进行中对局时不重播。
  const witnessedSetup = useRef(false);
  const [revealedGameId, setRevealedGameId] = useState(() => snapshot.rolesDealt ? snapshot.gameId : undefined);
  const dealtRole = roomRoleById(snapshot.myRole?.roleId);
  const dealing = active && witnessedSetup.current && snapshot.viewer === 'player' && !!snapshot.rolesDealt && !!snapshot.gameId && !!dealtRole && revealedGameId !== snapshot.gameId;
  const previousPhase = useRef(snapshot.phase);
  const previousDay = useRef(snapshot.dayStage);
  const storytellerHasPendingDecision = host && (
    snapshot.queue.some(item => item.decision && ['active', 'delegated'].includes(item.status))
    || storytellerDeclarationInline
  );
  const declarationAction = host && snapshot.pendingDeclaration && publicDeclaration &&
    snapshot.pendingDeclaration.actor === publicDeclaration.declaration.actor && snapshot.pendingDeclaration.intentId === publicDeclaration.declaration.intentId
    ? snapshot.queue.find(action => action.decision && ['active', 'delegated'].includes(action.status)) : undefined;
  const preparing = isPreparing(snapshot);
  const managesRoom = roomManagement && roomHost;
  const managesGame = host && snapshot.storytellerKind === 'human';
  const roomAction = !active || tour || !managesRoom ? undefined
    : preparing || snapshot.phase === 'finished' ? 'close'
    : !simulation && !live && snapshot.gameId ? 'abortRoom' : undefined;
  const canFinish = active && !tour && !publicDeclarationOpen && managesGame && (snapshot.phase === 'day' || snapshot.phase === 'night');
  const dialogs = useRoomDialogs({
    snapshot, publicDeclarationOpen, roomAction, canFinish, canManageAccess, shouldCheckHostAi, profileId: room.profile.id, aiConfigIssue, resetSelection,
  });
  const {
    dialog, setDialog, closeDialog, confirm, managedSeat, noteSeat, seatNotesActive, showPublicClaimEntry, blockingDialog,
  } = dialogs;
  const dawnNotice = useDawnNotice(snapshot, `${room.id}:${room.profile.id}`, active,
    storytellerDeclarationInline || !!selection || publicDeclarationOpen || blockingDialog || dialog?.kind === 'member');
  const commands = useRoomCommands({
    adapter, active, draftNotices: snapshot.draftNotices, departure, finishDeparture, finishSelection,
    onDistributed: () => closeDialog('distribution'),
  });
  const { send } = commands;
  const tableControls = useTableExtras({ snapshot, picker, dialogs, send, manual: simulation || !!live,
    disabled: !active || !!tour || !!live?.busy || !!editingGrimoire || publicDeclarationOpen });
  const seats = useSeatManagement({ roomId: room.id, snapshot, access, panels, begin, dialogs, commands, editingGrimoire });
  const historyOpen = dialog?.kind === 'seatHistory' && live && host && snapshot.rolesDealt && snapshot.phase !== 'finished';
  const openHistory = (seatId?: string) => setDialog({ kind: 'seatHistory', seatId });
  const { reviewSeatId, seatNotes, pickSeatNoteRole, storyteller, openAiPlayers } = seats;
  const openAiSettings = onlineGuest ? undefined : onAiSettings ?? onSettings;

  function leave() {
    if (exitGuest) return exitGuest();
    if (simulation && !live) return onLeave();
    if (live) {
      if (snapshot.phase === 'finished') onLeave();
      else confirm(t('返回大厅'), '本局会继续保留，未提交的内容需重新录入。', onLeave);
    } else confirm(t('返回大厅'), '返回大厅不会退出房间，随时可重返本局。', onLeave);
  }
  function logout() {
    if (onlineGuest) confirm('退出游客联机？', host && !preparing && snapshot.phase !== 'finished'
      ? '你是说书人，退出会解散房间。暂时离开请选择「返回大厅」。'
      : '想保留座位，请选择「返回大厅」。', onLogout ?? onLeave);
    else confirm('登出账号', '当前对局仍会保留，使用同一账号登录即可重返。', onLogout ?? onLeave);
  }
  useEffect(() => {
    if (!active) return;
    const timer = setInterval(() => {
      now.update(clock());
      try {
        const result = adapter.dispatch({ type: 'tick' });
        if (result) void result.catch(() => {});
      } catch { /* A stale timer cannot mutate a completed session. */ }
    }, 500);
    return () => clearInterval(timer);
  }, [adapter, active, clock, now]);
  useEffect(() => { if (active) now.update(clock()); }, [snapshot, active, clock, now]);
  useEffect(() => {
    const preserveChat = isCompactViewport && dynamicTab === 'chat' && mobileView === 'dynamic';
    if (previousPhase.current !== snapshot.phase) {
      resetSelection();
      if (snapshot.phase === 'finished') { setMenuSettingsOpen(false); viewSettlement(); setStaticTab('status'); setAvatars(false); }
      else if (!preserveChat) {
        if (snapshot.phase === 'night') setDynamicTab(host ? 'decisions' : 'role');
        if (snapshot.phase === 'day') setDynamicTab(host ? 'decisions' : snapshot.dayStage === 'chat' ? 'chat' : 'vote');
        if (snapshot.phase === 'setup') setDynamicTab(host || preferSettings ? 'settings' : 'role');
      }
    }
    if (previousDay.current !== snapshot.dayStage && !preserveChat && (!isCompactViewport || !selection) && snapshot.phase === 'day' && ['nominations', 'debate', 'vote', 'execution'].includes(snapshot.dayStage)) setDynamicTab('vote');
    previousPhase.current = snapshot.phase; previousDay.current = snapshot.dayStage;
  }, [snapshot.phase, snapshot.dayStage, host]);
  useEffect(() => {
    const focus = live?.focusRequest ?? focusPanel;
    if (!active || !focus || snapshot.network.connection !== 'connected' || appliedFocus.current === focus.key) return;
    appliedFocus.current = focus.key;
    resetSelection();
    showDynamic(focus.tab);
  }, [active, live?.focusRequest?.key, focusPanel?.key, snapshot.network.connection]);
  // 发牌时先把圆桌放回视野，动画才能测量到座位坐标。
  useLayoutEffect(() => {
    if (!dealing) return;
    setStaticTab('status');
    if (isCompactViewport) setMobileView('table');
  }, [dealing, isCompactViewport]);
  useEffect(() => {
    if (snapshot.network.connection === 'connected' && snapshot.storytellerKind !== undefined && !snapshot.rolesDealt) witnessedSetup.current = true;
  }, [snapshot.network.connection, snapshot.storytellerKind, snapshot.rolesDealt]);

  function goToFeedback() {
    const open = onFeedback ?? (() => { navigateView({ accountPage: 'feedback' }, '#feedback'); });
    if (snapshot.storytellerKind !== undefined && (snapshot.phase === 'setup' || snapshot.phase === 'finished')) open();
    else confirm('前往反馈广场', '当前对局仍会保留，未提交的内容需重新录入。可从大厅返回房间。', open);
  }
  const goToFriends = !onlineGuest && onFriends ? () => { if (snapshot.phase === 'setup' || snapshot.phase === 'finished') onFriends(); else confirm('前往好友页面', '当前对局仍会保留，可随时从好友页返回房间。', onFriends); } : undefined;
  const goToSettings = !onlineGuest && onSettings ? () => { if (snapshot.phase === 'setup' || snapshot.phase === 'finished') onSettings(); else confirm(t('前往设置'), '当前对局仍会保留，可随时从大厅返回房间。', onSettings); } : undefined;
  if (snapshot.storytellerKind === undefined) return <div className="account-shell">
    {!hideHeader && <AppHeader profile={room.profile} onHome={onLeave} onProfile={onProfile} onFeedback={goToFeedback} onSettings={goToSettings} onLogout={logout} />}
    <main className="account-main loading-page"><div className="room-connection">
      <LoadingDots label={snapshot.network.connection === 'disconnected' ? nav.reconnecting : nav.loadingRoom} />
      {snapshot.network.connection === 'disconnected' && <p>{nav.interrupted}</p>}
      {snapshot.network.error && <p role="alert">{snapshot.network.error}</p>}
      <button type="button" className="text-button" onClick={onLeave}>{common.home}</button>
    </div></main>
    {active && dialog?.kind === 'confirm' && <RoomConfirmDialog confirmation={dialog} onClose={() => closeDialog('confirm')} />}
  </div>;
  const localAccount = {
    profile: room.profile,
    onFeedback: goToFeedback,
    onFriends: goToFriends,
    onProfile: () => {
      if (snapshot.phase === 'setup' || snapshot.phase === 'finished') onProfile();
      else confirm('前往个人主页', '当前对局仍会保留，可随时从大厅返回房间。', onProfile);
    },
    onSettings: goToSettings,
    onLogout: logout,
  };
  const endBlocked = remoteWriteBlocked(snapshot) || !!live?.busy || !!selection;
  const abortDisabled = snapshot.network.connection !== 'connected';
  const endOptions: RoomEndOptions = {
    showFinish: managesGame, canFinish, roomAction, disabled: endBlocked, abortDisabled,
    open: action => setDialog({ kind: 'end', action, gameId: snapshot.gameId }),
  };
  const declarationAbort = roomAction === 'abortRoom' && <button type="button" className="button button--secondary"
    aria-haspopup="dialog" disabled={abortDisabled} onClick={() => endOptions.open('abortRoom')}>{t('中止并解散')}</button>;

  function openSeats() {
    showTable('status');
    scheduleFocus(() => panels.staticPanel.current?.focus());
  }

  // 真人主持发牌后可能仍处于 setup，只有尚未发牌的准备期可以显示公告。
  const allowNotice = active && preparing && !tour && !live?.isShielded() && !selection && !blockingDialog;
  const notice = allowNotice && <RoomNotice setup={preparing}
    mode={live ? 'storyteller' : simulation ? 'simulation' : 'online'}
    voice={!simulation && !live && !exitGuest}
    ai={snapshot.storytellerKind === 'ai' || snapshot.roomMembers.some(member => member.aiControlled)} />;
  const atStart = preparing && (host || (snapshot.storytellerKind === 'ai' && snapshot.isRoomHost));

  function renderDynamicTab(tab: RoomTab, visible: boolean) {
    // 隐藏面板保留表单草稿，恢复可见时再订阅实时倒计时。
    const tabTime = visible && !tour ? now : now.read();
    const common = { room: viewRoom, snapshot, send, begin, now: tabTime };
    switch (tab) {
      case 'settlement':
        return <SettlementPanel key={`${snapshot.gameId}:${reviewSeatId ?? 'all'}`} snapshot={snapshot} send={send} confirm={confirm}
          leave={leave} selectedSeatId={reviewSeatId} live={!!live} onRestart={onRestart}
          onClearSeat={seats.clearReviewSeat} />;
      case 'settings':
        return snapshot.storytellerKind === 'ai'
          ? <PublicSetupPanel simulation={simulation} snapshot={snapshot} send={send} onOpenMembers={openAiPlayers} notice={notice}
            aiConfigIssue={aiConfigIssue} aiTrialMaxSeats={aiTrialMaxSeats} aiSourceSummary={aiSourceSummary} onConfigureAi={openAiSettings}
            onStartGame={seats.startGame} canTakeStoryteller={storyteller.canTakeStoryteller} onTakeStoryteller={storyteller.onTakeStoryteller} />
          : host ? <SettingsPanel {...common} simulation={simulation} confirm={confirm} distribute={() => setDialog({ kind: 'distribution' })} notice={notice}
            onOpenSeats={selection ? undefined : openSeats} onOpenMembers={openAiPlayers}
            onClose={menuSettingsOpen ? () => setMenuSettingsOpen(false) : undefined}
            {...storyteller} />
          : speechHost && <div className="game-panel-body game-stack settings-panel">
            <StorytellerModeSection snapshot={snapshot} disabled={remoteWriteBlocked(snapshot)} send={send} {...storyteller} />
            <AiSpeechField value={snapshot.aiSpeech} editable disabled={remoteWriteBlocked(snapshot)} send={send} />
          </div>;
      case 'decisions':
        return snapshot.phase === 'finished'
          ? <EmptyState title="本局已结束" description="可前往日志复盘本局过程。" />
          : <DecisionsPanel key={simulation && !live && isStoryteller(snapshot) ? `${focusPanel?.key}:${snapshot.queue.find(item => item.decision && item.status === 'active')?.decision?.id}` : undefined} {...common} confirm={confirm}
            onOpenVote={selection || publicDeclarationOpen ? undefined : () => showDynamic('vote')}
            seatHistoryHint={exitGuest && live && host && snapshot.rolesDealt && <SeatHistoryHint
              visible={visible && !tour && !live.isShielded()} blocked={!!selection || live.busy || remoteWriteBlocked(snapshot)}
              snapshot={snapshot} begin={begin} opened={!!historyOpen} open={openHistory} />}
            declarationReview={storytellerDeclarationInline ? declarationReview.review : undefined}
            declarationProcessingAction={storytellerDeclarationInline ? processingAction : undefined}
            legacyDeclarationAction={storytellerDeclarationInline ? declarationAction : undefined} />;
      case 'logs':
        return <LogsPanel snapshot={snapshot} onLoadEarlier={() => send({ type: 'loadHistory' })} />;
      case 'chat':
        return <ChatPanel room={viewRoom} snapshot={snapshot} chat={adapter.chat} now={tabTime}
          active={active} visible={visible} onUnreadChange={setChatUnread} />;
      case 'declaration':
        return null;
      case 'vote':
        return <VotingPanel {...common} confirm={confirm} decisionCard={!host && snapshot.phase === 'day' && snapshot.myAction?.decision && snapshot.myAction.canAnswer ? <ActionCard action={snapshot.myAction} snapshot={snapshot} begin={begin} send={send} host={false} now={tabTime} /> : undefined} />;
      case 'role':
        return dealing
          ? <div className="game-panel-body"><EmptyState title="身份牌已送达" description="请在桌面中央翻开你的身份牌。" icon={<Moon size={38} />} /></div>
          : <MyRolePanel key={focusPanel?.tab === 'role' ? focusPanel.key : undefined} {...common} />;
    }
  }

  const scriptInfo = <ScriptInfo snapshot={snapshot} selection={selection} choose={choose}
    collapsedCategories={collapsedRoleGroups} onToggleCategory={toggleCategory} />;
  const declarationPicker = selection && host ? <div className="game-box">
    <div className="game-box__heading"><SelectionBanner selection={selection} cancel={cancelSelection} contentRef={publicSelectionContent} /></div>
    <div className="game-box__content" ref={publicSelectionContent} tabIndex={-1}>
      {selection.kind === 'players'
        ? <SeatRing snapshot={tableSnapshot} avatars={avatars} seatView={seatView} compact={isCompactViewport} selection={selection} onChoose={choose} onSeat={() => {}} onManage={() => {}} now={now} />
        : scriptInfo}
    </div>
  </div> : undefined;

  const startTutorial = canShowTutorial && !selection ? () => setTourIndex(0) : undefined;
  const tutorialHint = exitGuest ? {} : mobileAccount && { ownerId: mobileAccount.profile.id };
  const headerAction = live
    ? host && displayed.rolesDealt && displayed.phase !== 'finished' &&
      <button type="button" className="live-present" aria-haspopup="dialog" title="选择玩家展示信息"
        disabled={!!tour || live.busy || remoteWriteBlocked(snapshot)} onClick={() => openHistory()}>
        <Eye size={17} aria-hidden="true" />{t('展示')}
      </button>
    : null;
  const table = {
    snapshot: tableSnapshot, seatView,
    status: <SeatRing {...seats.ring} snapshot={tableSnapshot} avatars={avatars} seatView={seatView}
      compact={isCompactViewport} onSeatViewChange={setSeatView}
      tableControls={tableControls}
      onOpenPublicClaim={showPublicClaimEntry && !publicDeclarationOpen ? () => setDialog({ kind: 'publicClaim' }) : undefined}
      selection={selection} onChoose={choose} now={now} />,
    members: <RoomMembersPanel {...seats.members} snapshot={snapshot} endOptions={!isCompactViewport && (roomAction || canFinish) ? endOptions : undefined}
      aiConfigIssue={aiConfigIssue} aiTrialMaxSeats={aiTrialMaxSeats} onConfigureAi={openAiSettings}
      busy={remoteWriteBlocked(snapshot) || !!live?.busy} onRename={live?.rename}
      onInvite={roomManagement && preparing ? goToFriends : undefined} />,
    script: scriptInfo,
  };

  return <VoiceRoom key={room.id + '/' + room.profile.id} roomId={room.id} snapshot={snapshot} blocked={publicDeclarationOpen}
    enabled={active && !simulation && !live && !exitGuest && adapterFactory === createRemoteAdapter}>
    <DayDraftProvider scope={JSON.stringify([room.id, room.profile.id, snapshot.viewer, snapshot.selfSeatId, snapshot.gameId, snapshot.phase, snapshot.round])}>
    <GrimoireEditor.Provider value={{preview: setPreview, showTable: () => showTable('status')}}><div className="game-app" data-phase={displayed.phase} data-sky={sky}><GameSky />
    <RoomWorkspaceLayout room={viewRoom} snapshot={snapshot} now={now} active={active} publicDeclarationOpen={publicDeclarationOpen}
      tour={tour} panels={panels} picker={picker} table={table}
      header={{
        roomTitle, roomHeadingControl, account: hideHeader ? undefined : localAccount, mobileAccount, leave, headerAction,
        notice: atStart && dynamicTab === 'settings' && (!isCompactViewport || mobileView === 'dynamic') ? null : notice,
        renderTitle: details => renderRoomTitle?.(!!selection || !!editingGrimoire || publicDeclarationOpen || remoteWriteBlocked(snapshot), details),
        seatDisplay: {
          avatars, onAvatarsChange: setAvatars,
          simulationActions: simulation ? {
            live: !!live, leaveLabel: exitGuest ? t('结束游客体验') : t('返回大厅'),
            tutorialHint: live && preparing && !snapshot.scriptId && !tour && snapshot.network.connection === 'connected' ? tutorialHint : undefined,
            tutorial: startTutorial, leave,
          } : undefined,
          endOptions: roomAction || canFinish || onRestart ? { ...endOptions, restart: onRestart, live: !!live } : undefined,
          canRename: roomManagement && snapshot.isRoomHost === true, onRename: () => setDialog({ kind: 'rename' }),
          canSetRoomKey: canManageAccess, onSetRoomKey: () => setDialog({ kind: 'roomKey' }),
          onAccessSettings: canManageAccess ? () => setDialog({ kind: 'invite', panel: 'settings' }) : undefined,
        },
      }}
      actions={{ render: renderDynamicTab, chatUnread, storytellerHasPendingDecision }}>
      {active && liveDeclarations && !live.isShielded() && <LiveDeclarationDialog snapshot={snapshot}
        send={send} begin={begin} now={now} processingAction={processingAction} picker={privateDeclarationProcessing ? declarationPicker : undefined}
        presentation={declarationPublication.presentation} onContinue={declarationPublication.acknowledge} />}
    </RoomWorkspaceLayout>
    {dialog?.kind === 'end' && dialog.gameId === snapshot.gameId && (dialog.action === 'forceFinish' ? canFinish : dialog.action === roomAction) &&
      <RoomEndDialog action={dialog.action} gameId={dialog.gameId} disabled={dialog.action === 'abortRoom' ? abortDisabled : endBlocked}
        send={send} onClose={() => closeDialog('end')} />}
    {active && isPhone && !tour && snapshot.network.connection === 'connected' &&
      <MobilePhaseTransition phase={snapshot.phase} />}
    {active && !publicDeclarationOpen && !live?.isShielded() && tableControls?.panel && <TablePanels controls={tableControls} />}
    {historyOpen && !live.isShielded() && !publicDeclarationOpen && <SeatHistoryDialog
      directSeatId={dialog.seatId} snapshot={snapshot} close={() => closeDialog('seatHistory')}
      renderActions={seat => historyActions(tableControls, seat)} />}
    {tour && <GuestTour step={tour} navigate={setTourIndex} />}
    {active && !publicDeclarationOpen && viewRoom.viewer === 'player' && <NightInformationNotice key={room.id + room.profile.id + snapshot.selfSeatId} information={simulation
      ? (snapshot.nightInformation ?? []).filter(info => ['identity', 'alignment', 'abilityState', 'preacherChosen', 'permanentCaretaker'].includes(info.messageType))
      : snapshot.nightInformation ?? []}
      phaseKey={`${snapshot.phase === 'day' ? 'D' : 'N'}${snapshot.round}`}
      storageKey={['ticktale.information-seen', room.id, snapshot.gameId, room.profile.id, snapshot.selfSeatId].join(':')}
      blocked={!!snapshot.myAction?.canAnswer || snapshot.phase === 'finished' || dealing || blockingDialog} onView={() => {
      resetSelection(); showDynamic('role');
      scheduleFocus(() => {
        const target = dynamicPanel.current?.querySelector<HTMLElement>('.night-information') ?? dynamicPanel.current;
        const disclosure = target?.closest('details');
        if (disclosure) disclosure.open = true;
        target?.scrollIntoView({ behavior: 'instant', block: 'center' });
        target?.focus({ preventScroll: true });
      });
    }} />}
    {dawnNotice.visible && <DawnDialog snapshot={snapshot} onClose={dawnNotice.acknowledge} />}
    {dealing && dealtRole && <DealCards key={snapshot.gameId} role={dealtRole} faction={snapshot.myRole?.faction} guest={onlineGuest}
      selfSeatId={snapshot.selfSeatId} seats={snapshot.seats}
      onDone={() => setRevealedGameId(snapshot.gameId)} />}
    {active && !publicDeclarationOpen && dialog?.kind === 'publicClaim' && showPublicClaimEntry && <PublicClaimModal snapshot={snapshot} send={send} onClose={() => closeDialog('publicClaim')} />}
    {active && !publicDeclarationOpen && dialog?.kind === 'rename' && <RenameRoomDialog title={roomTitle} busy={remoteWriteBlocked(snapshot)}
      onClose={() => closeDialog('rename')} onSubmit={title => send({ type: 'renameRoom', text: title }, () => closeDialog('rename'))} />}
    {active && !publicDeclarationOpen && seatNotesActive && noteSeat && <SeatNoteDialog seat={noteSeat} note={seatNotes.notes[noteSeat.id]}
      actions={<Exile snapshot={snapshot} send={send} seat={noteSeat} />}
      onPickRole={slotIndex => pickSeatNoteRole(noteSeat, slotIndex)}
      onRemoveRole={slotIndex => seatNotes.setRoleSlot(noteSeat.id, slotIndex, undefined)}
      onToggleAlignment={alignment => seatNotes.toggleAlignment(noteSeat.id, alignment)}
      onToggleStatus={status => seatNotes.toggleStatus(noteSeat.id, status)}
      onChangeText={text => seatNotes.setText(noteSeat.id, text)}
      onClear={() => seatNotes.clearSeat(noteSeat.id)}
      onClose={() => closeDialog('seatNote')} />}
    {canManageAccess && !publicDeclarationOpen && dialog?.kind === 'invite' && <RoomInviteDialog roomId={room.id}
      showSettings={dialog.panel === 'settings'} onClose={() => closeDialog('invite')} />}
    {canManageAccess && !publicDeclarationOpen && dialog?.kind === 'roomKey' && <SetRoomKeyDialog busy={remoteWriteBlocked(snapshot)} hasKey={snapshot.hasKey}
      onClose={() => closeDialog('roomKey')} onSubmit={roomKey => send(roomKey === null
        ? { type: 'setRoomKey', removeKey: true } : { type: 'setRoomKey', text: roomKey }, () => closeDialog('roomKey'))} />}
    {active && !publicDeclarationOpen && dialog?.kind === 'confirm' && <RoomConfirmDialog confirmation={dialog} onClose={() => closeDialog('confirm')} />}
    {active && !publicDeclarationOpen && dialog?.kind === 'aiPrompt' && <AiConfigPromptDialog issue={dialog.issue} trialMaxSeats={aiTrialMaxSeats}
      onClose={() => closeDialog('aiPrompt')} onOpenSettings={openAiSettings} />}
    {active && live?.poolOpen && !live.state.liveLocked && live.state.liveDraft?.script && host && preparing && <DrawPool snapshot={snapshot} />}
    {active && !publicDeclarationOpen && dialog?.kind === 'distribution' && host && preparing && <DistributionDialog snapshot={snapshot} live={!!live}
      aiConfigIssue={aiConfigIssue} onClose={() => closeDialog('distribution')}
      onConfigureAi={issue => setDialog({ kind: 'aiPrompt', issue })} onDistribute={() => send({ type: 'distribute' })} />}
    {active && !publicDeclarationOpen && dialog?.kind === 'member' && <PlayerProfileModal accountId={dialog.member.id} fallbackName={dialog.member.name} onClose={() => closeDialog('member')} />}
    {active && !publicDeclarationOpen && managedSeat && <SeatManageDialog {...seats.seatDialog} snapshot={snapshot} seat={managedSeat}
      onClose={() => closeDialog('seat')} send={send} confirm={confirm} />}
    {!live && resultKey && <SettlementNotice key={resultKey} storageKey={resultKey} snapshot={snapshot}
      active={active && !publicDeclarationOpen} onViewSettlement={viewSettlement} />}
    {active && publicDeclarationOpen && !liveDeclarations && !publicDeclaration && <DeclarationFlowDialog abortControl={declarationAbort}
      key={declarationReview.review?.id ?? declarationReview.outcome?.id ?? snapshot.declarationReviewDetails?.id} snapshot={snapshot} review={declarationReview.review} outcome={declarationReview.outcome}
      presentation={declarationPublication.presentation} now={now}
      begin={begin} processingAction={processingAction}
      picker={privateDeclarationProcessing ? declarationPicker : undefined}
      send={send} onContinue={declarationPublication.presentation ? declarationPublication.acknowledge : declarationReview.acknowledge} />}
    {active && publicDeclarationOpen && publicDeclaration && <PublicDeclarationDialog abortControl={declarationAbort} key={(snapshot.gameId ?? snapshot.startedAt) + ':' + publicDeclaration.declaration.actor + ':' + publicDeclaration.declaration.intentId}
      snapshot={snapshot} declaration={publicDeclaration.declaration} result={publicDeclaration.result} interrupted={publicDeclaration.interrupted}
      storytellerAction={declarationAction} send={send} begin={begin} now={now}
      onContinue={() => { cancelSelection(); continueDeclaration(); }}
      picker={!publicDeclaration.result && !publicDeclaration.interrupted ? declarationPicker : undefined} />}
    {active && snapshot.phase === 'night' && snapshot.viewer === 'player' && snapshot.network.connection === 'connected'
      && canViewBook(grant, snapshot.seats.find(seat => seat.id === snapshot.selfSeatId)?.number ?? NaN) && <GrimoireViewer key={grant.id} book={grant}
        names={snapshot.seats.map(({ number, name }) => ({ number, name }))} night={snapshot.round}
        blocked={remoteWriteBlocked(snapshot)} onCover={() => send({ type: 'grimoireClose', id: grant.id })}
        onFinish={() => send({ type: 'grimoireFinish', id: grant.id })} />}
    {!publicDeclarationOpen && snapshot.network.error && <div className="remote-game-notice" role="alert">{snapshot.network.error}</div>}
  </div></GrimoireEditor.Provider></DayDraftProvider></VoiceRoom>;
}
