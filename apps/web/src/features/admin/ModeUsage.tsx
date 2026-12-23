import { useCallback, useEffect, useState } from 'react';
import { ChevronRight, RefreshCw, Search } from 'lucide-react';
import { adminGuestUsageResponseSchema, type AdminGuestUsageQuery, type AdminGuestUsageResponse } from '@ticktale/protocol';
import { http } from '../../shared/network';
import { isOffset, isRecord, isString, useViewState } from '../../shared/pageState';
import { EmptyState } from '../../shared/ui/EmptyState';
import { Pager, ReadState, duration, status as gameStatus } from '../records/controls';
import { queryString } from '../records/transport';
import { useArchiveRead } from '../records/useArchiveRead';
import { UsageSummary } from './UsageSummary';
import './mode-usage.css';

const pageSize = 20;
const beijing = new Intl.DateTimeFormat('zh-CN', { timeZone: 'Asia/Shanghai', dateStyle: 'short', timeStyle: 'short', hour12: false });
const periods = { today: '今天', yesterday: '昨天', week: '近 7 天', month: '近 30 天' };
const sections = { room: '游客联机', 'live-storytelling': '游客线下说书' };
const closed = { exit: '已退出', expired: '已过期', restart: '服务重启' };
type Section = keyof typeof sections;
type Period = keyof typeof periods;
const initial = { query: '', offset: 0 };
const valid = (value: unknown): value is typeof initial => isRecord(value) && isOffset(value.offset)
  && isString(value.query) && value.query.length <= 64;

function Visitors({ visitors, onGame }: { visitors: AdminGuestUsageResponse['visitors']; onGame(id: string): void }) {
  return <ul className="usage-entries usage-visitors" aria-label="游客会话明细">
    {visitors.items.map(visit => <li key={visit.code}>
      <span><strong className="archive-starter">#{visit.code}</strong><small>进入 {visit.requests} 次 · {duration(visit.createdAt, visit.lastSeen)}</small></span>
      <span><strong>{visit.scriptName ?? (visit.mode === 'room' && !visit.roomId ? '未入房' : '未选剧本')}</strong>
        <small>{[visit.roomId && '房号 ' + visit.roomId, visit.seatCount && visit.seatCount + ' 人'].filter(Boolean).join(' · ')}</small>
      </span>
      <span>{visit.status ? gameStatus[visit.status] : '未开局'}
        <small>{[visit.status === 'running' && visit.phase, visit.closed ? closed[visit.closed] : '会话有效'].filter(Boolean).join(' · ')}</small>
      </span>
      <span><time>{beijing.format(visit.lastSeen)}</time><small>最近活动</small></span>
      {visit.gameId && <button type="button" className="admin-table__link" onClick={() => onGame(visit.gameId!)}>查看对局<ChevronRight size={14} /></button>}
    </li>)}
  </ul>;
}

export function ModeUsage({ onRooms, onGame, onDenied }: {
  onRooms(): void; onGame(id: string): void; onDenied(): void;
}) {
  const [section, setSection] = useViewState<Section>('usage.section', 'live-storytelling',
    (v): v is Section => isString(v) && Object.hasOwn(sections, v));
  const [period, setPeriod] = useViewState<Period>('usage.period', 'week',
    (v): v is Period => isString(v) && Object.hasOwn(periods, v));
  const [visitor, setVisitor] = useViewState('usage.visitors', initial, valid);
  const [term, setTerm] = useState(visitor.query);
  const load = useCallback(async () => {
    const input: AdminGuestUsageQuery = { period, mode: section, query: visitor.query, offset: visitor.offset, limit: pageSize };
    return adminGuestUsageResponseSchema.parse(await http('/admin/usage/guests' + queryString(input)));
  }, [section, visitor, period]);
  const { data, loading, error, refresh } = useArchiveRead(load, false, onDenied);
  const visitors = data?.visitors;
  useEffect(() => {
    if (visitors && visitor.offset && visitor.offset >= visitors.total) setVisitor(current => ({ ...current, offset: 0 }));
  }, [visitors, visitor.offset, setVisitor]);
  return <section className="mode-usage" aria-busy={loading}>
    <div className="records-toolbar">
      <div><h2>使用情况</h2><p>游客联机与线下说书 · 北京时间</p></div>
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
    {data && <UsageSummary data={data} onRooms={onRooms} />}
    <ReadState loading={!data && loading} error={error} retry={refresh} />
    <div className="usage-sections" role="group" aria-label="使用明细">
      {(Object.keys(sections) as Section[]).map(key => <button type="button" key={key} aria-pressed={section === key} onClick={() => {
        if (section === key) return;
        setSection(key); setVisitor(initial); setTerm('');
      }}>{sections[key]}</button>)}
    </div>
    <form className="usage-search" onSubmit={event => {
      event.preventDefault();
      setVisitor({ ...initial, query: term.trim().replace(/^#/, '') });
    }}>
      <div className="admin-search archive-search">
        <input type="search" value={term} maxLength={64} aria-label="搜索游客会话"
          placeholder={section === 'room' ? '游客编号、房号或剧本' : '游客编号或剧本'} onChange={event => setTerm(event.target.value)} />
        <button className="button button--secondary" type="submit" aria-label="搜索游客会话"><Search size={16} /></button>
      </div>
      {visitor.query && <button type="button" className="text-button" onClick={() => { setTerm(''); setVisitor(initial); }}>清除筛选</button>}
      {visitors && <small>{visitors.total} 个会话 · 显示最近一次进度</small>}
    </form>
    {visitors && (visitors.items.length
      ? <Visitors visitors={visitors} onGame={onGame} />
      : <EmptyState title={visitor.query ? '没有符合条件的会话' : '这段时间暂无游客进入'}
          description={visitor.query ? '检查游客编号或清除筛选。' : '可以切换统计时段查看历史会话。'} />)}
    <Pager index={visitor.offset / pageSize} more={!!visitors && visitor.offset + pageSize < visitors.total} busy={loading}
      previous={() => setVisitor({ ...visitor, offset: visitor.offset - pageSize })}
      next={() => setVisitor({ ...visitor, offset: visitor.offset + pageSize })} />
  </section>;
}
