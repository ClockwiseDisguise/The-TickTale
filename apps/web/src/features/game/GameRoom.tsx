import { createRoomTime } from './roomTime';
import { playerName } from './text/playerName';
import { RoleName } from './text/GameText';
import { canPick, selectionReady } from './selection/types';
import { GameSky, useSkyPhase } from './room/GameSky';
import { GrimoireEditor, grimoireTable, type GrimoirePreview } from './panels/GrimoirePanel';
import { NightInformationNotice } from './night/NightInformation';
import { ActionCard } from './night/ActionCard';
import { useCallback, useEffect, useId, useLayoutEffect, useMemo, useRef, useState, useSyncExternalStore } from 'react';
import { ArrowLeft, BookOpen, Copy, Dices, Eye, Moon, Shield, UserRoundCog, Users } from 'lucide-react';
import { theme } from '../../shared/theme';
import { useLive } from '../single-player/live-storytelling/context';
import { useGuestExit } from '../single-player/guest';
import { GuestTour, TutorialButton, tutorialStep } from '../single-player/GuestGuide';
import { GuestTourPanel } from '../single-player/GuestTourPreview';
import { ACTIVE_ROOM_KEY } from '../../shared/types';
import type { RoomEntry } from '../../shared/types';
import type { ReactNode } from 'react';
import type { AiSettingsResponseDto, RemovalReason } from '@ticktale/protocol';
import { useRemarkVersion } from '../friends/remarkStore';
import { browserStorage } from '../../shared/session';
import { AppHeader, type AccountMenuProps } from '../../app/shell/AppHeader';
import { EmptyState } from '../../shared/ui/EmptyState';
import { LoadingDots } from '../../shared/ui/LoadingDots';
import { Modal } from '../../shared/ui/Modal';
import { notify } from '../../shared/ui/useToast';
import { MotionTabs, usePanelMotion } from '../../shared/motion';
import { compactViewportQuery, phoneViewportQuery, useViewportMatch } from '../../shared/useViewportMatch';
import { createRemoteAdapter } from './adapter/createRemoteAdapter';
import { CATEGORY_NAMES, roleById } from '../../shared/roles/catalog';
import type { Category } from './model';
import type { Command, GameAdapter, RoomMember, RoomSnapshot, Seat } from './model';
import { canEditAiSpeech, guestAiRestricted, isStoryteller, remoteWriteBlocked } from './model';
import { DawnDialog, useDawnNotice } from './room/DawnNotice';
import { RoleIcon } from '../../shared/roles/RoleIcon';
import { RoomMembersPanel } from './room/RoomMembersPanel';
import { RoomEndDialog, type RoomEndAction } from './room/RoomEndDialog';
import type { RoomEndOptions } from './room/RoomEndControls';
import { ScriptInfo } from './room/ScriptInfo';
import { SeatDisplaySettings } from './seats/SeatDisplaySettings';
import { RenameRoomDialog } from './room/RenameRoomDialog';
import { SetRoomKeyDialog } from './room/SetRoomKeyDialog';
import { RoomInviteDialog } from './room/RoomInviteDialog';
import { SeatRing } from './seats/SeatRing';
import { SeatNoteDialog } from './seats/SeatNoteDialog';
import { useSeatNotes } from './seats/useSeatNotes';
import { SelectionBanner } from './selection/SelectionBanner';
import { StaticSummary } from './room/StaticSummary';
import type { SeatView } from './seats/seatView';
import type { Selection } from './selection/types';
import { ChatPanel } from './panels/ChatPanel';
import { PrivateVoicePanel, VoiceBar, VoiceRoom } from './voice/VoiceRoom';
import { PublicClaimModal, canOpenPublicClaim } from './day/PublicClaimModal';
import { PublicDeclarationDialog } from './day/PublicDeclarationDialog';
import { usePublicDeclaration } from './day/usePublicDeclaration';
import { DeclarationFlowDialog } from './day/DeclarationFlowDialog';
import { useDeclarationPresentation } from './day/useDeclarationPresentation';
import { useDeclarationReview } from './day/useDeclarationReview';
import { DecisionsPanel } from './panels/DecisionsPanel';
import { LogsPanel } from './journal/LogsPanel';
import { MyRolePanel } from './panels/MyRolePanel';
import { DealCards } from './deal/DealCards';
import { SettingsPanel } from './preparation/SettingsPanel';
import { PublicSetupPanel } from './preparation/PublicSetupPanel';
import { AiSpeechField } from './preparation/AiSpeechField';
import { aiConfigIssueCopy, StorytellerModeSection, type AiConfigIssue } from './preparation/SetupControls';
import { HttpFailure } from '../../shared/network';
import { getAiSettings } from '../account/remoteTransport';
import { SettlementNotice, SettlementPanel } from './panels/SettlementPanel';
import { VotingPanel } from './day/VotingPanel';
import { PlayerProfileModal } from '../account/PlayerProfileModal';
import { prefetchBubbleThemes } from '../account/useBubbleThemes';
import { prefetchCardBacks } from '../account/useCardBacks';
import { AllocationCounts, SetupIssues, readyToDistribute } from './preparation/SetupFeedback';
import { MobileRoomHeader } from './mobile/MobileRoomHeader';
import { liveRoomTabs, MobileRoomNav, type RoomTab } from './mobile/MobileRoomNav';
import { MobileSelectionDock } from './mobile/MobileSelectionDock';
import { MobilePhaseTransition } from './mobile/MobilePhaseTransition';

type StaticTab = 'status' | 'script' | 'members';
type SelectionOrigin = {
  staticTab: StaticTab; dynamicTab: RoomTab; staticScroll: number; dynamicScroll: number; x: number; y: number;
  trigger: HTMLElement | null; panel: 'static' | 'dynamic'; setupPermission?: 'storyteller' | 'aiSeats';
};
type SelectionSource = Partial<Pick<SelectionOrigin, 'panel' | 'setupPermission'>>;
const isPreparing = (snapshot: RoomSnapshot) => snapshot.phase === 'setup' && !snapshot.rolesDealt;
const tableTabs = {
  status: { name: '对局状态', compactName: '座位', icon: Users },
  script: { name: '剧本信息', compactName: '剧本', icon: BookOpen },
  members: { name: '房间管理', compactName: '房间管理', icon: UserRoundCog },
};

type Props = {
  room: RoomEntry; onLeave(): void; onProfile(): void; onSettings?(): void; onAiSettings?(): void; onFriends?(): void; onLogout?(): void; onRemoved?(reason: RemovalReason): void;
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

function GuestThemeSwitch() {
  const current = useSyncExternalStore(theme.subscribe, theme.read);
  const name = useId();
  return <div className="room-theme" role="radiogroup" aria-label="界面主题">
    {([['system', '系统'], ['dark', '深色'], ['light', '浅色']] as const).map(([value, label]) =>
      <label key={value} title={value === 'system' ? '跟随浏览器外观' : undefined}>
        <input type="radio" className="sr-only" name={name} value={value}
          checked={current === value} onChange={() => theme.write(value)} />
        <span>{label}</span>
      </label>)}
  </div>;
}

export function GameRoom(props: Props) {
  return <GameWorkspace {...props} />;
}

function GameWorkspace({ room, onLeave, onRestart, onProfile, onSettings, onAiSettings, onFriends, onLogout, onRemoved, adapterFactory = createRemoteAdapter, now: clock = Date.now, active = true, hideHeader = false, roomManagement = true, focusPanel, simulation = false, roomHeadingControl, renderRoomTitle, mobileAccount }: Props) {
  const live = useLive();
  const exitGuest = useGuestExit();
  const onlineGuest = room.profile.guest === true;
  const [tourIndex, setTourIndex] = useState<number>();
  const backLabel = exitGuest ? '结束游客体验' : '返回大厅';
  const [settingsOpen, setLiveSettingsOpen] = useState(false);
  const liveSettingsOpen = !!live && settingsOpen;
  const panelId = useId();
  const isCompactViewport = useViewportMatch(compactViewportQuery);
  const isPhone = useViewportMatch(phoneViewportQuery);
  const departure = useRef<'idle' | 'pending' | 'done'>('idle');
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
  const snapshot = useSyncExternalStore(adapter.subscribe, adapter.getSnapshot);
  // 只替换可见内容，实局的快照、页签、草稿和滚动位置都留在原处。
  const tutorialMode = exitGuest ? 'guest' : live ? 'live' : 'manual';
  const canShowTutorial = simulation && active && snapshot.phase !== 'finished' && !live?.isShielded();
  const tour = canShowTutorial && tourIndex !== undefined ? tutorialStep(tourIndex, snapshot, tutorialMode) : undefined;
  const displayed = tour?.snapshot ?? snapshot;
  const announcedDraftNotices = useRef(new Map<string, number>());
  useEffect(() => {
    for (const notice of snapshot.draftNotices ?? []) {
      if (announcedDraftNotices.current.get(notice.actionId) === notice.version) continue;
      announcedDraftNotices.current.set(notice.actionId, notice.version);
      if (active) notify(notice.message, 'info');
    }
  }, [snapshot.draftNotices, active]);
  const roomTitle = exitGuest ? '线下说书 · 游客' : live ? '线下说书' : snapshot.roomTitle ?? room.title;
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
  const { notice: publicDeclaration, acknowledge: continueDeclaration } = usePublicDeclaration(snapshot, declarationScope);
  const declarationReview = useDeclarationReview(snapshot, `${room.id}:${room.profile.id}`);
  const declarationPublication = useDeclarationPresentation(snapshot, declarationScope);
  const privateDeclarationProcessing = host && snapshot.declarationReviewDetails?.stage === 'settling';
  // Storyteller reviews and settles declarations inline in the daytime ActionDeck instead of a blocking modal.
  const storytellerDeclarationInline = host && !declarationPublication.presentation && (
    !!declarationReview.review || privateDeclarationProcessing || (!!publicDeclaration && !publicDeclaration.result && !publicDeclaration.interrupted)
  );
  // In the simulator, identity switching and pending tasks must stay accessible during review.
  const publicDeclarationOpen = snapshot.phase === 'day' && !storytellerDeclarationInline && (
    !!declarationPublication.presentation || !!publicDeclaration?.result || !!publicDeclaration?.interrupted
    || declarationReview.outcome?.allowed === false
    || (!simulation && (!!publicDeclaration || !!declarationReview.review || !!declarationReview.outcome))
  );
  const viewRoom = { ...room, viewer: snapshot.viewer };
  const [preview, setPreview] = useState<GrimoirePreview>();
  const tableSnapshot = grimoireTable(snapshot, preview);
  const editingGrimoire = host && preview && tableSnapshot.grimoire?.players === preview.players ? preview : undefined;
  const sky = useSkyPhase(displayed.phase);
  const now = useMemo(() => createRoomTime(clock()), [clock]);
  const [requestedStaticTab, setStaticTab] = useState<StaticTab>('status');
  const speechHost = canEditAiSpeech(snapshot);
  const aiHostSettings = snapshot.storytellerKind === 'ai' && snapshot.isRoomHost;
  const [requestedDynamicTab, setDynamicTab] = useState<RoomTab>(() => {
    if (snapshot.phase === 'finished') return 'settlement';
    return room.viewer === 'storyteller' || aiHostSettings || speechHost ? 'settings' : 'role';
  });
  const [mobileView, setMobileView] = useState<'table' | 'dynamic'>(() => snapshot.phase === 'setup' && room.viewer !== 'storyteller' && !snapshot.isRoomHost ? 'table' : 'dynamic');
  useEffect(() => {
    if (snapshot.grimoire?.state !== 'viewing') return;
    setStaticTab('status');
    if (isCompactViewport) setMobileView('table');
  }, [snapshot.grimoire?.state]);
  const dynamicTab = liveSettingsOpen ? 'settings' : isCompactViewport && snapshot.viewer === 'spectator' && !['vote', 'chat', 'logs', 'settlement'].includes(requestedDynamicTab) ? 'vote' : requestedDynamicTab;
  const [retainedTabs, setRetainedTabs] = useState<RoomTab[]>([]);
  const [chatUnread, setChatUnread] = useState(false);
  useEffect(() => {
    if (isCompactViewport || live) setRetainedTabs(previous => previous.includes(dynamicTab) ? previous : [...previous, dynamicTab]);
  }, [isCompactViewport, dynamicTab, !!live]);
  const appliedFocus = useRef<number | undefined>(undefined);
  const [avatarPreference, setAvatars] = useState<boolean>();
  const avatars = avatarPreference ?? (!simulation && snapshot.viewer !== 'storyteller' && snapshot.phase !== 'finished');
  const [seatView, setSeatView] = useState<SeatView | null>(null);
  const [noteSeatId, setNoteSeatId] = useState<string | null>(null);
  const seatNotesActive = !isStoryteller(snapshot) && (snapshot.phase === 'night' || snapshot.phase === 'day');
  const seatNotes = useSeatNotes(room.id, snapshot.startedAt, seatNotesActive);
  useEffect(() => { if (!seatNotesActive) setNoteSeatId(null); }, [seatNotesActive]);
  const [selection, setSelection] = useState<Selection | null>(null);
  const staticTab = selection ? (selection.kind === 'players' ? 'status' : 'script') : requestedStaticTab;
  const activeMobileView = tour ? tour.table ? 'table' : 'dynamic'
    : liveSettingsOpen ? 'dynamic' : selection && !publicDeclarationOpen ? 'table' : mobileView;
  const staticHidden = isCompactViewport && activeMobileView !== 'table';
  const dynamicHidden = isCompactViewport && activeMobileView !== 'dynamic';
  const showSelectionDock = isCompactViewport && !!selection && !selection.finishOnPick && selection.presetSeat === undefined && !publicDeclarationOpen;
  const [collapsedRoleGroups, setCollapsedRoleGroups] = useState<Category[]>([]);
  const [closingSelection, setClosingSelection] = useState<Selection | null>(null);
  const [confirmation, setConfirmation] = useState<{ title: string; body: string; action(): void } | null>(null);
  const [pendingEnd, setPendingEnd] = useState<RoomEndAction>();
  const [renameOpen, setRenameOpen] = useState(false);
  const [setKeyOpen, setSetKeyOpen] = useState(false);
  const [invitePanel, setInvitePanel] = useState<'share' | 'settings'>();
  const [distributionOpen, setDistributionOpen] = useState(false);
  const [publicClaimOpen, setPublicClaimOpen] = useState(false);
  const [managedSeatId, setManagedSeatId] = useState<string | null>(null);
  const managedSeat = managedSeatId ? snapshot.seats.find(seat => seat.id === managedSeatId) : undefined;
  const [viewedMember, setViewedMember] = useState<RoomMember | null>(null);
  const [reviewSeatId, setReviewSeatId] = useState<string>();
  // 只有真正经历过准备期（连接中看到过未发牌快照）的客户端才播发牌动画，刷新/重连进入进行中对局时不重播。
  const witnessedSetup = useRef(false);
  const [revealedGameId, setRevealedGameId] = useState(() => snapshot.rolesDealt ? snapshot.gameId : undefined);
  const dealtRole = roleById(snapshot.myRole?.roleId);
  const dealing = active && witnessedSetup.current && snapshot.viewer === 'player' && !!snapshot.rolesDealt && !!snapshot.gameId && !!dealtRole && revealedGameId !== snapshot.gameId;
  useEffect(() => { setReviewSeatId(undefined); }, [snapshot.gameId, snapshot.phase]);
  const resultKey = snapshot.phase === 'finished' && snapshot.gameId
    ? `ticktale.settlement-seen:${room.id}:${room.profile.id}:${snapshot.gameId}` : undefined;
  const viewSettlement = useCallback(() => { setDynamicTab('settlement'); setMobileView('dynamic'); }, []);
  const staticPanel = useRef<HTMLElement>(null); const dynamicPanel = useRef<HTMLElement>(null); const previousPhase = useRef(snapshot.phase); const previousDay = useRef(snapshot.dayStage);
  const staticContent = useRef<HTMLDivElement>(null); const dynamicContent = useRef<HTMLDivElement>(null);
  const publicSelectionContent = useRef<HTMLDivElement>(null);
  usePanelMotion(staticContent, staticHidden ? null : staticTab);
  usePanelMotion(dynamicContent, dynamicHidden ? null : dynamicTab);
  const navigationFrame = useRef<number | undefined>(undefined);
  const selectionOrigin = useRef<SelectionOrigin | null>(null);
  async function copyRoomCode() {
    try {
      await navigator.clipboard.writeText(room.id);
    } catch {
      notify(`复制失败，请手动复制房间号：${room.id}`, 'error');
    }
  }
  const preferSettings = (snapshot.storytellerKind === 'human' && host) || aiHostSettings || speechHost;
  const storytellerTabs: { id: RoomTab; name: string }[] = [
    { id: 'decisions', name: '能力决策' }, { id: 'vote', name: '提名投票' }, { id: 'chat', name: '聊天室' }, { id: 'logs', name: '全局日志' }, { id: 'settings', name: '对局设置' },
  ];
  const availableTabs: { id: RoomTab; name: string }[] = host
    ? storytellerTabs
    : [{ id: 'role', name: '我的角色' }, { id: 'vote', name: '提名投票' }, { id: 'chat', name: '聊天室' }, { id: 'logs', name: '全局日志' }];
  if (snapshot.storytellerKind === 'ai' && !host) availableTabs.push({ id: 'settings', name: snapshot.storytellerControl?.status === 'failed' ? 'AI 暂停' : 'AI 主持' });
  else if (!host && speechHost) availableTabs.push({ id: 'settings', name: '对局设置' });
  if (snapshot.phase === 'finished') availableTabs.unshift({ id: 'settlement', name: '本局结算' });
  const tabs = live ? liveRoomTabs(snapshot).flatMap(id => availableTabs.filter(tab => tab.id === id)) : availableTabs;
  const defaultTab = live && snapshot.phase !== 'setup'
    ? snapshot.phase === 'finished' ? 'settlement' : snapshot.phase === 'day' ? 'vote' : 'decisions'
    : host ? 'settings' : 'role';
  const storytellerHasPendingDecision = host && (
    snapshot.queue.some(item => item.decision && ['active', 'delegated'].includes(item.status))
    || storytellerDeclarationInline
  );
  const visibleDynamicTab = tabs.some(tab => tab.id === (liveSettingsOpen ? requestedDynamicTab : dynamicTab));
  useEffect(() => {
    if (resultKey) viewSettlement();
    else if (preferSettings) setDynamicTab(live ? defaultTab : 'settings');
  }, [snapshot.storytellerKind, preferSettings, host, resultKey, viewSettlement]);
  // 身份变化后原页签可能不再存在（如失去说书人身份后 settings 页签消失），切回当前身份可见的页签，避免右栏空白。
  useEffect(() => { if (!visibleDynamicTab) setDynamicTab(defaultTab); }, [visibleDynamicTab, defaultTab]);
  const declarationAction = host && snapshot.pendingDeclaration && publicDeclaration &&
    snapshot.pendingDeclaration.actor === publicDeclaration.declaration.actor && snapshot.pendingDeclaration.intentId === publicDeclaration.declaration.intentId
    ? snapshot.queue.find(action => action.decision && ['active', 'delegated'].includes(action.status)) : undefined;
  const [hostAiSettings, setHostAiSettings] = useState<AiSettingsResponseDto | null>(null);
  const [hostAiError, setHostAiError] = useState<'unavailable' | null>(null);
  const [aiConfigPrompt, setAiConfigPrompt] = useState<AiConfigIssue | null>(null);
  useEffect(() => {
    if (!publicDeclarationOpen) return;
    setSelection(null); setClosingSelection(null); selectionOrigin.current = null;
    setConfirmation(null); setAiConfigPrompt(null); setDistributionOpen(false); setPublicClaimOpen(false); setManagedSeatId(null); setViewedMember(null); setRenameOpen(false); setSetKeyOpen(false);
    cancelAnimationFrame(navigationFrame.current ?? 0);
  }, [publicDeclarationOpen]);
  const showPublicClaimEntry = canOpenPublicClaim(snapshot);
  useEffect(() => { if (!showPublicClaimEntry) setPublicClaimOpen(false); }, [showPublicClaimEntry]);
  const dawnNotice = useDawnNotice(snapshot, `${room.id}:${room.profile.id}`, active,
    storytellerDeclarationInline || !!selection || publicDeclarationOpen || publicClaimOpen
    || !!confirmation || !!pendingEnd || !!aiConfigPrompt || distributionOpen || !!managedSeat || !!viewedMember);
  const preparing = isPreparing(snapshot);
  const roomHost = snapshot.roomMembers.some(member => member.self && member.host);
  const managesRoom = roomManagement && roomHost;
  const managesGame = host && snapshot.storytellerKind === 'human';
  const endAction = !active || tour || publicDeclarationOpen ? undefined
    : managesRoom && (preparing || snapshot.phase === 'finished') ? 'close'
    : managesGame && (snapshot.phase === 'day' || snapshot.phase === 'night') ? 'forceFinish'
    : undefined;
  useEffect(() => { setPendingEnd(undefined); }, [endAction, snapshot.gameId]);
  const isHostAccount = snapshot.isRoomHost ?? roomHost;
  const canManageAccess = active && roomManagement && isHostAccount && preparing && !live && !simulation;
  useEffect(() => {
    if (!canManageAccess) { setInvitePanel(undefined); setSetKeyOpen(false); }
  }, [canManageAccess]);
  const shouldCheckHostAi = canManageAccess && !onlineGuest;
  useEffect(() => {
    if (!shouldCheckHostAi) { setHostAiSettings(null); setHostAiError(null); setAiConfigPrompt(null); return; }
    let mounted = true;
    const check = () => {
      void getAiSettings().then(settings => {
        if (!mounted) return;
        setHostAiSettings(settings);
        setHostAiError(null);
      }, error => {
        if (!mounted) return;
        if (error instanceof HttpFailure && error.code === 'ai-settings-unavailable') {
          setHostAiSettings(null);
          setHostAiError('unavailable');
        }
      });
    };
    check();
    window.addEventListener('focus', check);
    return () => { mounted = false; window.removeEventListener('focus', check); };
  }, [shouldCheckHostAi, room.profile.id]);
  const aiSeatCount = snapshot.roomMembers.filter(member => member.aiControlled).length;
  const aiTrialMaxSeats = hostAiSettings?.trial?.maxAiSeats || undefined;
  const { aiConfigIssue, aiSourceSummary } = useMemo<{ aiConfigIssue?: AiConfigIssue; aiSourceSummary?: string }>(() => {
    if (hostAiError === 'unavailable') return { aiConfigIssue: 'unavailable' };
    if (!hostAiSettings) return {};
    const trial = hostAiSettings.trial;
    if (trial?.mode === 'trial') {
      if (!trial.available) {
        const issue: AiConfigIssue = trial.unavailableReason === 'account-exhausted'
          ? 'trial-exhausted'
          : trial.unavailableReason === 'site-daily-exhausted'
            ? 'trial-daily-limit'
            : 'trial-disabled';
        return { aiConfigIssue: issue };
      }
      if (trial.maxAiSeats > 0 && aiSeatCount > trial.maxAiSeats) {
        return { aiConfigIssue: 'trial-seat-limit' };
      }
      const remaining = `剩余 ${trial.accountRemaining} / ${trial.accountQuota} 次`;
      return { aiSourceSummary: isCompactViewport ? `平台免费体验\n${remaining}` : `当前 AI 来源：平台免费体验（${remaining}）` };
    }
    const ready = hostAiSettings.entries.some(entry => entry.available && entry.hasKey);
    if (!ready) return { aiConfigIssue: 'unconfigured' };
    return trial?.enabled ? { aiSourceSummary: '当前 AI 来源：我的模型配置' } : {};
  }, [hostAiError, hostAiSettings, aiSeatCount, isCompactViewport]);
  useEffect(() => {
    if (!aiConfigIssue) setAiConfigPrompt(null);
  }, [aiConfigIssue]);
  const openAiSettings = onlineGuest ? undefined : onAiSettings ?? onSettings;
  function requireHostAiConfig(action: () => void, additionalAiSeats = 0) {
    if (aiConfigIssue) { setAiConfigPrompt(aiConfigIssue); return; }
    const trial = hostAiSettings?.trial;
    if (trial?.mode === 'trial' && trial.available && trial.maxAiSeats > 0 && aiSeatCount + additionalAiSeats > trial.maxAiSeats) {
      setAiConfigPrompt('trial-seat-limit');
      return;
    }
    action();
  }
  function canRemoveAiSeatsIn(state: RoomSnapshot) {
    return roomManagement && isPreparing(state) && (state.storytellerKind === 'ai'
      ? state.isRoomHost ?? state.roomMembers.some(member => member.self && member.host)
      : isStoryteller(state));
  }
  function canManageAiSeatsIn(state: RoomSnapshot) {
    return canRemoveAiSeatsIn(state) && !onlineGuest && !guestAiRestricted(state);
  }
  const canManageAiSeats = canManageAiSeatsIn(snapshot);
  const canRemoveAiSeats = canRemoveAiSeatsIn(snapshot);
  const emptyCount = snapshot.seats.filter(seat => !seat.playerId).length;
  const openAiPlayers = canManageAiSeats ? () => {
    showTable('members');
    if (staticContent.current) staticContent.current.scrollTop = 0;
  } : undefined;
  const managedMember = managedSeat?.playerId ? snapshot.roomMembers.find(member => member.id === managedSeat.playerId) : undefined;
  const canManageStoryteller = preparing && (roomHost || host);
  // 真人与 AI 主持都统一在成员面板的「说书人身份」中收回。
  const canTakeStoryteller = preparing && roomHost && !host;
  // 房主兼任说书人时也要保留成员面板入口。
  const canUseAiStoryteller = !onlineGuest && preparing && roomHost && snapshot.storytellerKind !== 'ai';
  const pendingWrite = useRef(false);
  const localCommands = new Set(['selectInformation', 'tick', 'loadHistory']);
  function send(command: Command, onSuccess?: () => void) { try {
    if (!localCommands.has(command.type) && (remoteWriteBlocked(snapshot) || pendingWrite.current)) throw new Error('请等待连接恢复或上一项操作完成。');
    const active = isStoryteller(snapshot) ? snapshot.queue.find(item => item.decision && ['active', 'delegated'].includes(item.status)) : snapshot.myAction;
    const bounded = { ...command, ...(['selectInformation', 'submitAction', 'resolve'].includes(command.type) ? { actionId: command.actionId ?? active?.id } : {}), ...(['vote'].includes(command.type) ? { voterId: command.voterId ?? (snapshot.selfSeatId), voteTargetId: command.voteTargetId ?? snapshot.nomination?.targetId } : {}) };
    const result = adapter.dispatch(bounded);
    // Day abilities and declarations share the same picker lifecycle as night decisions.
    if (selection && (command.intentId || [
      'submitAction', 'answer', 'resolve', 'nominate', 'judgeMadness', 'storytellerKill', 'roleChoice', 'assignSeat',
      'slayerClaim', 'moonchildClaim', 'jugglerClaim', 'klutzClaim',
    ].includes(command.type))) finishSelection();
    if (result && typeof result.then === 'function') {
      pendingWrite.current = true;
      void result.then(() => { onSuccess?.(); if (command.type === 'distribute') setDistributionOpen(false); })
        .catch(error => { notify(error instanceof Error ? error.message : '操作失败，请重试', 'error'); })
        .finally(() => { pendingWrite.current = false; });
    } else { onSuccess?.(); }
    return true;
  } catch (error) { notify(error instanceof Error ? error.message : '操作失败，请重试', 'error'); return false; } }
  function confirm(title: string, body: string, action: () => void) { setConfirmation({ title, body, action }); }
  function leave() {
    if (exitGuest) return exitGuest();
    if (live) {
      if (snapshot.phase === 'finished') onLeave();
      else confirm('返回大厅', '本局会继续保留，未提交的内容需重新录入。', onLeave);
    } else confirm('返回大厅', '返回大厅不会退出房间，随时可重返本局。', onLeave);
  }
  function logout() {
    if (onlineGuest) confirm('退出游客联机？', host && !preparing && snapshot.phase !== 'finished'
      ? '你是说书人，退出会解散房间。暂时离开请选择「返回大厅」。'
      : '想保留座位，请选择「返回大厅」。', onLogout ?? onLeave);
    else confirm('登出账号', '当前对局仍会保留，使用同一账号登录即可重返。', onLogout ?? onLeave);
  }
  function showDynamic(tab: RoomTab) {
    setLiveSettingsOpen(false);
    setDynamicTab(tab);
    setMobileView('dynamic');
  }
  function showTable(tab?: StaticTab) {
    setLiveSettingsOpen(false);
    if (tab) setStaticTab(tab);
    setMobileView('table');
  }
  function begin(request: Omit<Selection, 'selected'>, source: SelectionSource = {}) {
    setClosingSelection(null);
    if (request.kind === 'roles') {
      const roles = snapshot.roles;
      // Initialize once for this picker; later room updates and manual toggles keep their state.
      setCollapsedRoleGroups((Object.keys(CATEGORY_NAMES) as Category[]).filter(category => !roles.some(role => role.team === category && request.eligible.includes(role.icon))));
    }
    const trigger = request.trigger ?? (document.activeElement instanceof HTMLElement ? document.activeElement : null);
    selectionOrigin.current ??= {
      staticTab, dynamicTab, staticScroll: staticContent.current?.scrollTop ?? 0, dynamicScroll: dynamicContent.current?.scrollTop ?? 0,
      x: window.scrollX, y: window.scrollY, trigger, ...source,
      panel: source.panel ?? (staticPanel.current?.contains(trigger) ? 'static' : 'dynamic'),
    };
    const selected = [...new Set(request.initialSelected)].filter(id => request.eligible.includes(id)).slice(0, request.count);
    setSelection({ ...request, selected }); setStaticTab(request.kind === 'players' ? 'status' : 'script');
    cancelAnimationFrame(navigationFrame.current ?? 0);
    navigationFrame.current = requestAnimationFrame(() => {
      if (publicDeclarationOpen) {
        publicSelectionContent.current?.focus({ preventScroll: true });
        return;
      }
      if (staticContent.current) staticContent.current.scrollTop = 0;
      if (!isCompactViewport) staticPanel.current?.scrollIntoView?.({ behavior: 'instant', block: 'nearest' });
      staticPanel.current?.focus({ preventScroll: true });
    });
  }
  function selectionSourceAvailable(state: RoomSnapshot) {
    const origin = selectionOrigin.current;
    if (!origin) return false;
    if (origin.setupPermission === 'storyteller') return isPreparing(state) && isStoryteller(state);
    if (origin.setupPermission === 'aiSeats') return canManageAiSeatsIn(state);
    // The static picker itself replaces its source tab. Dynamic source forms stay mounted while hidden.
    return origin.panel === 'static' || !origin.trigger || origin.trigger.isConnected;
  }
  function choose(id: string) {
    if (selection && !selectionSourceAvailable(adapter.getSnapshot())) {
      finishSelection();
      return;
    }
    if (selection?.presetSeat && snapshot.presetCandidates && !snapshot.presetCandidates.find(item => item.seat === selection.presetSeat)?.roles.includes(id)) return;
    if (!selection || selection.currentSelection?.().disabled || !canPick(selection, id)) return;
    const selected = selection.presetSeat ? [id] : selection.selected.includes(id) ? selection.selected.filter(item => item !== id)
      : selection.count === 1 ? [id]
      : selection.selected.length < selection.count ? [...selection.selected, id] : undefined;
    if (!selected || remoteWriteBlocked(snapshot)) return;
    setSelection({ ...selection, selected });
    selection.complete(selected);
    if (selection.presetSeat || selection.finishOnPick) finishSelection();
  }
  function finishSelection(returnToSubmit = false) {
    const origin = selectionOrigin.current;
    if (!selection) return;
    selectionOrigin.current = null;
    setSelection(null); setClosingSelection(null);
    if (origin) restoreSelectionOrigin(origin, returnToSubmit);
  }
  function restoreSelectionOrigin(origin: SelectionOrigin, returnToSubmit = false) {
    const panel = origin.panel;
    const fallbackTab = live ? defaultTab : host ? 'settings' : snapshot.viewer === 'spectator' && isCompactViewport ? 'vote' : 'role';
    setStaticTab(origin.staticTab);
    setDynamicTab(tabs.some(tab => tab.id === origin.dynamicTab) ? origin.dynamicTab : fallbackTab);
    if (isCompactViewport && !publicDeclarationOpen) setMobileView(panel === 'static' ? 'table' : 'dynamic');
    cancelAnimationFrame(navigationFrame.current ?? 0);
    navigationFrame.current = requestAnimationFrame(() => {
      if (staticContent.current) staticContent.current.scrollTop = origin.staticScroll;
      if (dynamicContent.current) dynamicContent.current.scrollTop = origin.dynamicScroll;
      if (!isCompactViewport) window.scrollTo({ left: origin.x, top: origin.y, behavior: 'instant' });
      const dialog = document.querySelector<HTMLDialogElement>('dialog[open]');
      if (dialog) {
        if (origin.trigger?.isConnected && dialog.contains(origin.trigger)) {
          (origin.trigger.matches(':disabled') ? dialog : origin.trigger).focus({ preventScroll: true });
        }
        return;
      }
      const submitContainer = origin.trigger?.closest('.action-card, .action-shell, [data-selection-form], .voting-action-controls');
      const submit = returnToSubmit ? submitContainer?.querySelector<HTMLButtonElement>('button[data-selection-submit]:not(:disabled)') : undefined;
      const trigger = origin.trigger?.isConnected && !origin.trigger.matches(':disabled') ? origin.trigger : null;
      const target = submit ?? trigger ?? (panel === 'static' ? staticPanel.current : dynamicPanel.current);
      if (submit) submit.scrollIntoView?.({ block: 'nearest' });
      target?.focus({ preventScroll: true });
    });
  }
  function cancelSelection() {
    if (!selection) return;
    selection.cancel?.();
    const origin = selectionOrigin.current;
    const trigger = origin?.trigger;
    setClosingSelection(isCompactViewport ? null : selection);
    setSelection(null); selectionOrigin.current = null;
    cancelAnimationFrame(navigationFrame.current ?? 0);
    if (origin && (isCompactViewport || live) && !publicDeclarationOpen) restoreSelectionOrigin(origin);
    else if (publicDeclarationOpen) navigationFrame.current = requestAnimationFrame(() => {
      const dialog = document.querySelector<HTMLDialogElement>('dialog[open]');
      if (dialog) (trigger?.isConnected && dialog.contains(trigger) && !trigger.matches(':disabled') ? trigger : dialog).focus({ preventScroll: true });
    });
  }
  function preset(seat: Seat) {
    const state = snapshot;
    if (!isStoryteller(state) || state.phase !== 'setup' || state.rolesDealt) return;
    if (!state.scriptId) { notify('请先选择剧本', 'info'); showDynamic('settings'); return; }
    const eligible = state.presetCandidates
      ? state.presetCandidates.find(item => item.seat === seat.number)?.roles ?? []
      : state.network.enabledRoleIds.filter(id => state.script?.roles.includes(id) && !state.secretSeats.some(other => other.id !== seat.id && other.presetRole === id));
    setManagedSeatId(null); setDynamicTab('settings');
    const existing = state.secretSeats.find(item => item.id === seat.id)?.presetRole;
    begin({ kind: 'roles', presetSeat: seat.number, count: 1, eligible, initialSelected: existing ? [existing] : [],
      title: `为 ${playerName(seat.number, seat.name)}预设角色`,
      complete: ([role]) => { if (role) send({ type: 'preset', id: seat.id, text: role }); } },
    { panel: 'static', setupPermission: 'storyteller' });
  }
  function chooseAiSeat(seatId?: string) {
    requireHostAiConfig(() => {
      if (seatId) { send({ type: 'addAiAtSeat', id: seatId }); return; }
      const freeSeats = (state: RoomSnapshot) => state.seats.filter(seat => !seat.playerId).map(seat => seat.id);
      begin({ kind: 'players', count: 1, eligible: freeSeats(snapshot), title: '选择 AI 玩家的空座位',
        currentCandidates: freeSeats, finishOnPick: true, complete: ([id]) => { if (id) send({ type: 'addAiAtSeat', id }); },
      }, { panel: 'static', setupPermission: 'aiSeats' });
    }, 1);
  }
  function arrangeMember(member: RoomMember) {
    const candidates = (state: RoomSnapshot) => state.seats.filter(seat => live ? seat.playerId !== member.id : !seat.playerId);
    const free = candidates(snapshot);
    if (!free.length) { notify('当前没有空座位', 'info'); return; }
    begin({ kind: 'players', count: 1, eligible: free.map(seat => seat.id),
      currentCandidates: state => candidates(state).map(seat => seat.id),
      title: `为「${member.name}」选择座位`, finishOnPick: true,
      complete: ([seatId]) => { const seat = snapshot.seats.find(item => item.id === seatId); if (seat) send({ type: 'assignSeat', id: member.id, value: seat.number }); } },
    { panel: 'static', setupPermission: 'storyteller' });
  }
  function unseatMember(member: RoomMember) {
    if (member.seat === null) return;
    confirm('移出座位', `确认将 ${member.name} 移出 ${member.seat} 号座位？玩家仍留在房间。`, () => send({ type: 'removePlayer', id: String(member.seat) }));
  }
  function kickMember(member: RoomMember) {
    if (member.aiControlled) {
      confirm('移除 AI 玩家', `移除后，${member.seat} 号座位可重新入座。`, () => send({ type: 'kick', id: member.id }));
      return;
    }
    confirm('移出成员', `确认将 ${member.name} 移出房间？`, () => send({ type: 'kick', id: member.id }));
  }
  function transferStoryteller(member: RoomMember) {
    const seatNote = member.seat === null ? '' : `TA 当前在 ${member.seat} 号座位，接任后将让出该座位。`;
    confirm('转让说书人', `确认将说书人身份交给「${member.name}」？${seatNote}`, () => send({ type: 'transferStoryteller', id: member.id }));
  }
  function takeStoryteller() {
    const body = snapshot.storytellerKind === 'ai' ? '收回后由你主持本局，AI 主持将停止。是否继续？' : '收回后由你主持本局，当前说书人将不再主持。是否继续？';
    confirm('收回说书人', body, () => send({ type: 'chooseStoryteller', key: 'human' }));
  }
  function useAiStoryteller() {
    requireHostAiConfig(() => {
      confirm('交给 AI 说书人', 'AI 将使用你的账号模型配置主持本局。是否继续？', () => send({ type: 'chooseStoryteller', key: 'ai' }));
    });
  }
  function leaveMembership() {
    confirm('离开房间', '离开后将退出本房间，不影响其他成员继续游戏。', () => {
      if (remoteWriteBlocked(snapshot) || pendingWrite.current) { notify('请等待连接恢复或上一项操作完成。', 'info'); return; }
      departure.current = 'pending';
      const fail = (error: unknown) => {
        departure.current = 'idle';
        const text = error instanceof Error ? error.message : '离开房间失败，请重试';
        notify(text, 'error');
      };
      try { void Promise.resolve(adapter.dispatch({ type: 'leave' })).then(finishDeparture).catch(fail); }
      catch (error) { fail(error); }
    });
  }
  function choosePerceivedRole(seat: Seat) {
    if (!host || snapshot.phase !== 'setup' || snapshot.rolesDealt) return;
    setManagedSeatId(null);
    const choice = snapshot.setupChoices.find(item => item.seat === seat.number);
    if (choice) begin({ kind: 'roles', count: 1, eligible: choice.candidates, initialSelected: choice.value ? [choice.value] : [],
      currentCandidates: state => state.setupChoices.find(item => item.seat === seat.number && item.id === choice.id)?.candidates ?? [],
      title: choice.prompt, finishOnPick: true,
      complete: ([role]) => { if (role) send({ type: 'roleChoice', id: seat.id, key: choice.id, text: role }); } },
    { panel: 'static', setupPermission: 'storyteller' });
  }
  function reviewSeat(seat: Seat) {
    setReviewSeatId(seat.id); showDynamic('settlement');
    cancelAnimationFrame(navigationFrame.current ?? 0);
    navigationFrame.current = requestAnimationFrame(() => {
      dynamicContent.current?.scrollTo?.({ top: 0, behavior: 'instant' });
      dynamicPanel.current?.scrollIntoView?.({ behavior: 'instant', block: 'start' });
      dynamicPanel.current?.focus({ preventScroll: true });
    });
  }
  function pickSeatNoteRole(seat: Seat, slotIndex: number) {
    if (!seatNotesActive) return;
    const eligible = snapshot.script?.roles.length ? snapshot.script.roles : snapshot.roles.map(role => role.icon);
    const existing = seatNotes.notes[seat.id]?.roles[slotIndex];
    setNoteSeatId(null);
    begin({ kind: 'roles', count: 1, eligible, initialSelected: existing ? [existing] : [],
      title: `为 ${playerName(seat.number, seat.name)}选择推测角色`, finishOnPick: true,
      complete: ([role]) => { seatNotes.setRoleSlot(seat.id, slotIndex, role); setNoteSeatId(seat.id); },
      cancel: () => { setNoteSeatId(seat.id); } },
    { panel: 'static' });
  }
  function seatClick(seat: Seat) {
    if (editingGrimoire) return editingGrimoire.open(seat.number);
    if (preparing) {
      if (host) preset(seat);
      else if (seat.id === snapshot.selfSeatId || (canRemoveAiSeats && snapshot.roomMembers.some(member => member.id === seat.playerId && member.aiControlled))) setManagedSeatId(seat.id);
      else if (!seat.playerId) send({ type: 'sit', id: seat.id });
    } else if (snapshot.phase === 'finished') reviewSeat(seat);
    else if (seatNotesActive) setNoteSeatId(seat.id);
  }
  useEffect(() => () => cancelAnimationFrame(navigationFrame.current ?? 0), []);
  useLayoutEffect(() => {
    if (selection && !selectionSourceAvailable(snapshot)) finishSelection();
  }, [snapshot, selection, dynamicTab]);
  useEffect(() => {
    if (!selectionOrigin.current || !selection?.decisionId) return;
    const action = host ? snapshot.queue.find(item => item.id === selection.decisionId) : snapshot.myAction;
    if (!action || action.id !== selection.decisionId || action.canAnswer === false || snapshot.network.connection !== 'connected') {
      cancelSelection(); notify('当前行动已更新，请查看最新提示。', 'info'); return;
    }
    const live = selection.currentSelection?.();
    const groups = live ? live.allowedGroups : selection.allowedGroups ? action.informationChoice?.eligiblePairs ?? [] : undefined;
    const allowed = live?.eligible ?? (selection.kind === 'players' ? groups?.flat() ?? action.eligiblePlayers
      : action.informationChoice ? action.informationChoice.eligibleRoles
      : action.decision?.grimoire ? (selection.roleField === 'perceivedRole' ? action.decision.grimoire.perceivedRoles : action.decision.grimoire.roles).map(id => snapshot.roles.find(role => role.id === id)?.icon ?? id)
      : action.eligibleRoles.length ? action.eligibleRoles
      : action.decision?.information?.shape === 'role' ? action.decision.information.roles.map(id => snapshot.roles.find(role => role.id === id)?.icon ?? id)
      : action.decision?.registration?.allowed.flatMap(option => option.role ? [snapshot.roles.find(role => role.id === option.role)?.icon ?? option.role] : []) ?? []);
    const bounds = action.decision;
    // An assignment has several pairs, but each picker edits just one cell.
    const pureChoice = bounds && !bounds.roleAssignments && !bounds.fixedRoles && !bounds.roleSets && !bounds.bluffRecipients && ['choosePlayer', 'chooseRole', 'bluffs'].includes(bounds.type);
    const count = pureChoice ? bounds.max : selection.count;
    const min = pureChoice ? bounds.min : selection.min;
    const allowedCounts = pureChoice ? bounds.allowedCounts : selection.allowedCounts;
    const eligible = groups || pureChoice || action.informationChoice ? [...new Set(allowed)] : selection.eligible.filter(id => allowed.includes(id));
    const selected: string[] = [];
    for (const id of selection.selected) {
      if (selected.length < count && canPick({ ...selection, eligible, allowedGroups: groups, selected }, id)) selected.push(id);
    }
    if (min !== selection.min || count !== selection.count || JSON.stringify(allowedCounts) !== JSON.stringify(selection.allowedCounts) || eligible.length !== selection.eligible.length ||
        eligible.some((id, index) => id !== selection.eligible[index]) || selected.length !== selection.selected.length ||
        JSON.stringify(groups) !== JSON.stringify(selection.allowedGroups)) {
      setSelection({ ...selection, min, count, allowedCounts, eligible, selected, allowedGroups: groups }); notify('可选范围已更新。', 'info');
    }
  }, [snapshot]);
  useEffect(() => {
    setSelection(current => {
      if (!current) return current;
      const eligible = current.presetSeat && snapshot.presetCandidates
        ? snapshot.presetCandidates.find(item => item.seat === current.presetSeat)?.roles ?? []
        : current.currentSelection?.().eligible ?? current.currentCandidates?.(snapshot);
      if (!eligible || (eligible.length === current.eligible.length && eligible.every((id, index) => current.eligible[index] === id))) return current;
      return { ...current, eligible, selected: current.selected.filter(id => eligible.includes(id)) };
    });
  }, [snapshot]);
  useEffect(() => {
    if (!selectionOrigin.current || !selection?.currentSelection) return;
    const current = selection.currentSelection();
    if (current.disabled && !remoteWriteBlocked(snapshot)) { finishSelection(); return; }
    if (current.selected.length !== selection.selected.length || current.selected.some((id, index) => id !== selection.selected[index])) {
      setSelection(value => value === selection ? { ...value, selected: current.selected } : value);
    }
  }, [snapshot, selection]);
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
      setSelection(null); setClosingSelection(null); selectionOrigin.current = null; cancelAnimationFrame(navigationFrame.current ?? 0);
      if (snapshot.phase === 'finished') { setLiveSettingsOpen(false); viewSettlement(); setStaticTab('status'); setAvatars(false); }
      else if (!preserveChat) {
        if (snapshot.phase === 'night') setDynamicTab(host ? 'decisions' : 'role');
        if (snapshot.phase === 'day') setDynamicTab(host ? 'vote' : snapshot.dayStage === 'chat' ? 'chat' : 'vote');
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
    setSelection(null); setClosingSelection(null); selectionOrigin.current = null;
    cancelAnimationFrame(navigationFrame.current ?? 0);
    showDynamic(focus.tab);
  }, [active, live?.focusRequest?.key, focusPanel?.key, snapshot.network.connection]);
  useEffect(() => {
    if (!snapshot.rolesDealt) return;
    setManagedSeatId(null); setDistributionOpen(false); setConfirmation(null); setAiConfigPrompt(null);
    setSelection(null); setClosingSelection(null); selectionOrigin.current = null;
    cancelAnimationFrame(navigationFrame.current ?? 0);
  }, [snapshot.rolesDealt]);
  // 发牌时先把圆桌放回视野，动画才能测量到座位坐标。
  useLayoutEffect(() => {
    if (!dealing) return;
    setStaticTab('status');
    if (isCompactViewport) setMobileView('table');
  }, [dealing, isCompactViewport]);
  useEffect(() => {
    if (snapshot.network.connection === 'connected' && snapshot.storytellerKind !== undefined && !snapshot.rolesDealt) witnessedSetup.current = true;
  }, [snapshot.network.connection, snapshot.storytellerKind, snapshot.rolesDealt]);

  const bannerSelection = selection ?? (!isCompactViewport ? closingSelection : null);
  const goToFriends = !onlineGuest && onFriends ? () => { if (snapshot.phase === 'setup' || snapshot.phase === 'finished') onFriends(); else confirm('前往好友页面', '当前对局仍会保留，可随时从好友页返回房间。', onFriends); } : undefined;
  const goToSettings = !onlineGuest && onSettings ? () => { if (snapshot.phase === 'setup' || snapshot.phase === 'finished') onSettings(); else confirm('前往设置', '当前对局仍会保留，可随时从大厅返回房间。', onSettings); } : undefined;
  const common = { room: viewRoom, snapshot, send, begin, now };
  if (snapshot.storytellerKind === undefined) return <div className="account-shell">
    {!hideHeader && <AppHeader profile={room.profile} onHome={onLeave} onProfile={onProfile} onSettings={goToSettings} onLogout={logout} />}
    <main className="account-main loading-page"><div className="room-connection">
      <LoadingDots label={snapshot.network.connection === 'disconnected' ? '正在重新连接' : '正在加载房间'} />
      {snapshot.network.connection === 'disconnected' && <p>连接暂时中断，恢复后将自动继续。</p>}
      {snapshot.network.error && <p role="alert">{snapshot.network.error}</p>}
      <button type="button" className="text-button" onClick={onLeave}>返回大厅</button>
    </div></main>
  </div>;
  const localAccount = {
    profile: room.profile,
    onFriends: goToFriends,
    onProfile: () => {
      if (snapshot.phase === 'setup' || snapshot.phase === 'finished') onProfile();
      else confirm('前往个人主页', '当前对局仍会保留，可随时从大厅返回房间。', onProfile);
    },
    onSettings: goToSettings,
    onLogout: logout,
  };
  const toggleSettings = () => {
    if (live && snapshot.phase !== 'setup') setLiveSettingsOpen(open => !open);
    else showDynamic('settings');
  };
  const canOpenHeaderSettings = host || snapshot.storytellerKind === 'ai' || speechHost;
  const grouped = isCompactViewport && !live && !simulation;
  const endBlocked = remoteWriteBlocked(snapshot) || !!live?.busy || !!selection;
  const endOptions: RoomEndOptions | undefined = endAction ? {
    showDisband: managesRoom, showFinish: managesGame, action: endAction, disabled: endBlocked,
    open: setPendingEnd,
  } : undefined;
  const settings = <SeatDisplaySettings avatars={avatars} onAvatarsChange={setAvatars} seatView={seatView}
    endOptions={isCompactViewport ? endOptions : undefined}
    gameSettings={grouped && canOpenHeaderSettings ? {
      label: snapshot.storytellerKind === 'ai' ? 'AI 主持设置' : '对局设置', open: toggleSettings,
    } : undefined}
    seatCount={snapshot.seats.length} onSeatViewChange={setSeatView}
    canRename={roomManagement && snapshot.isRoomHost === true} onRename={() => setRenameOpen(true)}
    canSetRoomKey={canManageAccess} onSetRoomKey={() => setSetKeyOpen(true)}
    onAccessSettings={canManageAccess ? () => setInvitePanel('settings') : undefined}
    themeSwitch={exitGuest || onlineGuest ? <GuestThemeSwitch /> : undefined} />;
  const roomStatus = <span className={`room-status${snapshot.network.connection !== 'connected' ? ' room-status--offline' : ''}`}
    role="status" title="重连后将自动同步最新对局状态。"><i aria-hidden="true" />
    {snapshot.network.connection === 'connected' ? '已连接' : snapshot.network.connection === 'connecting' ? '正在连接' : '连接中断，正在重连'}
  </span>;
  const roomMeta = <>
    {live ? !isCompactViewport && displayed.phase !== 'setup' && <button type="button" className="button button--secondary button--small"
      aria-pressed={liveSettingsOpen} disabled={!!selection} onClick={toggleSettings}><Dices size={16} />对局设置</button>
    : <button type="button" className="room-code" title="复制房间号" aria-label={`复制房间号 ${room.id}`} onClick={() => void copyRoomCode()}>
      #{room.id}<Copy size={13} aria-hidden="true" />
    </button>}
    <span className={`identity-badge identity-badge--${viewRoom.viewer}`}>
      {host ? <Shield size={14} /> : viewRoom.viewer === 'spectator' ? <Eye size={14} /> : <Moon size={14} />}
      {host ? '说书人' : viewRoom.viewer === 'spectator' ? '观众' : '玩家'}
    </span>
  </>;

  const mobilePanelClass = (inactive: boolean) => isCompactViewport ? inactive ? ' game-box--mobile-hidden' : ' game-box--mobile-active' : '';
  const staticOrder: StaticTab[] = isCompactViewport ? ['status', 'script', 'members'] : ['status', 'members', 'script'];
  const shownTabs = tabs.filter(tab => !isCompactViewport || snapshot.viewer !== 'spectator' || ['vote', 'chat', 'logs', 'settlement'].includes(tab.id));
  if (liveSettingsOpen) shownTabs.push({ id: 'settings', name: '对局设置' });
  const selectionNames = showSelectionDock && selection ? selection.selected.map(id => {
    if (selection.kind === 'roles') return roleById(id)?.name ?? snapshot.roles.find(role => role.id === id)?.name ?? id;
    const seat = snapshot.seats.find(item => item.id === id);
    return seat ? playerName(seat.number, seat.name) : id;
  }) : [];

  function renderDynamicTab(tab: RoomTab) {
    switch (tab) {
      case 'settlement':
        return <SettlementPanel key={`${snapshot.gameId}:${reviewSeatId ?? 'all'}`} snapshot={snapshot} send={send} confirm={confirm}
          leave={leave} selectedSeatId={reviewSeatId} live={!!live}
          onClearSeat={() => { setReviewSeatId(undefined); }} />;
      case 'settings':
        return snapshot.storytellerKind === 'ai'
          ? <PublicSetupPanel snapshot={snapshot} send={send} onOpenMembers={openAiPlayers}
            aiConfigIssue={aiConfigIssue} aiTrialMaxSeats={aiTrialMaxSeats} aiSourceSummary={aiSourceSummary} onConfigureAi={openAiSettings}
            onStartGame={() => requireHostAiConfig(() => send({ type: 'distribute' }))}
            canTakeStoryteller={roomManagement && canTakeStoryteller} onTakeStoryteller={takeStoryteller} />
          : host ? <SettingsPanel {...common} confirm={confirm} distribute={() => setDistributionOpen(true)} onRestart={onRestart}
            onOpenMembers={openAiPlayers}
            onTutorial={canShowTutorial && !selection ? startTutorial : undefined}
            onClose={liveSettingsOpen ? () => setLiveSettingsOpen(false) : undefined}
            canTakeStoryteller={roomManagement && canTakeStoryteller} canUseAiStoryteller={roomManagement && canUseAiStoryteller}
            onTakeStoryteller={takeStoryteller} onUseAiStoryteller={useAiStoryteller} />
          : speechHost && <div className="game-panel-body game-stack settings-panel">
            <StorytellerModeSection snapshot={snapshot} disabled={remoteWriteBlocked(snapshot)} send={send}
              canTakeStoryteller={roomManagement && canTakeStoryteller} canUseAiStoryteller={roomManagement && canUseAiStoryteller}
              onTakeStoryteller={takeStoryteller} onUseAiStoryteller={useAiStoryteller} />
            <AiSpeechField value={snapshot.aiSpeech} editable disabled={remoteWriteBlocked(snapshot)} send={send} />
          </div>;
      case 'decisions':
        return snapshot.phase === 'finished'
          ? <EmptyState title="本局已结束" description="可前往日志复盘本局过程。" />
          : <DecisionsPanel key={simulation && !live && isStoryteller(snapshot) ? `${focusPanel?.key}:${snapshot.queue.find(item => item.decision && item.status === 'active')?.decision?.id}` : undefined} {...common} confirm={confirm}
            declarationReview={storytellerDeclarationInline ? declarationReview.review : undefined}
            declarationProcessingAction={privateDeclarationProcessing ? snapshot.queue.find(item => item.decision && ['active', 'delegated'].includes(item.status)) : undefined}
            legacyDeclarationAction={storytellerDeclarationInline ? declarationAction : undefined} />;
      case 'logs':
        return <LogsPanel snapshot={snapshot} onLoadEarlier={() => send({ type: 'loadHistory' })} />;
      case 'chat':
        return <ChatPanel room={viewRoom} snapshot={snapshot} chat={adapter.chat} now={now}
          active={active} visible={active && !publicDeclarationOpen && !dynamicHidden && dynamicTab === 'chat'} onUnreadChange={setChatUnread} />;
      case 'declaration':
        return null;
      case 'vote':
        return <VotingPanel {...common} confirm={confirm} decisionCard={!host && snapshot.phase === 'day' && snapshot.myAction?.decision && snapshot.myAction.canAnswer ? <ActionCard action={snapshot.myAction} snapshot={snapshot} begin={begin} send={send} host={false} now={now} /> : undefined} />;
      case 'role':
        return dealing
          ? <div className="game-panel-body"><EmptyState title="身份牌已送达" description="请在桌面中央翻开你的身份牌。" icon={<Moon size={38} />} /></div>
          : <MyRolePanel key={focusPanel?.tab === 'role' ? focusPanel.key : undefined} {...common} />;
    }
  }

  const declarationPicker = selection && host ? <div className="game-box">
    <div className="game-box__heading"><SelectionBanner selection={selection} cancel={cancelSelection} contentRef={publicSelectionContent} /></div>
    <div className="game-box__content" ref={publicSelectionContent} tabIndex={-1}>
      {selection.kind === 'players'
        ? <SeatRing snapshot={tableSnapshot} avatars={avatars} selection={selection} onChoose={choose} onSeat={() => {}} onManage={() => {}} now={now} />
        : <ScriptInfo snapshot={snapshot} selection={selection} choose={choose} collapsedCategories={collapsedRoleGroups} onToggleCategory={category => setCollapsedRoleGroups(list => list.includes(category) ? list.filter(id => id !== category) : [...list, category])} />}
    </div>
  </div> : undefined;

  const mobileDetails = <>{roomMeta}{roomStatus}</>;
  function startTutorial() { setTourIndex(0); }
  const displayedStaticTab = tour ? 'status' : staticTab;
  const displayedTab = tour?.tab ?? dynamicTab;
  const displayedTabs = !tour ? tabs : live ? liveRoomTabs(displayed).flatMap(id => storytellerTabs.filter(tab => tab.id === id)) : storytellerTabs;
  const tutorialButton = canShowTutorial && !selection &&
    <TutorialButton start={startTutorial} mode={tutorialMode} ownerId={mobileAccount?.profile.id} />;
  const customTitle = renderRoomTitle?.(!!selection || !!editingGrimoire || publicDeclarationOpen || remoteWriteBlocked(snapshot),
    isCompactViewport ? mobileDetails : undefined);

  return <VoiceRoom key={room.id + '/' + room.profile.id} roomId={room.id} snapshot={snapshot} blocked={publicDeclarationOpen}
    enabled={active && !simulation && !live && !exitGuest && adapterFactory === createRemoteAdapter}>
    <GrimoireEditor.Provider value={{preview: setPreview, showTable: () => showTable('status')}}><div className="game-app" data-phase={displayed.phase} data-sky={sky}><GameSky />
    {active && (isCompactViewport ? <MobileRoomHeader title={exitGuest ? '线下说书' : roomTitle} snapshot={displayed} now={now} hideClock={!!live}
      control={live ? <button type="button" className="icon-button mobile-room-header__back back-button" aria-label={backLabel} onClick={leave}><ArrowLeft size={19} /></button> : roomHeadingControl}
      customTitle={customTitle} details={mobileDetails} settings={<>{tutorialButton}<VoiceBar mobile />{settings}</>}
      onOpenRoomSettings={!grouped && canOpenHeaderSettings && !(live && selection) ? toggleSettings : undefined}
      roomSettingsActive={displayedTab === 'settings' && activeMobileView === 'dynamic'}
      account={mobileAccount ?? (!hideHeader ? localAccount : undefined)} onLeave={leave} blocked={publicDeclarationOpen} />
      : !hideHeader && <div inert={publicDeclarationOpen}><AppHeader {...localAccount} onHome={leave} /></div>)}

    <main className="game-workspace" inert={publicDeclarationOpen}>
      {!isCompactViewport && <div className="room-heading">
        <div className="room-heading__identity">{roomHeadingControl}<button type="button" className="icon-button back-button" aria-label={backLabel} onClick={leave}><ArrowLeft size={18} /></button>
          <div className="room-heading__title">{customTitle ?? <h1 title={roomTitle}>{roomTitle}</h1>}<span className="room-heading__status">{roomStatus}{settings}</span></div>
        </div>
        <div className="voice-desktop"><VoiceBar /><PrivateVoicePanel invitationsOnly /></div>
        <div className="room-heading__meta">{tutorialButton}{roomMeta}</div>
      </div>}
      <div className={`game-columns ${selection ? 'game-columns--selecting' : ''}`}>
        <section ref={staticPanel} hidden={staticHidden} className={`game-box game-box--static${selection ? ' game-box--selecting' : ''}${mobilePanelClass(staticHidden)}`} tabIndex={-1} aria-label="对局静态展示">
          <div className="game-box__heading">
            <MotionTabs activeKey={displayedStaticTab} className="game-tabs game-tabs--table" label="对局展示">
              {staticOrder.map(tab => {
                const entry = tableTabs[tab];
                return <button key={tab} type="button" role="tab" disabled={publicDeclarationOpen || (!!selection && staticTab !== tab)}
                  aria-selected={displayedStaticTab === tab} aria-controls={`${panelId}-static`} id={`${panelId}-tab-${tab}`}
                  onClick={() => {
                    if (tab === 'members' && staticContent.current) staticContent.current.scrollTop = 0;
                    setStaticTab(tab);
                  }} className={displayedStaticTab === tab ? 'is-active' : ''}>
                  {!isCompactViewport && <entry.icon size={16} />}{isCompactViewport ? entry.compactName : entry.name}
                </button>;
              })}
            </MotionTabs>
            {!(live && displayedStaticTab === 'members') && (!isCompactViewport || (!selection && displayedStaticTab !== 'members')) && <StaticSummary snapshot={tour?.snapshot ?? tableSnapshot} tab={displayedStaticTab} />}
            {bannerSelection && <SelectionBanner key={staticTab} contentRef={staticContent} selection={bannerSelection} cancel={cancelSelection}
              exiting={!selection} onExited={() => setClosingSelection(null)} mobile={isCompactViewport} showCancel={!showSelectionDock} />}
          </div>
          {tour && <div className="game-box__content" data-guest-preview="table" inert>
            <SeatRing snapshot={tour.snapshot} compact={isCompactViewport} now={0} selection={null}
              onSeat={() => {}} onChoose={() => {}} onManage={() => {}} />
          </div>}
          <div ref={staticContent} hidden={!!tour} id={`${panelId}-static`} role="tabpanel" aria-labelledby={`${panelId}-tab-${staticTab}`} className="game-box__content">
            {staticTab === 'status' && <SeatRing snapshot={tableSnapshot} avatars={avatars} seatView={seatView}
              compact={isCompactViewport} onSeatViewChange={isCompactViewport && isPhone ? setSeatView : undefined}
              review={snapshot.phase === 'finished' ? { selectedSeatId: reviewSeatId, relatedSeats: [] } : undefined}
              seatNotes={seatNotes.notes}
              onOpenPublicClaim={showPublicClaimEntry && !publicDeclarationOpen ? () => setPublicClaimOpen(true) : undefined}
              selection={selection} onChoose={choose} onSeat={seatClick} onPerceivedRole={choosePerceivedRole}
              onManage={seat => editingGrimoire ? editingGrimoire.open(seat.number) : snapshot.phase === 'finished' ? reviewSeat(seat) : preparing ? setManagedSeatId(seat.id) : seatNotesActive ? setNoteSeatId(seat.id) : undefined} now={now} />}
            {staticTab === 'members' && <RoomMembersPanel
              endOptions={isCompactViewport ? undefined : endOptions}
              aiSeats={canManageAiSeats ? {
                pick: () => chooseAiSeat(),
                fill: () => requireHostAiConfig(() => send({ type: 'fillAiSeats' }), emptyCount),
                clear: () => send({ type: 'clearAiSeats' }),
              } : canRemoveAiSeats && aiSeatCount ? { clear: () => send({ type: 'clearAiSeats' }) } : undefined}
              aiConfigIssue={aiConfigIssue} aiTrialMaxSeats={aiTrialMaxSeats} onConfigureAi={openAiSettings}
              onTransferHost={roomManagement && snapshot.isRoomHost
                ? member => confirm('转让房主', '确认将房间管理权交给' + member.name + '？' + (preparing && snapshot.hasKey ? '已发的免密邀请链接将立即失效。' : ''), () => send({ type: 'transferHost', id: member.id }))
                : undefined}
              snapshot={snapshot} canArrange={host && preparing} canKick={roomManagement && roomHost && preparing}
              canLeave={roomManagement && preparing && !roomHost && !host} busy={remoteWriteBlocked(snapshot) || !!live?.busy}
              onRename={live?.rename}
              onArrange={arrangeMember} onUnseat={unseatMember} onKick={kickMember} onLeaveRoom={leaveMembership}
              onViewProfile={roomManagement && !onlineGuest ? member => setViewedMember(member) : undefined} onInvite={roomManagement && preparing ? goToFriends : undefined}
              canTransferStoryteller={roomManagement && canManageStoryteller} canTakeStoryteller={roomManagement && canTakeStoryteller}
              canUseAiStoryteller={roomManagement && canUseAiStoryteller}
              onTransferStoryteller={transferStoryteller} onTakeStoryteller={takeStoryteller} onUseAiStoryteller={useAiStoryteller} />}
            {staticTab === 'script' && <ScriptInfo snapshot={snapshot} selection={selection} choose={choose} collapsedCategories={collapsedRoleGroups}
              onToggleCategory={category => setCollapsedRoleGroups(list => list.includes(category) ? list.filter(id => id !== category) : [...list, category])} />}
          </div>
        </section>
        <section ref={dynamicPanel} hidden={dynamicHidden} className={`game-box game-box--dynamic${mobilePanelClass(dynamicHidden)}`} tabIndex={-1} aria-label="角色与对局操作">
          {!isCompactViewport && <MotionTabs activeKey={displayedTab} className="game-tabs game-tabs--dynamic"
            style={{ gridTemplateColumns: `repeat(${displayedTabs.length}, minmax(0, 1fr))` }} label="对局操作">
            {displayedTabs.map(tab => <button type="button" disabled={publicDeclarationOpen || (!!live && !!selection)} key={tab.id} role="tab"
              id={`${panelId}-tab-${tab.id}`} aria-selected={displayedTab === tab.id} aria-controls={`${panelId}-dynamic`}
              className={displayedTab === tab.id ? 'is-active' : ''} onClick={() => showDynamic(tab.id)}>
              {tab.name}{!tour && tab.id === 'decisions' && storytellerHasPendingDecision && <i className="game-tab-dot" aria-hidden="true" />}
            </button>)}
          </MotionTabs>}
          {tour && <div className="game-box__content" data-guest-preview="dynamic" inert>
            <div className="game-dynamic-view"><GuestTourPanel scene={tour.scene} snapshot={tour.snapshot} room={viewRoom} /></div>
          </div>}
          <div ref={dynamicContent} hidden={!!tour} className="game-box__content" id={`${panelId}-dynamic`} role="tabpanel"
            aria-labelledby={isCompactViewport || liveSettingsOpen ? undefined : `${panelId}-tab-${dynamicTab}`}
            aria-label={isCompactViewport || liveSettingsOpen ? shownTabs.find(tab => tab.id === dynamicTab)?.name : undefined}>
            {shownTabs.filter(tab => tab.id === dynamicTab || (tab.id === 'settings' && speechHost)
              || retainedTabs.includes(tab.id) || (isCompactViewport && tab.id === 'chat'))
              .map(tab => <div key={tab.id} className={`game-dynamic-view${tab.id === 'chat' ? ' game-dynamic-view--chat' : ''}`}
                hidden={tab.id !== dynamicTab}>{renderDynamicTab(tab.id)}</div>)}
          </div>
        </section>
      </div>
      {showSelectionDock && selection && <MobileSelectionDock selection={selection} names={selectionNames} onCancel={cancelSelection}
        onReturn={() => { if (selectionReady(selection)) finishSelection(true); }} />}
      {active && isCompactViewport && <PrivateVoicePanel invitationsOnly />}
      {active && isCompactViewport && <MobileRoomNav snapshot={displayed} panelId={panelId} live={!!live}
        current={activeMobileView === 'table' ? 'table' : displayedTab} unread={chatUnread} locked={!!selection || publicDeclarationOpen}
        onSelect={destination => { if (destination === 'table') showTable(); else showDynamic(destination); }} />}
    </main>
    {pendingEnd && pendingEnd === endAction && <RoomEndDialog action={pendingEnd} disabled={endBlocked}
      send={send} onClose={() => setPendingEnd(undefined)} />}
    {active && isPhone && !tour && snapshot.network.connection === 'connected' &&
      <MobilePhaseTransition phase={snapshot.phase} />}
    {tour && <GuestTour step={tour} navigate={setTourIndex} />}
    {active && !publicDeclarationOpen && viewRoom.viewer === 'player' && <NightInformationNotice key={room.id + room.profile.id + snapshot.selfSeatId} information={simulation
      ? (snapshot.nightInformation ?? []).filter(info => ['identity', 'alignment', 'abilityState', 'preacherChosen', 'permanentCaretaker'].includes(info.messageType))
      : snapshot.nightInformation ?? []}
      phaseKey={`${snapshot.phase === 'day' ? 'D' : 'N'}${snapshot.round}`}
      storageKey={['ticktale.information-seen', room.id, snapshot.gameId, room.profile.id, snapshot.selfSeatId].join(':')}
      blocked={!!snapshot.myAction?.canAnswer || snapshot.phase === 'finished' || dealing || publicClaimOpen || !!confirmation || !!pendingEnd || !!aiConfigPrompt || distributionOpen || !!managedSeat} onView={() => {
      setSelection(null); selectionOrigin.current = null; showDynamic('role');
      cancelAnimationFrame(navigationFrame.current ?? 0);
      navigationFrame.current = requestAnimationFrame(() => {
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
    {active && !publicDeclarationOpen && publicClaimOpen && showPublicClaimEntry && <PublicClaimModal snapshot={snapshot} send={send} onClose={() => setPublicClaimOpen(false)} />}
    {active && !publicDeclarationOpen && renameOpen && <RenameRoomDialog title={roomTitle} busy={remoteWriteBlocked(snapshot)}
      onClose={() => setRenameOpen(false)} onSubmit={title => send({ type: 'renameRoom', text: title }, () => setRenameOpen(false))} />}
    {active && !publicDeclarationOpen && seatNotesActive && noteSeatId && (() => {
      const target = snapshot.seats.find(seat => seat.id === noteSeatId);
      return target ? <SeatNoteDialog seat={target} note={seatNotes.notes[target.id]}
        onPickRole={slotIndex => pickSeatNoteRole(target, slotIndex)}
        onRemoveRole={slotIndex => seatNotes.setRoleSlot(target.id, slotIndex, undefined)}
        onToggleAlignment={alignment => seatNotes.toggleAlignment(target.id, alignment)}
        onToggleStatus={status => seatNotes.toggleStatus(target.id, status)}
        onChangeText={text => seatNotes.setText(target.id, text)}
        onClear={() => seatNotes.clearSeat(target.id)}
        onClose={() => setNoteSeatId(null)} /> : null;
    })()}
    {canManageAccess && !publicDeclarationOpen && invitePanel && <RoomInviteDialog roomId={room.id}
      showSettings={invitePanel === 'settings'} onClose={() => setInvitePanel(undefined)} />}
    {canManageAccess && !publicDeclarationOpen && setKeyOpen && <SetRoomKeyDialog busy={remoteWriteBlocked(snapshot)} hasKey={snapshot.hasKey}
      onClose={() => setSetKeyOpen(false)} onSubmit={roomKey => send(roomKey === null
        ? { type: 'setRoomKey', removeKey: true } : { type: 'setRoomKey', text: roomKey }, () => setSetKeyOpen(false))} />}
    {active && !publicDeclarationOpen && confirmation && <Modal title={confirmation.title} onClose={() => setConfirmation(null)} footer={<><button className="button button--secondary" onClick={() => setConfirmation(null)}>取消</button><button className="button button--primary" onClick={() => { const action = confirmation.action; setConfirmation(null); action(); }}>确认</button></>}><p>{confirmation.body}</p></Modal>}
    {active && !publicDeclarationOpen && aiConfigPrompt && (() => {
      const copy = aiConfigIssueCopy(aiConfigPrompt, aiTrialMaxSeats);
      return <Modal
        title={copy.title}
        onClose={() => setAiConfigPrompt(null)}
        footer={copy.actionLabel && openAiSettings
          ? <><button type="button" className="button button--secondary" onClick={() => setAiConfigPrompt(null)}>稍后再说</button><button type="button" className="button button--primary" onClick={() => { setAiConfigPrompt(null); openAiSettings(); }}>{copy.actionLabel}</button></>
          : <button type="button" className="button button--primary" onClick={() => setAiConfigPrompt(null)}>知道了</button>}>
        <p>{copy.modal}</p>
        {copy.actionLabel && <p className="muted">前往设置不会退出当前房间，调整后可随时返回继续开局。</p>}
      </Modal>;
    })()}
    {active && !publicDeclarationOpen && distributionOpen && host && preparing && <Modal title="确认分发角色" onClose={() => setDistributionOpen(false)} footer={<><button className="button button--secondary" onClick={() => setDistributionOpen(false)}>返回修改</button><button className="button button--primary" disabled={remoteWriteBlocked(snapshot) || !readyToDistribute(snapshot)} onClick={() => { if (!readyToDistribute(snapshot)) return; if (snapshot.roomMembers.some(member => member.aiControlled) && aiConfigIssue) { setDistributionOpen(false); setAiConfigPrompt(aiConfigIssue); return; } send({ type: 'distribute' }); }}>确认分发</button></>}><p>{live ? '请核对座次和角色，确认后座次将锁定。可用「给玩家看」逐一展示身份。' : '请核对角色配置。分发后座位将锁定，玩家仅会收到各自视角下的身份。'}</p><AllocationCounts snapshot={snapshot} /><SetupIssues snapshot={snapshot} />{!readyToDistribute(snapshot) && <p className="form-error" role="status">房间准备状态已变化，请返回修改后重新核对。</p>}<div className="distribution-review">{snapshot.seats.map(seat => { const secret = snapshot.secretSeats.find(item => item.id === seat.id); const role = roleById(secret?.presetRole); return <div key={seat.id}><span>{seat.number}号</span><strong>{seat.name}</strong><RoleIcon role={role} size={32} /><span>{role ? <RoleName id={role.id} /> : '未分配'}{secret?.presetPerceivedRole && <small className="drunk-perception">{role?.id === 'Alchemist' ? '能力' : '认知'}：<RoleName id={secret.presetPerceivedRole} /></small>}</span></div>; })}</div></Modal>}
    {active && !publicDeclarationOpen && viewedMember && <PlayerProfileModal accountId={viewedMember.id} fallbackName={viewedMember.name} onClose={() => setViewedMember(null)} />}
    {active && !publicDeclarationOpen && managedSeat && <Modal title={playerName(managedSeat.number, managedSeat.name ?? '空座位')} onClose={() => setManagedSeatId(null)}>
      <div className="game-stack">
        {snapshot.phase === 'setup' ? <>
          {canManageAiSeats && !managedSeat.playerId && <button className="button button--secondary"
            disabled={remoteWriteBlocked(snapshot) || (snapshot.memberLimit !== undefined && snapshot.roomMembers.length >= snapshot.memberLimit)}
            onClick={() => { setManagedSeatId(null); chooseAiSeat(managedSeat.id); }}>在此座位添加 AI 玩家</button>}
          {canRemoveAiSeats && managedMember?.aiControlled && <button className="button button--secondary" disabled={remoteWriteBlocked(snapshot)}
            onClick={() => { setManagedSeatId(null); kickMember(managedMember); }}>移除 AI 玩家</button>}
          {host ? <>
            <button className="button button--secondary" onClick={() => preset(managedSeat)}>选择 / 更换预设角色</button>
            <button className="button button--ghost" onClick={() => { send({ type: 'preset', id: managedSeat.id, text: '' }); setManagedSeatId(null); }}>清除角色预设</button>
            {!managedSeat.playerId && snapshot.roomMembers.some(member => member.seat === null && !member.storyteller) && <div className="game-stack">
              <p className="muted">选择一名未落座成员坐到 {managedSeat.number} 号座位：</p>
              {snapshot.roomMembers.filter(member => member.seat === null && !member.storyteller).map(member => <button key={member.id} type="button"
                className="button button--secondary" aria-label={`安排${member.name}入座`} disabled={remoteWriteBlocked(snapshot)}
                onClick={() => { send({ type: 'assignSeat', id: member.id, value: managedSeat.number }); setManagedSeatId(null); }}>安排「{member.name}」入座</button>)}
            </div>}
            {!live && managedSeat.playerId && !managedMember?.aiControlled && <button className="button button--secondary" onClick={() => {
              setManagedSeatId(null);
              confirm('移出座位', `确认将 ${managedSeat.name} 移出座位？玩家仍留在房间。`, () => send({ type: 'removePlayer', id: managedSeat.id }));
            }}>将玩家移出座位</button>}
            {!live && <button className="button button--danger" disabled={remoteWriteBlocked(snapshot) || snapshot.seats.length <= 5} onClick={() => {
              setManagedSeatId(null);
              confirm('移除座位', `确认${managedSeat.playerId ? '移出玩家并' : ''}移除 ${managedSeat.number} 号座位？该座位的角色预设将被清除，其余座位的配置会按新编号保留。`, () => send({ type: 'removeSeat', id: managedSeat.id }));
            }}>移除{managedSeat.playerId ? '玩家及' : ''}座位</button>}
          </> : managedSeat.id === snapshot.selfSeatId
            ? <button className="button button--secondary" onClick={() => { send({ type: 'stand' }); setManagedSeatId(null); }}>离开座位</button>
            : !(canRemoveAiSeats && managedMember?.aiControlled) && <p className="muted">{managedSeat.playerId ? '这个座位已有玩家。' : '点击圆形座位即可落座。'}</p>}
        </> : <><div className="revealed-role"><RoleIcon role={roleById(managedSeat.revealedRole)} size={90} /><h3>{roleById(managedSeat.revealedRole)?.name}</h3><p>{managedSeat.revealedFaction === 'good' ? '善良' : '邪恶'}阵营 · {managedSeat.alive ? '存活' : '死亡'}</p>{managedSeat.perceivedReveal && <p>自以为：{roleById(managedSeat.perceivedReveal)?.name}</p>}</div><p>{roleById(managedSeat.revealedRole)?.text}</p></>}
      </div>
    </Modal>}
    {!live && resultKey && <SettlementNotice key={resultKey} storageKey={resultKey} snapshot={snapshot}
      active={active && !publicDeclarationOpen} onViewSettlement={viewSettlement} />}
    {active && publicDeclarationOpen && !publicDeclaration && <DeclarationFlowDialog
      key={declarationReview.review?.id ?? declarationReview.outcome?.id ?? snapshot.declarationReviewDetails?.id} snapshot={snapshot} review={declarationReview.review} outcome={declarationReview.outcome}
      presentation={declarationPublication.presentation} now={now}
      begin={begin} processingAction={privateDeclarationProcessing && host ? snapshot.queue.find(action => action.decision && ['active', 'delegated'].includes(action.status)) : undefined}
      picker={privateDeclarationProcessing ? declarationPicker : undefined}
      send={send} onContinue={declarationPublication.presentation ? declarationPublication.acknowledge : declarationReview.acknowledge} />}
    {active && publicDeclarationOpen && publicDeclaration && <PublicDeclarationDialog key={(snapshot.gameId ?? snapshot.startedAt) + ':' + publicDeclaration.declaration.actor + ':' + publicDeclaration.declaration.intentId}
      snapshot={snapshot} declaration={publicDeclaration.declaration} result={publicDeclaration.result} interrupted={publicDeclaration.interrupted}
      storytellerAction={declarationAction} send={send} begin={begin} now={now}
      onContinue={() => { cancelSelection(); continueDeclaration(); }}
      picker={!publicDeclaration.result && !publicDeclaration.interrupted ? declarationPicker : undefined} />}
    {!publicDeclarationOpen && snapshot.network.error && <div className="remote-game-notice" role="alert">{snapshot.network.error}</div>}
  </div></GrimoireEditor.Provider></VoiceRoom>;
}
