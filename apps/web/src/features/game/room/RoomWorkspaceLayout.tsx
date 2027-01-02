import { useCopy } from '../../../shared/i18n';
import { useEffect, useId, useState, useSyncExternalStore, type ComponentProps, type ReactNode } from 'react';
import { ArrowLeft, BookOpen, Copy, Eye, Moon, Shield, UserRoundCog, Users } from 'lucide-react';
import { AccountMenu, AppHeader, type AccountMenuProps } from '../../../app/shell/AppHeader';
import { MotionTabs, usePanelMotion } from '../../../shared/motion';
import { roleById } from '../../../shared/roles/catalog';
import { theme } from '../../../shared/theme';
import type { RoomEntry } from '../../../shared/types';
import { notify } from '../../../shared/ui/useToast';
import { useGuestExit } from '../../single-player/guest';
import type { tutorialStep } from '../../single-player/GuestGuide';
import { GuestTourPanel } from '../../single-player/GuestTourPreview';
import { useLive } from '../../single-player/live-storytelling/context';
import { OpenSelectionJournal, SelectionJournal } from '../journal/SelectionJournal';
import { MobileRoomHeader } from '../mobile/MobileRoomHeader';
import { liveRoomTabs, MobileRoomNav, type RoomTab } from '../mobile/MobileRoomNav';
import { MobileSelectionDock } from '../mobile/MobileSelectionDock';
import { isStoryteller, type RoomSnapshot } from '../model';
import type { RoomTime } from '../roomTime';
import { SeatDisplaySettings } from '../seats/SeatDisplaySettings';
import { SeatRing } from '../seats/SeatRing';
import { SelectionBanner } from '../selection/SelectionBanner';
import { selectionReady } from '../selection/types';
import type { useRoomSelection } from '../selection/useRoomSelection';
import { playerName } from '../text/playerName';
import { PrivateVoicePanel, VoiceBar } from '../voice/VoiceRoom';
import { StaticSummary } from './StaticSummary';
import type { StaticTab, useRoomPanels } from './useRoomPanels';

const tableTabs = {
  status: { name: '对局状态', compactName: '座位', icon: Users },
  script: { name: '剧本信息', compactName: '剧本', icon: BookOpen },
  members: { name: '房间管理', compactName: '房间管理', icon: UserRoundCog },
};

interface Props {
  children?: ReactNode;
  room: RoomEntry;
  snapshot: RoomSnapshot;
  now: RoomTime;
  active: boolean;
  publicDeclarationOpen: boolean;
  tour?: ReturnType<typeof tutorialStep>;
  panels: ReturnType<typeof useRoomPanels>;
  picker: ReturnType<typeof useRoomSelection>;
  header: {
    roomTitle: string;
    roomHeadingControl?: ReactNode;
    account?: AccountMenuProps;
    mobileAccount?: AccountMenuProps;
    renderTitle?(mobileDetails?: ReactNode): ReactNode;
    leave(): void;
    headerAction?: ReactNode;
    notice?: ReactNode;
    grouped: boolean;
    seatDisplay: ComponentProps<typeof SeatDisplaySettings>;
  };
  table: Record<StaticTab, ReactNode> & { snapshot: RoomSnapshot };
  actions: {
    chatUnread: boolean;
    storytellerHasPendingDecision: boolean;
    render(tab: RoomTab, visible: boolean): ReactNode;
  };
}

function GuestThemeSwitch() {
  const { t } = useCopy();
  const current = useSyncExternalStore(theme.subscribe, theme.read);
  const name = useId();
  return <div className="room-theme" role="radiogroup" aria-label={t('界面主题')}>
    {([['system', t('系统')], ['dark', t('深色')], ['light', t('浅色')]] as const).map(([value, label]) =>
      <label key={value} title={value === 'system' ? '跟随浏览器外观' : undefined}>
        <input type="radio" className="sr-only" name={name} value={value}
          checked={current === value} onChange={() => theme.write(value)} />
        <span>{label}</span>
      </label>)}
  </div>;
}

export function RoomWorkspaceLayout({ room, snapshot, now, active, publicDeclarationOpen, tour, panels, picker, header, table, actions, children }: Props) {
  const { t } = useCopy();
  const { roomTitle, roomHeadingControl, account, mobileAccount, leave, headerAction, grouped } = header;
  const { chatUnread, storytellerHasPendingDecision } = actions;
  const {
    live, isCompactViewport, liveSettingsOpen, setLiveSettingsOpen, speechHost, setStaticTab, dynamicTab,
    mobileView, tabs, storytellerTabs, retainedTabs, showDynamic, showTable,
    staticPanel, dynamicPanel, staticContent, dynamicContent,
  } = panels;
  const {
    selection, staticTab, bannerSelection, showSelectionDock, finishSelection, cancelSelection, onSelectionExited,
  } = picker;
  const exitGuest = useGuestExit();
  const host = isStoryteller(snapshot);
  const controls = useLive();
  const journalEnabled = active && !tour && !publicDeclarationOpen
    && (controls ? host && !controls.isShielded() : isCompactViewport && selection?.kind === 'players');
  const [journalSource, setJournalSource] = useState<string>();
  useEffect(() => { if (!journalEnabled) setJournalSource(undefined); }, [journalEnabled]);
  const openSelectionJournal = journalEnabled && selection ? () => setJournalSource(selection.title) : undefined;
  const copy = useCopy();
  const backLabel = exitGuest ? '结束游客体验' : t('返回大厅');
  const panelId = useId();
  const displayed = tour?.snapshot ?? snapshot;
  const activeMobileView = tour ? tour.table ? 'table' : 'dynamic'
    : liveSettingsOpen ? 'dynamic' : selection && !publicDeclarationOpen ? 'table' : mobileView;
  const staticHidden = isCompactViewport && activeMobileView !== 'table';
  const dynamicHidden = isCompactViewport && activeMobileView !== 'dynamic';
  // 分发后两页共用同一段首夜提示，互切时不重复淡入。
  const sharedFirstNight = isCompactViewport && snapshot.phase === 'setup' && snapshot.rolesDealt
    && (dynamicTab === 'settings' || dynamicTab === 'decisions');
  usePanelMotion(staticContent, staticHidden ? null : staticTab);
  usePanelMotion(dynamicContent, dynamicHidden ? null : sharedFirstNight ? 'first-night' : dynamicTab);
  const mobilePanelClass = (inactive: boolean) => isCompactViewport ? inactive ? ' game-box--mobile-hidden' : ' game-box--mobile-active' : '';
  const staticOrder: StaticTab[] = isCompactViewport ? ['status', 'script', 'members'] : ['status', 'members', 'script'];
  const shownTabs = tabs.filter(tab => !isCompactViewport || snapshot.viewer !== 'spectator' || ['vote', 'chat', 'logs', 'settlement'].includes(tab.id));
  if (liveSettingsOpen) shownTabs.push({ id: 'settings', name: t('对局设置') });
  const selectionNames = showSelectionDock && selection ? selection.selected.map(id => {
    if (selection.kind === 'roles') return roleById(id)?.name ?? snapshot.roles.find(role => role.id === id)?.name ?? id;
    const seat = snapshot.seats.find(item => item.id === id);
    return seat ? playerName(seat.number, seat.name) : id;
  }) : [];

  async function copyRoomCode() {
    try {
      await navigator.clipboard.writeText(room.id);
    } catch {
      notify((copy.english ? 'Copy failed. Copy the room code manually: ' : copy.label('复制失败，请手动复制房间号：')) + room.id, 'error');
    }
  }
  const openSettings = () => {
    if (live && snapshot.phase !== 'setup') setLiveSettingsOpen(true);
    else showDynamic('settings');
  };
  const canOpenHeaderSettings = (host || snapshot.storytellerKind === 'ai' || speechHost) && !(live && selection);
  const roomStatus = <span className={`room-status${snapshot.network.connection !== 'connected' ? ' room-status--offline' : ''}`}
    role="status" title={t('重连后将自动同步最新对局状态。')}><i aria-hidden="true" />
    {snapshot.network.connection === 'connected' ? t('已连接') : snapshot.network.connection === 'connecting' ? t('正在连接') : t('连接中断，正在重连')}
  </span>;
  const roomMeta = <>
    {!live && <button type="button" className="room-code" title={t('复制房间号')} aria-label={t('复制房间号') + ' ' + room.id} onClick={() => void copyRoomCode()}>
      #{room.id}<Copy size={13} aria-hidden="true" />
    </button>}
    <span className={`identity-badge identity-badge--${room.viewer}`}>
      {host ? <Shield size={14} /> : room.viewer === 'spectator' ? <Eye size={14} /> : <Moon size={14} />}
      {host ? t('说书人') : room.viewer === 'spectator' ? t('观众') : t('玩家')}
    </span>
  </>;
  const mobileDetails = <>{roomMeta}{roomStatus}</>;
  const customTitle = header.renderTitle?.(isCompactViewport ? mobileDetails : undefined);
  const mobileLive = live && isCompactViewport;
  const settings = <SeatDisplaySettings {...header.seatDisplay}
    gameSettings={grouped && canOpenHeaderSettings ? {
      label: snapshot.storytellerKind === 'ai' ? 'AI 主持设置' : t('对局设置'), open: openSettings,
    } : undefined}
    accountMenu={mobileLive && mobileAccount && <AccountMenu {...mobileAccount} />}
    themeSwitch={exitGuest || room.profile.guest ? <GuestThemeSwitch /> : undefined} />;
  const displayedStaticTab = tour ? 'status' : staticTab;
  const displayedTab = tour?.tab ?? dynamicTab;
  const displayedTabs = !tour ? tabs : live ? liveRoomTabs(displayed).flatMap(id => storytellerTabs.filter(tab => tab.id === id)) : storytellerTabs;

  return <OpenSelectionJournal.Provider value={controls && journalEnabled ? setJournalSource : undefined}>
    {active && (isCompactViewport ? <MobileRoomHeader title={exitGuest && live ? t('线下说书') : roomTitle} snapshot={displayed} now={now} hideClock={!!live}
      control={live ? <button type="button" className="icon-button mobile-room-header__back back-button" aria-label={backLabel} onClick={leave}><ArrowLeft size={19} /></button> : roomHeadingControl}
      customTitle={customTitle} details={mobileDetails} settings={<>{headerAction}<VoiceBar mobile />{settings}</>}
      onOpenRoomSettings={!grouped && canOpenHeaderSettings ? openSettings : undefined}
      roomSettingsActive={displayedTab === 'settings' && activeMobileView === 'dynamic'}
      account={live ? undefined : mobileAccount ?? account} onLeave={leave} blocked={publicDeclarationOpen} />
      : account && <div inert={publicDeclarationOpen}><AppHeader {...account} onHome={leave} /></div>)}

    <main className="game-workspace" inert={publicDeclarationOpen}>
      {!isCompactViewport && <div className="room-heading">
        <div className="room-heading__identity">{roomHeadingControl}<button type="button" className="icon-button back-button" aria-label={backLabel} onClick={leave}><ArrowLeft size={18} /></button>
          <div className="room-heading__title">{customTitle ?? <h1 title={roomTitle}>{roomTitle}</h1>}<span className="room-heading__status">{roomStatus}{!live && settings}</span></div>
        </div>
        <div className="voice-desktop"><VoiceBar /><PrivateVoicePanel invitationsOnly /></div>
        <div className="room-heading__meta">
          {live ? <>{roomMeta}{headerAction}{settings}</> : <>{headerAction}{roomMeta}</>}
        </div>
      </div>}
      {header.notice}
      <div className={`game-columns ${selection ? 'game-columns--selecting' : ''}`}>
        <section ref={staticPanel} hidden={staticHidden} className={`game-box game-box--static${selection ? ' game-box--selecting' : ''}${mobilePanelClass(staticHidden)}`} tabIndex={-1} aria-label={t('对局静态展示')}>
          <div className="game-box__heading">
            <MotionTabs activeKey={displayedStaticTab} className="game-tabs game-tabs--table" label={t('对局展示')}>
              {staticOrder.map(tab => {
                const entry = tableTabs[tab];
                return <button key={tab} type="button" role="tab" disabled={publicDeclarationOpen || (!!selection && staticTab !== tab)}
                  aria-selected={displayedStaticTab === tab} aria-controls={`${panelId}-static`} id={`${panelId}-tab-${tab}`}
                  onClick={() => {
                    if (tab === 'members' && staticContent.current) staticContent.current.scrollTop = 0;
                    setStaticTab(tab);
                  }} className={displayedStaticTab === tab ? 'is-active' : ''}>
                  {!isCompactViewport && <entry.icon size={16} />}{copy.label(isCompactViewport ? entry.compactName : entry.name)}
                </button>;
              })}
            </MotionTabs>
            {!(live && displayedStaticTab === 'members') && (!isCompactViewport || (!selection && displayedStaticTab !== 'members')) && <StaticSummary snapshot={tour?.snapshot ?? table.snapshot} tab={displayedStaticTab} />}
            {bannerSelection && <SelectionBanner key={staticTab} contentRef={staticContent} selection={bannerSelection} cancel={cancelSelection} clearPreset={picker.clearPreset}
              exiting={!selection} onExited={onSelectionExited} mobile={isCompactViewport} showCancel={!showSelectionDock} />}
          </div>
          {tour && <div className="game-box__content" data-guest-preview="table" inert>
            <SeatRing snapshot={tour.snapshot} compact={isCompactViewport} now={0} selection={null}
              onSeat={() => {}} onChoose={() => {}} onManage={() => {}} />
          </div>}
          <div ref={staticContent} hidden={!!tour} id={`${panelId}-static`} role="tabpanel" aria-labelledby={`${panelId}-tab-${staticTab}`} className="game-box__content">
            {table[staticTab]}
          </div>
        </section>
        <section ref={dynamicPanel} hidden={dynamicHidden} className={`game-box game-box--dynamic${mobilePanelClass(dynamicHidden)}`} tabIndex={-1} aria-label={t('角色与对局操作')}>
          {!isCompactViewport && <MotionTabs activeKey={displayedTab} className="game-tabs game-tabs--dynamic"
            style={{ gridTemplateColumns: `repeat(${displayedTabs.length}, minmax(0, 1fr))` }} label={t('对局操作')}>
            {displayedTabs.map(tab => {
              const consult = tab.id === 'logs' ? openSelectionJournal : undefined;
              return <button type="button" key={tab.id} role="tab" disabled={publicDeclarationOpen || (live && !!selection && !consult)}
                id={`${panelId}-tab-${tab.id}`} aria-selected={displayedTab === tab.id} aria-controls={consult ? undefined : `${panelId}-dynamic`}
                aria-haspopup={consult ? 'dialog' : undefined} tabIndex={consult || displayedTab === tab.id ? 0 : -1}
                className={displayedTab === tab.id ? 'is-active' : ''} onClick={consult ?? (() => showDynamic(tab.id))}>
                {copy.label(tab.name)}{!tour && tab.id === 'decisions' && storytellerHasPendingDecision && <i className="game-tab-dot" aria-hidden="true" />}
              </button>;
            })}
          </MotionTabs>}
          {tour && <div className="game-box__content" data-guest-preview="dynamic" inert>
            <div className="game-dynamic-view"><GuestTourPanel scene={tour.scene} snapshot={tour.snapshot} room={room} /></div>
          </div>}
          <div ref={dynamicContent} hidden={!!tour} className="game-box__content" id={`${panelId}-dynamic`} role="tabpanel"
            aria-labelledby={isCompactViewport || liveSettingsOpen ? undefined : `${panelId}-tab-${dynamicTab}`}
            aria-label={isCompactViewport || liveSettingsOpen ? shownTabs.find(tab => tab.id === dynamicTab)?.name : undefined}>
            {/* 保留已访问的移动面板和聊天室，切换视图不丢失输入、草稿和滚动位置。 */}
            {shownTabs.filter(tab => tab.id === dynamicTab || (tab.id === 'settings' && speechHost)
              || retainedTabs.includes(tab.id) || (isCompactViewport && tab.id === 'chat'))
              .map(tab => <div key={tab.id} className={`game-dynamic-view${tab.id === 'chat' ? ' game-dynamic-view--chat' : ''}`}
                hidden={tab.id !== dynamicTab}>{actions.render(tab.id, active && !publicDeclarationOpen && !dynamicHidden && tab.id === dynamicTab)}</div>)}
          </div>
        </section>
      </div>
      {showSelectionDock && selection && !selection.placement && <MobileSelectionDock selection={selection} names={selectionNames} onCancel={cancelSelection}
        onReturn={() => { if (selectionReady(selection)) finishSelection(true); }} />}
      {active && isCompactViewport && <PrivateVoicePanel invitationsOnly />}
      {active && isCompactViewport && <MobileRoomNav snapshot={displayed} panelId={panelId} live={!!live}
        seatView={tour ? null : header.seatDisplay.seatView}
        current={activeMobileView === 'table' ? 'table' : displayedTab} unread={chatUnread} locked={!!selection || publicDeclarationOpen}
        onOpenJournal={openSelectionJournal}
        onSelect={destination => { if (destination === 'table') showTable(); else showDynamic(destination); }} />}
    </main>
    {children}
    {journalEnabled && journalSource && <SelectionJournal title={journalSource} onClose={() => setJournalSource(undefined)}>
      {actions.render('logs', true)}
    </SelectionJournal>}
  </OpenSelectionJournal.Provider>;
}
