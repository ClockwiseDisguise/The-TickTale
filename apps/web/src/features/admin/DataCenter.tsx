import { useCallback, useState } from 'react';
import { CircleHelp, RefreshCw } from 'lucide-react';
import { analyticsQuerySchema, analyticsResponseSchema, type AnalyticsQuery } from '@ticktale/protocol';
import { http } from '../../shared/network';
import { isString, useViewState } from '../../shared/pageState';
import { Modal } from '../../shared/ui/Modal';
import { ReadState } from '../records/controls';
import { queryString } from '../records/transport';
import { useArchiveRead } from '../records/useArchiveRead';
import { beijingTime, periods, type Explore, type Period } from './activity';
import { GameAnalysis, Overview, People, Repertoire, ServiceAnalysis, VoiceAnalysis, identities, sources, type Drill } from './AnalysisViews';
import { ModeUsage } from './ModeUsage';
import './data-center.css';

const sections = { overview: '数据概览', people: '用户分析', games: '对局分析', scripts: '剧本与角色', voice: '联机与语音', system: '系统与服务' };
type Section = keyof typeof sections;
type Props = {
  onDenied(): void; explore: Explore; onRooms(): void;
  navigate(tab: 'voice' | 'rooms' | 'traces' | 'accounts'): void;
};
function validQuery(v: unknown): v is AnalyticsQuery {
  const result = analyticsQuerySchema.safeParse(v);
  if (!result.success) return false;
  const { period, fromDate, toDate } = result.data;
  return period ? !fromDate && !toDate : !!fromDate && !!toDate && validDates(fromDate, toDate);
}
function validDates(from: string, to: string) {
  const length = Date.parse(to) - Date.parse(from);
  return length >= 0 && length < 90 * 86_400_000;
}

function Scope({ query, apply, dates, online }: {
  query: AnalyticsQuery; apply(q: AnalyticsQuery): void; dates?: { fromDate: string; toDate: string }; online: boolean;
}) {
  const [custom, setCustom] = useState(!query.period);
  const [from, setFrom] = useState(query.fromDate ?? '');
  const [to, setTo] = useState(query.toDate ?? '');
  return <div className="dc-scope">
    <select aria-label="统计时段" value={custom ? 'custom' : query.period} onChange={e => {
      const value = e.target.value;
      setCustom(value === 'custom');
      if (value === 'custom') { setFrom(dates?.fromDate ?? ''); setTo(dates?.toDate ?? ''); }
      else apply({ ...query, period: value as Period, fromDate: undefined, toDate: undefined });
    }}>
      {Object.entries(periods).map(([id, label]) => <option key={id} value={id}>{label}</option>)}
      <option value="custom">自选日期</option>
    </select>
    <select aria-label="统计玩法" disabled={online} value={query.source ?? ''} onChange={e => apply({ ...query, source: e.target.value as AnalyticsQuery['source'] || undefined })}>
      <option value="">全部玩法</option>
      {Object.entries(sources).map(([id, label]) => <option key={id} value={id}>{label}</option>)}
    </select>
    <select aria-label="参与身份" value={query.identity ?? ''} onChange={e => apply({ ...query, identity: e.target.value as AnalyticsQuery['identity'] || undefined })}>
      <option value="">全部身份</option>
      {Object.entries(identities).map(([id, label]) => <option key={id} value={id}>{label}</option>)}
      <option value="with-guests">含游客</option>
    </select>
    {custom && <form onSubmit={e => {
      e.preventDefault();
      if (validDates(from, to)) apply({ ...query, period: undefined, fromDate: from, toDate: to });
    }}>
      <input type="date" aria-label="统计开始日期" value={from} onChange={e => setFrom(e.target.value)} required />
      至<input type="date" aria-label="统计结束日期" value={to} onChange={e => setTo(e.target.value)} required />
      <button className="button button--secondary" type="submit" disabled={!validDates(from, to)}>应用日期</button>
      {!validDates(from, to) && <small role="alert">请选择连续的 1 至 90 天</small>}
    </form>}
  </div>;
}

function Guide({ close }: { close(): void }) {
  return <Modal title="统计口径" onClose={close}>
    <p>按北京时间首次发牌日归属，每局只计一次。进度、存活人数和结算状态取最近一次记录，后续继续游戏时会更新。</p>
    <p>变化量与前一个等长时段比较。包含今天时，只对比到相同时刻。</p>
    <p>参与人数按游客身份和账号分别去重，包括真人说书人和操作员。换设备、重新获取游客身份或注册账号后可能再次计数。线下座位、AI 和旁观者不计入人数。</p>
    <p>推进看实际到达的天数和提名等事件。剩三人时暂停也可能已充分使用，未结算不能直接视作流失。</p>
    <p>已结算局取发牌至结算的跨度，其他局只量到最后一次有效操作。操作按发牌后每 5 分钟分组，不计轮询、恢复和自动执行。未知值单列，不按零计算。</p>
  </Modal>;
}

export function DataCenter(props: Props) {
  const { onDenied, explore, navigate } = props;
  const [section, select] = useViewState<Section>('center.section', 'overview', (v): v is Section => isString(v) && Object.hasOwn(sections, v));
  const [query, apply] = useViewState<AnalyticsQuery>('center.scope', { period: 'week' }, validQuery);
  const [explain, setExplain] = useState(false);
  const source = section === 'voice' ? 'room' : query.source;
  const { period, fromDate, toDate, identity } = query;
  const search = queryString({ period, fromDate, toDate, source, identity });
  const load = useCallback(async () => analyticsResponseSchema.parse(await http('/admin/analytics' + search)), [search]);
  const { data, loading, refresh, error } = useArchiveRead(load, false, onDenied);
  const drill: Drill = (title, filter = {}) => {
    if (data) explore({ view: 'games', title, analytics: {
      fromDate: data.fromDate, toDate: data.toDate, dealt: true, source, identity, ...filter,
    } });
  };
  return <section className="data-center" aria-busy={loading}>
    <header className="dc-heading">
      <div><h2>数据中心</h2><button type="button" aria-label="统计口径" className="icon-button" onClick={() => setExplain(true)}><CircleHelp size={16} /></button></div>
      <div><small>{data && beijingTime(data.computedAt).slice(11, 16) + ' 更新 · '}北京时间</small>
        <button type="button" className="text-button" disabled={loading} onClick={refresh}><RefreshCw size={15} className={loading ? 'spin' : undefined} />刷新统计</button></div>
    </header>
    {explain && <Guide close={() => setExplain(false)} />}
    <div className="dc-nav" role="group" aria-label="数据中心视图">
      {(Object.keys(sections) as Section[]).map(key => <button key={key} type="button" aria-pressed={key === section}
        onClick={() => select(key)}>{sections[key]}</button>)}
    </div>
    <div className="dc-controls">
      <Scope query={{ ...query, source }} online={section === 'voice'} apply={q => apply(section === 'voice' ? { ...q, source: query.source } : q)} dates={data} />
      {data && <small>发牌日　{data.fromDate}{data.toDate !== data.fromDate && ' 至 ' + data.toDate}</small>}
    </div>
    <ReadState loading={loading && !data} error={error} retry={refresh} />
    {data && <>
      {!data.total && <p className="dc-empty">所选范围内暂无发牌记录，可以调整日期或参与身份。</p>}
      {section === 'overview' ? <Overview data={data} drill={drill} people={() => select('people')} />
        : section === 'games' ? <GameAnalysis data={data} drill={drill} />
        : section === 'people' ? <People data={data} drill={drill} accounts={() => navigate('accounts')} />
        : section === 'scripts' ? <Repertoire data={data} drill={drill} />
        : section === 'voice' ? <VoiceAnalysis data={data} drill={drill} navigate={navigate} onDenied={onDenied} />
        : <ServiceAnalysis data={data} drill={drill} traces={() => navigate('traces')} />}
    </>}
    {section === 'people' && <ModeUsage {...props} accountVisits={data?.accountVisits} period={period} fromDate={fromDate} toDate={toDate} />}
  </section>;
}
