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
import { NetworkSummary, NetworkUsage, useNetworks } from './NetworkUsage';
import { UsageSummary } from './UsageSummary';
import { beijingTime, gameStates, interruptionLabel, modes, type Explore, type Mode, type Period } from './activity';
import './mode-usage.css';

const pageSize = 20;
const initial = { query: '', offset: 0, operated: false };
const valid = (value: unknown): value is typeof initial => isRecord(value) && isOffset(value.offset)
  && isString(value.query) && value.query.length <= 64 && typeof value.operated === 'boolean';

function Visitors({ visitors, explore, lookup }: {
  visitors: AdminGuestUsageResponse['visitors']; explore: Explore; lookup(subject: string): void;
}) {
  return <ul className="usage-entries usage-visitors" aria-label="游客明细">
    {visitors.items.map(visit => <li key={visit.code}>
      <span><strong className="archive-starter">#{visit.code}</strong>
        <button className="admin-table__link" type="button" aria-label={'查看游客 ' + visit.code + ' 的 IP'}
          onClick={() => lookup('#' + visit.code)}>查看 IP</button>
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

export function ModeUsage({ onRooms, explore, onDenied, period, fromDate, toDate }: {
  onRooms(): void; explore: Explore; onDenied(): void; period?: Period; fromDate?: string; toDate?: string;
}) {
  const [section, setSection] = useViewState<Mode>('usage.section', 'live-storytelling',
    (v): v is Mode => isString(v) && Object.hasOwn(modes, v));
  const [visitor, setVisitor] = useViewState('usage.visitors', initial, valid);
  const [term, setTerm] = useState(visitor.query);
  const [explaining, setExplaining] = useState(false);
  const [networkSubject, setNetworkSubject] = useState<string | null>(null);
  const dates = { period, fromDate, toDate };
  const networks = useNetworks({ ...dates, offset: 0, limit: 0 }, onDenied);
  const visitorTabs = useRef<HTMLDivElement>(null);
  const focusVisitors = useRef(false);
  function showVisitors(mode: Mode, operated: boolean) {
    focusVisitors.current = true;
    setSection(mode); setVisitor({ ...initial, operated }); setTerm('');
  }
  const load = useCallback(async () => {
    const input: AdminGuestUsageQuery = { period, fromDate, toDate, mode: section, query: visitor.query,
      operated: visitor.operated || undefined, offset: visitor.offset, limit: pageSize };
    return adminGuestUsageResponseSchema.parse(await http('/admin/usage/guests' + queryString(input)));
  }, [section, visitor, period, fromDate, toDate]);
  const { data, loading, error, refresh } = useArchiveRead(load, false, onDenied);
  const refreshNetworks = networks.refresh;
  const refreshAll = useCallback(() => { refresh(); refreshNetworks(); }, [refresh, refreshNetworks]);
  const visitors = data?.visitors;
  useEffect(() => {
    const timer = window.setInterval(() => { if (!document.hidden) refreshAll(); }, 60_000);
    return () => window.clearInterval(timer);
  }, [refreshAll]);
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
        <h2>网络与游客</h2>
        <small>仅按日期筛选，含未发牌的游客</small>
        <button type="button" aria-label="网络与游客统计说明" aria-haspopup="dialog" className="icon-button" onClick={() => setExplaining(true)}>
          <CircleHelp size={16} />
        </button>
      </div>
      <div className="usage-tools">
        <button className="text-button refresh-button" type="button" disabled={loading || networks.loading} onClick={refreshAll}>
          <RefreshCw size={16} className={loading || networks.loading ? 'spin' : undefined} />刷新网络与游客
        </button>
      </div>
    </div>
    {explaining && <Modal title="统计说明" onClose={() => setExplaining(false)}>
      <p>游客编号数按玩法统计所选时段内新建或有手动操作的编号，每个编号只计一次。共用 IP 的编号分别统计。</p>
      <p>有操作的编号只计成功建房、加入、配置或发牌等手动操作。登录校验、轮询、恢复、重连和自动操作均不计入。</p>
      <p>独立 IP 按所选时段内有手动操作的游客和账号合并去重。无法确定来源的操作仍计入操作统计，不推算 IP。</p>
      <p>开局按首次成功发牌的日期统计，每局只计一次。</p>
      <p>线下恢复按重新进入的请求次数统计。浏览器曾保存进度但未找到有效存档，可能是凭据丢失或已过期。恢复出错时保留原存档，可稍后重试。</p>
      <p>线下说书保留的进度仍计为进行中。游客清除本局或进度过期后，未完成的对局按实际原因计入中断。</p>
      <p>近 5 分钟只统计手动操作成功且仍有效的游客编号，轮询和重连不计。</p>
      <p>未开局的编号失效或 1 小时无手动操作后，明细自动隐藏，统计保留。</p>
    </Modal>}
    <NetworkSummary result={networks} show={() => setNetworkSubject('')} />
    {networkSubject !== null && <NetworkUsage dates={dates} subject={networkSubject} onDenied={onDenied}
      close={() => setNetworkSubject(null)} />}
    {data && <UsageSummary data={data} period={period} fromDate={fromDate} toDate={toDate} onRooms={onRooms} onVisitors={showVisitors} explore={explore} />}
    <ReadState loading={!data && loading} error={error} retry={refresh} />
    <div ref={visitorTabs} tabIndex={-1} className="usage-sections" role="group" aria-label="游客模式">
      {(Object.keys(modes) as Mode[]).map(key => <button type="button" key={key} aria-pressed={section === key} onClick={() => {
        if (section === key) return;
        setSection(key); setVisitor(initial); setTerm('');
      }}>游客{modes[key]}</button>)}
    </div>
    <form className="usage-search" onSubmit={event => {
      event.preventDefault();
      setVisitor({ ...visitor, offset: 0, query: term.trim().replace(/^#/, '') });
    }}>
      <div className="admin-search archive-search">
        <input type="search" value={term} maxLength={64} aria-label="搜索游客"
          placeholder={section === 'room' ? '游客编号、房号或剧本' : '游客编号或剧本'} onChange={event => setTerm(event.target.value)} />
        <button className="button button--secondary" type="submit" aria-label="搜索游客"><Search size={16} /></button>
      </div>
      {visitor.operated && <small>仅有操作的编号</small>}
      {(visitor.query || visitor.operated) && <button type="button" className="text-button" onClick={() => { setTerm(''); setVisitor(initial); }}>清除筛选</button>}
      {visitors && <small>{visitors.total} 条</small>}
    </form>
    {visitors && (visitors.items.length
      ? <Visitors visitors={visitors} explore={explore} lookup={setNetworkSubject} />
      : <EmptyState title={visitor.query ? '没有符合条件的游客编号' : '暂无可显示的游客'}
          description={visitor.query ? '检查游客编号或清除筛选。' : '可以切换统计时段查看其他日期。'} />)}
    <Pager index={visitor.offset / pageSize} more={!!visitors && visitor.offset + pageSize < visitors.total} busy={loading}
      previous={() => setVisitor({ ...visitor, offset: visitor.offset - pageSize })}
      next={() => setVisitor({ ...visitor, offset: visitor.offset + pageSize })} />
  </section>;
}
