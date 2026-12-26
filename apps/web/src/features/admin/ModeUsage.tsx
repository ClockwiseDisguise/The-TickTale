import { useCallback, useEffect, useRef, useState } from 'react';
import { ChevronRight, CircleHelp, RefreshCw, Search } from 'lucide-react';
import { adminGuestUsageResponseSchema, type AdminGuestUsageQuery, type AdminGuestUsageResponse } from '@ticktale/protocol';
import { http } from '../../shared/network';
import { isOffset, isRecord, isString, useViewState } from '../../shared/pageState';
import { EmptyState } from '../../shared/ui/EmptyState';
import { Modal } from '../../shared/ui/Modal';
import { Pager, ReadState } from '../records/controls';
import { queryString } from '../records/transport';
import { useArchiveRead } from '../records/useArchiveRead';
import { UsageSummary } from './UsageSummary';
import { beijingTime, gameStates, interruptionLabel, modes, periods, type Explore, type Mode, type Period } from './activity';
import './mode-usage.css';

const pageSize = 20;
const initial = { query: '', offset: 0 };
const valid = (value: unknown): value is typeof initial => isRecord(value) && isOffset(value.offset)
  && isString(value.query) && value.query.length <= 64;

function Visitors({ visitors, explore }: { visitors: AdminGuestUsageResponse['visitors']; explore: Explore }) {
  return <ul className="usage-entries usage-visitors" aria-label="游客明细">
    {visitors.items.map(visit => <li key={visit.code}>
      <span><strong className="archive-starter">#{visit.code}</strong>
        {visit.roomId && <small>房号 #{visit.roomId}</small>}
      </span>
      <span><strong>{visit.scriptName || '—'}</strong>{visit.seatCount && ' · ' + visit.seatCount + ' 席'}
        <small>{visit.status ? [gameStates[visit.status], interruptionLabel(visit), visit.phase === '已结束' ? null : visit.phase].filter(Boolean).join(' · ') : '未开局'}</small>
      </span>
      <span><small>最近手动操作</small>{visit.lastActionAt === null ? '—' : beijingTime(visit.lastActionAt)}</span>
      {visit.gameId && <button type="button" className="admin-table__link"
        onClick={() => explore({ view: 'detail', gameId: visit.gameId! })}>查看对局<ChevronRight size={14} /></button>}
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
  const [explaining, setExplaining] = useState(false);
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
    const timer = window.setInterval(() => { if (!document.hidden) refresh(); }, 60_000);
    return () => window.clearInterval(timer);
  }, [refresh]);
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
      <div className="usage-title">
        <h2>游客统计</h2>
        <small>北京时间</small>
        <button type="button" aria-label="统计说明" aria-haspopup="dialog" className="icon-button" onClick={() => setExplaining(true)}>
          <CircleHelp size={16} />
        </button>
      </div>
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
    {explaining && <Modal title="统计说明" onClose={() => setExplaining(false)}>
      <p>游客编号按模式和所选时段去重。每次成功进入或恢复都计一次。</p>
      <p>开局按首次成功发牌的日期统计，每局只计一次。</p>
      <p>线下恢复按重新进入的请求次数统计。浏览器曾保存进度但未找到有效存档，可能是凭据丢失或已过期。恢复出错时保留原存档，可稍后重试。</p>
      <p>线下说书保留的进度仍计为进行中。游客清除本局或进度过期后，未完成的对局按实际原因计入中断。早期记录缺少原因时显示「原因未记录」。</p>
      <p>近 5 分钟只统计手动操作成功且仍有效的游客编号，轮询和重连不计。</p>
      <p>未开局的编号失效或 1 小时无手动操作后，明细自动隐藏，统计保留。</p>
    </Modal>}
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
      {visitors && <small>{visitors.total} 条</small>}
    </form>
    {visitors && (visitors.items.length
      ? <Visitors visitors={visitors} explore={explore} />
      : <EmptyState title={visitor.query ? '没有符合条件的游客编号' : '暂无可显示的游客'}
          description={visitor.query ? '检查游客编号或清除筛选。' : '可以切换统计时段查看其他日期。'} />)}
    <Pager index={visitor.offset / pageSize} more={!!visitors && visitor.offset + pageSize < visitors.total} busy={loading}
      previous={() => setVisitor({ ...visitor, offset: visitor.offset - pageSize })}
      next={() => setVisitor({ ...visitor, offset: visitor.offset + pageSize })} />
  </section>;
}
