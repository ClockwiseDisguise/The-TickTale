import { createContext, useCallback, useContext, useEffect, useState, type ReactNode } from 'react';
import { Bell, ChevronRight, Megaphone, RefreshCw, Wrench, X } from 'lucide-react';
import { formatNoticeTime, noticeScopeLabels, noticeStatus, noticeStatusLabels, type MaintenanceNotice, type Notice } from '@ticktale/protocol';
import { APP_VERSION } from '../../shared/appVersion';
import { replaceView } from '../../shared/viewHistory';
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

export function NoticeProvider({ accountId, children }: { accountId?: string; children: ReactNode }) {
  const [view, setView] = useState(publicLink);
  const feed = useNotices(!!view);
  const marks = useNoticeMarks(accountId, feed.ready ? feed.now : undefined);
  const closeRoom = useCallback(() => setView(v => v?.room ? null : v), []);
  useEffect(() => {
    const change = () => setView(publicLink());
    window.addEventListener('hashchange', change);
    window.addEventListener('popstate', change);
    return () => { window.removeEventListener('hashchange', change); window.removeEventListener('popstate', change); };
  }, []);
  function close() {
    setView(null);
    if (publicLink()) replaceView({ accountPage: 'lobby' }, '#lobby');
  }
  function change(next: NoticeView) {
    if (publicLink()) replaceView({ accountPage: 'lobby' }, next.id ? '#notices/' + encodeURIComponent(next.id) : '#notices');
    setView(next);
  }
  return <NoticeContext.Provider value={{ ...feed, ...marks, open: setView, closeRoom }}>
    {children}
    {view && <NoticeDrawer view={view} change={change} close={close} feed={feed} marks={marks} />}
  </NoticeContext.Provider>;
}

export function NoticeBell() {
  const state = useContext(NoticeContext);
  if (!state) return null;
  const unread = state.notices.some(item => state.unread(item) && noticeStatus(item, state.now) !== 'expired');
  const soon = state.notices.some(item => item.kind === 'maintenance' && item.outcome === 'planned'
    && item.startsAt <= state.now + 60 * minute);
  return <button type="button" className="notice-bell" aria-haspopup="dialog" data-maintenance={soon || undefined}
    aria-label={unread ? '公告与更新，有未读消息' : '公告与更新'} title="公告与更新"
    onClick={() => state.open({ filter: 'all' })}>
    <Bell size={20} strokeWidth={1.65} aria-hidden="true" />
    {unread && <span className="notice-dot" />}
  </button>;
}

export function VersionLink({ about = false }: { about?: boolean }) {
  const state = useContext(NoticeContext);
  const unread = state?.notices.some(n => n.kind === 'release' && state.unread(n));
  return <button type="button" className={about ? 'notice-version about-hero__version' : 'notice-version'}
    aria-label={'v' + APP_VERSION + '，查看更新' + (unread ? '，有新版本' : '')} aria-haspopup="dialog"
    onClick={() => state?.open({ filter: 'release' })}>
    <span>v{APP_VERSION}</span>{!about && <span> · 查看更新</span>}{unread && <i className="notice-dot" />}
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

function Reminder({ state, item, stage, setup }: {
  state: State; item: Notice; stage: string; setup?: boolean;
}) {
  const Icon = item.kind === 'maintenance' ? Wrench : Megaphone;
  const label = item.kind === 'maintenance' ? shortLabel(item, state.now) : '重要公告';
  const planned = item.kind === 'maintenance' && item.outcome === 'planned';
  const text = !planned ? item.title : setup || stage === 'lobby' ? item.summary
    : item.scopes.map(s => noticeScopeLabels[s]).join('、');
  const open = () => state.open({ filter: 'all', id: item.id, room: stage !== 'lobby' });
  return <div className={'notice-strip' + (stage !== 'lobby' ? ' notice-strip--room' : '')} data-stage={stage} data-setup={setup || undefined}>
    <button type="button" className="notice-strip__main" onClick={open} aria-haspopup="dialog"
      aria-label={[label, ...new Set([item.title, text])].join('，')} title={item.title}>
      <Icon size={16} aria-hidden="true" /><strong>{label}</strong>
      <span>{text}</span><ChevronRight size={15} aria-hidden="true" />
    </button>
    {state.fallback && <button type="button" onClick={state.refresh} aria-label="重试连接"><RefreshCw size={15} /></button>}
    <button type="button" aria-label="收起提醒" onClick={() => state.dismiss(item, stage)}><X size={16} /></button>
  </div>;
}

export function LobbyNotice() {
  const state = useContext(NoticeContext);
  if (!state) return null;
  const item = state.notices.filter(n => state.visible(n, 'lobby') && (
    n.kind === 'maintenance' ? n.outcome === 'planned' || state.now - n.updatedAt < 24 * 60 * minute
      : n.kind === 'announcement' && n.priority === 'important' && noticeStatus(n, state.now) !== 'expired'
  )).sort(compare(state.now))[0];
  return item ? <Reminder state={state} item={item} stage="lobby" /> : null;
}

type RoomNoticeProps = {
  mode: 'online' | 'storyteller' | 'simulation'; setup: boolean; voice: boolean; ai: boolean;
};
function roomStage(item: MaintenanceNotice, now: number) {
  const remaining = (item.startsAt - now) / minute;
  return remaining <= 0 ? 'window' : remaining <= 5 ? '5' : remaining <= 15 ? '15' : '60';
}

export function RoomNotice({ mode, setup, voice, ai }: RoomNoticeProps) {
  const state = useContext(NoticeContext);
  // 切到行动、投票或递屏时工作台会移除提醒，已打开的详情也要让出操作区。
  useEffect(() => state?.closeRoom, [state?.closeRoom]);
  if (!state) return null;
  const item = state.notices.filter((n): n is MaintenanceNotice =>
    n.kind === 'maintenance' && n.outcome === 'planned' && n.startsAt <= state.now + 60 * minute
    && n.scopes.some(scope => scope === 'all' || scope === mode || (scope === 'voice' && voice) || (scope === 'ai' && ai))
    && state.visible(n, roomStage(n, state.now))
  ).sort(compare(state.now))[0];
  if (!item) return null;
  const stage = roomStage(item, state.now);
  return <Reminder state={state} item={item} stage={stage} setup={setup} />;
}
