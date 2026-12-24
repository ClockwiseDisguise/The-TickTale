import { useCallback, useEffect, useRef, useState } from 'react';
import { ChevronRight, RefreshCw, Search } from 'lucide-react';
import { adminGuestUsageResponseSchema, type AdminGuestUsageQuery, type AdminGuestUsageResponse } from '@ticktale/protocol';
import { http } from '../../shared/network';
import { isOffset, isRecord, isString, useViewState } from '../../shared/pageState';
import { EmptyState } from '../../shared/ui/EmptyState';
import { Pager, ReadState } from '../records/controls';
import { queryString } from '../records/transport';
import { useArchiveRead } from '../records/useArchiveRead';
import { UsageSummary } from './UsageSummary';
import { beijingTime, gameStates, modes, periods, type Explore, type Mode, type Period } from './activity';
import { RoomLink } from './ActivityLinks';
import './mode-usage.css';

const pageSize = 20;
const closed = { exit: '已退出', expired: '已过期', restart: '服务重启' };
const initial = { query: '', offset: 0 };
const valid = (value: unknown): value is typeof initial => isRecord(value) && isOffset(value.offset)
  && isString(value.query) && value.query.length <= 64;

function Visitors({ visitors, explore }: { visitors: AdminGuestUsageResponse['visitors']; explore: Explore }) {
  return <ul className="usage-entries usage-visitors" aria-label="游客明细">
    {visitors.items.map(visit => <li key={visit.code}>
      <span><strong className="archive-starter">#{visit.code}</strong>
        <small>{visit.closed ? closed[visit.closed] : '编号有效'}</small>
        <small>进入或恢复 {visit.requests} 次</small>
      </span>
      <span><strong>{visit.scriptName ?? (visit.mode === 'room' && !visit.roomId ? '无关联房间' : '未记录剧本')}</strong>
        <small>{visit.roomId && <RoomLink roomId={visit.roomId} explore={explore} />}
          {visit.seatCount && (visit.roomId ? ' · ' : '') + visit.seatCount + ' 席'}</small>
        <small>{[visit.status ? gameStates[visit.status] : '当前无关联对局', visit.status && visit.phase === '已结束' ? null : visit.phase].filter(Boolean).join(' · ')}</small>
      </span>
      <span><strong>{visit.lastAction ?? '未记录成功操作'}</strong>
        <small>最近成功操作 {visit.lastActionAt != null ? beijingTime(visit.lastActionAt) : '—'}</small>
        <small>最近连接 {beijingTime(visit.lastSeen)}</small>
      </span>
      <div className="activity-links">
        <button type="button" className="text-button" onClick={() => explore({ view: 'games', code: visit.code })}>关联对局</button>
        <button type="button" className="text-button" onClick={() => explore({ view: 'events', code: visit.code })}>相关操作</button>
        {visit.gameId && <button type="button" className="admin-table__link"
          onClick={() => explore({ view: 'detail', gameId: visit.gameId! })}>查看对局<ChevronRight size={14} /></button>}
      </div>
    </li>)}
  </ul>;
}

export function ModeUsage({ onRooms, explore, onDenied }: {
  onRooms(): void; explore: Explore; onDenied(): void;
}) {
  const [section, setSection] = useViewState<Mode>('usage.section', 'live-storytelling',
    (v): v is Mode => isString(v) && Object.hasOwn(modes, v));
  const [period, setPeriod] = useViewState<Period>('usage.period', 'week',
    (v): v is Period => isString(v) && Object.hasOwn(periods, v));
  const [visitor, setVisitor] = useViewState('usage.visitors', initial, valid);
  const [term, setTerm] = useState(visitor.query);
  const visitorTabs = useRef<HTMLDivElement>(null);
  const focusVisitors = useRef(false);
  function showVisitors(mode: Mode) {
    focusVisitors.current = true;
    setSection(mode); setVisitor({ ...initial }); setTerm('');
  }
  const load = useCallback(async () => {
    const input: AdminGuestUsageQuery = { period, mode: section, query: visitor.query, offset: visitor.offset, limit: pageSize };
    return adminGuestUsageResponseSchema.parse(await http('/admin/usage/guests' + queryString(input)));
  }, [section, visitor, period]);
  const { data, loading, error, refresh } = useArchiveRead(load, false, onDenied);
  const visitors = data?.visitors;
  useEffect(() => {
    if (!focusVisitors.current || !visitors) return;
    focusVisitors.current = false;
    visitorTabs.current?.focus();
    visitorTabs.current?.scrollIntoView?.({ block: 'start' });
  }, [visitors]);
  useEffect(() => {
    if (visitors && visitor.offset && visitor.offset >= visitors.total) setVisitor(current => ({ ...current, offset: 0 }));
  }, [visitors, visitor.offset, setVisitor]);
  return <section className="mode-usage" aria-busy={loading}>
    <div className="records-toolbar">
      <div><h2>游客统计</h2><p>联机与线下说书分开统计 · 北京时间</p></div>
      <div className="usage-tools">
        <select aria-label="统计时段" value={period} onChange={event => {
          setPeriod(event.target.value as Period); setVisitor({ ...visitor, offset: 0 });
        }}>
          {Object.entries(periods).map(([key, name]) => <option key={key} value={key}>{name}</option>)}
        </select>
        <button className="text-button refresh-button" type="button" disabled={loading} onClick={refresh}>
          <RefreshCw size={16} className={loading ? 'spin' : undefined} />刷新统计
        </button>
      </div>
    </div>
    {data && <UsageSummary data={data} period={period} onRooms={onRooms} onVisitors={showVisitors} explore={explore} />}
    <ReadState loading={!data && loading} error={error} retry={refresh} />
    <div ref={visitorTabs} tabIndex={-1} className="usage-sections" role="group" aria-label="游客模式">
      {(Object.keys(modes) as Mode[]).map(key => <button type="button" key={key} aria-pressed={section === key} onClick={() => {
        if (section === key) return;
        setSection(key); setVisitor(initial); setTerm('');
      }}>游客{modes[key]}</button>)}
    </div>
    <form className="usage-search" onSubmit={event => {
      event.preventDefault();
      setVisitor({ ...initial, query: term.trim().replace(/^#/, '') });
    }}>
      <div className="admin-search archive-search">
        <input type="search" value={term} maxLength={64} aria-label="搜索游客"
          placeholder={section === 'room' ? '游客编号、房号或剧本' : '游客编号或剧本'} onChange={event => setTerm(event.target.value)} />
        <button className="button button--secondary" type="submit" aria-label="搜索游客"><Search size={16} /></button>
      </div>
      {visitor.query && <button type="button" className="text-button" onClick={() => { setTerm(''); setVisitor(initial); }}>清除筛选</button>}
      {visitors && <small>{visitors.total} 个游客编号 · 搜索仅筛选明细</small>}
    </form>
    <p className="records-note">按编号列出所选时段的进入和恢复次数。仅有手动操作的编号显示 0 次。进度、操作和连接显示最新记录，可能超出所选时段。</p>
    {visitors && (visitors.items.length
      ? <Visitors visitors={visitors} explore={explore} />
      : <EmptyState title={visitor.query ? '没有符合条件的游客编号' : '这段时间没有游客记录'}
          description={visitor.query ? '检查游客编号或清除筛选。' : '可以切换统计时段查看其他日期。'} />)}
    <Pager index={visitor.offset / pageSize} more={!!visitors && visitor.offset + pageSize < visitors.total} busy={loading}
      previous={() => setVisitor({ ...visitor, offset: visitor.offset - pageSize })}
      next={() => setVisitor({ ...visitor, offset: visitor.offset + pageSize })} />
  </section>;
}
