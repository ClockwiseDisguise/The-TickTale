import { createContext, useCallback, useContext, useEffect, useLayoutEffect, useState, type ReactNode } from 'react';
import { Bell, ChevronRight, Megaphone, RefreshCw, Wrench, X } from 'lucide-react';
import {
  compareNoticeDates, formatNoticeTime, maintenanceLobbyVisible, maintenanceRoomStage, noticeStatus,
  noticeStatusLabels, reminderPolicyOf, type MaintenanceNotice, type Notice,
} from '@ticktale/protocol';
import { useCopy } from '../../shared/i18n';
import { APP_VERSION } from '../../shared/appVersion';
import { FriendCountsContext, pendingSummary, useFriendNotifications, type FriendNotifications } from '../friends/useFriendNotifications';
import { replaceView, subscribeView } from '../../shared/viewHistory';
import { NoticeDrawer, type NoticeView } from './NoticeDrawer';
import { useNoticeMarks, useNotices } from './useNotices';
import './notices.css';

type State = ReturnType<typeof useNotices> & ReturnType<typeof useNoticeMarks> & {
  open(view: NoticeView): void;
  closeRoom(): void;
};
const NoticeContext = createContext<State | null>(null);
const minute = 60_000;

function publicLink(): NoticeView | null {
  const match = /^#notices(?:\/([^/?#]+))?$/u.exec(location.hash);
  if (!match) return null;
  if (!match[1]) return { filter: 'all' };
  try { return { filter: 'all', id: decodeURIComponent(match[1]) }; }
  catch { return { filter: 'all' }; }
}

export function NoticeProvider({ accountId, children, publicLinks = false, onPending }: {
  accountId?: string; children: ReactNode; publicLinks?: boolean;
  onPending?(tab: keyof FriendNotifications): void;
}) {
  const counts = useFriendNotifications(onPending ? accountId : undefined);
  const [view, setView] = useState(() => publicLinks ? publicLink() : null);
  const feed = useNotices(!!view);
  const marks = useNoticeMarks(accountId, feed.ready ? feed.now : undefined);
  const closeRoom = useCallback(() => setView(v => v?.room ? null : v), []);
  useEffect(() => {
    if (!publicLinks) return;
    const change = () => setView(publicLink());
    return subscribeView(change);
  }, [publicLinks]);
  function close() {
    setView(null);
    if (publicLinks && publicLink()) replaceView({ accountPage: 'lobby' }, '#lobby');
  }
  function change(next: NoticeView) {
    if (publicLinks && publicLink()) replaceView({ accountPage: 'lobby' }, next.id ? '#notices/' + encodeURIComponent(next.id) : '#notices');
    setView(next);
  }
  return <NoticeContext.Provider value={{ ...feed, ...marks, open: setView, closeRoom }}>
    <FriendCountsContext.Provider value={onPending ? counts : null}>{children}</FriendCountsContext.Provider>
    {view && <NoticeDrawer view={view} change={change} close={close} feed={feed} marks={marks}
      counts={counts} onPending={tab => { close(); onPending?.(tab); }} />}
  </NoticeContext.Provider>;
}

export function NoticeBell() {
  const state = useContext(NoticeContext);
  const counts = useContext(FriendCountsContext);
  const { nav } = useCopy();
  const pending = counts && pendingSummary(counts, nav);
  const title = [nav.notice, pending].filter(Boolean).join(nav.separator);
  if (!state) return null;
  const unread = state.notices.some(item => item.kind !== 'release' && state.unread(item) && noticeStatus(item, state.now) !== 'expired');
  const soon = state.notices.some(item => item.kind === 'maintenance' && maintenanceRoomStage(item, state.now) !== null);
  return <button type="button" className="notice-bell" aria-haspopup="dialog" data-maintenance={soon || undefined}
    aria-label={unread ? title + nav.separator + nav.unread : title} title={title}
    onClick={() => state.open({ filter: 'all' })}>
    <Bell size={20} strokeWidth={1.65} aria-hidden="true" />
    {(unread || pending) && <span className="notice-dot" />}
  </button>;
}

export function useReleaseVersion() {
  const state = useContext(NoticeContext);
  if (!state?.ready || state.failed) return APP_VERSION;
  // 打开通知后会取回完整列表，置顶或编辑旧日志不应改变当前版本。
  const latest = state.notices.filter(item => item.kind === 'release').sort(compareNoticeDates)[0];
  return latest?.version || APP_VERSION;
}

export function VersionLink({ about = false }: { about?: boolean }) {
  const state = useContext(NoticeContext);
  const { nav } = useCopy();
  const version = useReleaseVersion();
  const unread = state?.notices.some(n => n.kind === 'release' && state.unread(n));
  return <button type="button" className={about ? 'notice-version about-hero__version' : 'notice-version'}
    aria-label={['v' + version, nav.updates, unread && nav.newVersion].filter(Boolean).join(nav.separator)} aria-haspopup="dialog"
    onClick={() => state?.open({ filter: 'release' })}>
    <span>v{version}</span>{!about && <span> · {nav.updates}</span>}{unread && <i className="notice-dot" />}
  </button>;
}

function maintenanceRank(notice: Notice, now: number) {
  if (notice.kind !== 'maintenance') return 3;
  if (notice.outcome !== 'planned') return 2;
  return notice.startsAt <= now ? 0 : 1;
}

function compare(now: number) {
  return (a: Notice, b: Notice) => maintenanceRank(a, now) - maintenanceRank(b, now)
    || (a.kind === 'maintenance' && b.kind === 'maintenance' && a.outcome === 'planned'
      ? a.startsAt - b.startsAt : b.updatedAt - a.updatedAt);
}

function shortLabel(item: MaintenanceNotice, now: number) {
  const status = noticeStatus(item, now);
  if (status !== 'upcoming') return noticeStatusLabels[status];
  const remaining = Math.ceil((item.startsAt - now) / minute);
  return remaining <= 60 ? remaining + ' 分钟后维护' : formatNoticeTime(item.startsAt) + ' 维护';
}

function Reminder({ state, item, stage }: {
  state: State; item: Notice; stage: string;
}) {
  const { t } = useCopy();
  const Icon = item.kind === 'maintenance' ? Wrench : Megaphone;
  const label = item.kind === 'maintenance' ? shortLabel(item, state.now) : t('重要公告');
  const planned = item.kind === 'maintenance' && item.outcome === 'planned';
  const finalRepeat = planned && item.startsAt > state.now && Number(stage) === reminderPolicyOf(item).repeatMinutes.at(-1);
  const text = planned ? item.summary : item.title;
  const open = () => state.open({ filter: 'all', id: item.id, room: stage !== 'lobby' });
  return <div className={'notice-strip' + (stage !== 'lobby' ? ' notice-strip--room' : '')}
    data-stage={stage} data-final-repeat={finalRepeat || undefined} data-setup={stage !== 'lobby' || undefined}>
    <button type="button" className="notice-strip__main" onClick={open} aria-haspopup="dialog"
      aria-label={[label, ...new Set([item.title, text])].join('，')} title={item.title}>
      <Icon size={16} aria-hidden="true" /><strong>{label}</strong>
      <span>{text}</span><ChevronRight size={15} aria-hidden="true" />
    </button>
    {state.fallback && <button type="button" onClick={state.refresh} aria-label={t('重试连接')}><RefreshCw size={15} /></button>}
    <button type="button" aria-label={t('收起提醒')} onClick={() => state.dismiss(item, stage)}><X size={16} /></button>
  </div>;
}

export function LobbyNotice() {
  const state = useContext(NoticeContext);
  if (!state) return null;
  const item = state.notices.filter(n => state.visible(n, 'lobby') && (
    n.kind === 'maintenance' ? maintenanceLobbyVisible(n, state.now)
      : n.kind === 'announcement' && n.priority === 'important' && noticeStatus(n, state.now) !== 'expired'
  )).sort(compare(state.now))[0];
  return item ? <Reminder state={state} item={item} stage="lobby" /> : null;
}

type RoomNoticeProps = {
  mode: 'online' | 'storyteller' | 'simulation'; setup: boolean; voice: boolean; ai: boolean;
};

export function RoomNotice({ mode, setup, voice, ai }: RoomNoticeProps) {
  const state = useContext(NoticeContext);
  // 即使玩家正在阅读，发牌时也要在绘制对局前关闭公告详情。
  useLayoutEffect(() => setup ? state?.closeRoom : undefined, [setup, state?.closeRoom]);
  if (!setup || !state) return null;
  const relevant = state.notices.filter((n): n is MaintenanceNotice =>
    n.kind === 'maintenance' && n.scopes.some(scope =>
      scope === 'all' || scope === mode || (scope === 'voice' && voice) || (scope === 'ai' && ai))
  );
  for (const item of relevant.sort(compare(state.now))) {
    const stage = maintenanceRoomStage(item, state.now);
    if (stage !== null && state.visible(item, stage)) return <Reminder state={state} item={item} stage={stage} />;
  }
  return null;
}
