import { useState } from 'react';
import { ChevronRight } from 'lucide-react';
import type { AdminAnalytics, AnalyticsGroup, GameRecordListQuery } from '@ticktale/protocol';
import { voiceDashboard } from '@ticktale/protocol/voice';
import { http } from '../../shared/network';
import { roleById } from '../../shared/roles/catalog';
import { activityLabels, spanLabels, stageLabels } from '../records/breakdown';
import { ReadState } from '../records/controls';
import { useArchiveRead } from '../records/useArchiveRead';
import { gameStates, interruptionLabels, modes, type InterruptionFilter } from './activity';
import { ServerStatus } from './ServerStatus';
import { VoiceMetrics } from './VoiceAdmin';

type Filters = Omit<GameRecordListQuery, 'limit'>;
export type Drill = (title: string, filters?: Filters) => void;
type Report = { data: AdminAnalytics; drill: Drill };
export const sources = { ...modes, simulation: '单人模拟' };
export const identities = { guest: '仅游客', account: '仅账号', mixed: '账号与游客同桌' };
const headings = { total: '已发牌', day: '到第 1 天', deep: '到第 2 天', openThree: '剩 3 人未结算', ...gameStates };
const tests: Record<keyof typeof headings, Filters> = {
  total: {}, day: { stage: 'day' }, deep: { stage: 'deep' }, openThree: { stage: 'openThree' },
  finished: { status: 'finished' }, running: { status: 'running' }, interrupted: { status: 'interrupted' },
};
function rate(n: number, total: number) {
  return total ? Math.round(n / total * 1000) / 10 + '%' : '—';
}
const delta = (n: number) => n === 0 ? '与上期持平' : '较上期 ' + (n > 0 ? '+' : '−') + Math.abs(n);

function Trend({ data, drill }: Report) {
  const [metric, setMetric] = useState<keyof typeof headings>('total');
  const max = Math.max(1, ...data.days.map(d => d[metric]));
  const step = Math.ceil(data.days.length / 10);
  return <section className="dc-panel">
    <div className="dc-row"><h3>每日趋势</h3>
      <select aria-label="每日趋势指标" value={metric} onChange={e => setMetric(e.target.value as keyof typeof headings)}>
        {Object.entries(headings).map(([k, label]) => <option key={k} value={k}>{label}</option>)}
      </select></div>
    <div className="dc-scroll"><div className="dc-bars" style={{ minWidth: data.days.length * 15 }}>
      {data.days.map(({ name, [metric]: n }, i) => {
        const label = name + ' · ' + headings[metric] + ' ' + n + ' 局';
        return <button type="button" key={name} title={label} aria-label={label} disabled={!n}
          onClick={() => drill(label, { ...tests[metric], fromDate: name, toDate: name })}>
          <b>{data.days.length <= 12 || n === max ? n : ''}</b>
          <i style={{ height: n / max * 94 }} />
          <small>{i % step === 0 ? name.slice(5) : ''}</small>
        </button>;
      })}
    </div></div>
  </section>;
}

type TableProps = {
  title: string; entries: AnalyticsGroup[]; drill: Drill; name(key: string): string;
  filter(key: string): Filters; matrix?: boolean;
};
function Breakdown({ title, entries, name, filter, drill, matrix }: TableProps) {
  const [limit, more] = useState(10);
  const columns = matrix ? ['total', 'running', 'interrupted', 'finished'] as const : ['total', 'day', 'deep', 'finished'] as const;
  const ratio = (row: AnalyticsGroup) => rate(matrix ? row.total - row.finished : row.deep, row.total);
  return <section className="dc-panel">
    <div className="dc-scroll"><table aria-label={title}>
      <thead><tr><th scope="col">{title}</th>{columns.map(k => <th scope="col" key={k}>{headings[k]}</th>)}
        <th scope="col">{matrix ? '未结算占比' : '到第 2 天占比'}</th></tr></thead>
      <tbody>{entries.slice(0,limit).map(row => <tr key={row.name}>
        <th scope="row">{name(row.name)}<small className="dc-inline-ratio">{matrix ? '未结算 ' : '到第 2 天 '}{ratio(row)}</small></th>
        {columns.map(k => {
          const label = name(row.name) + ' · ' + headings[k];
          return <td key={k}><button type="button" disabled={!row[k]} aria-label={label + ' ' + row[k] + ' 局'}
            onClick={() => drill(label, { ...filter(row.name), ...tests[k] })}>{row[k]}</button></td>;
        })}
        <td>{ratio(row)}</td>
      </tr>)}</tbody>
    </table></div>
    {entries.length > limit && <button className="text-button" type="button" onClick={() => more(limit + 25)}>查看更多（还剩 {entries.length - limit} 项）</button>}
  </section>;
}

function Distribution({ title, rows, drill, labels, dimension }: {
  title: string; rows: AnalyticsGroup[]; drill: Drill; labels?: Record<string, string>;
  dimension: 'span' | 'activity' | 'seats' | 'interruptionReason';
}) {
  const total = rows.reduce((n,row) => n + row.total, 0);
  return <section className="dc-panel">
    <h3>{title}</h3>
    {rows.map(row => {
      const label = labels?.[row.name] ?? row.name + ' 席';
      const filter = dimension === 'seats' ? { seats: Number(row.name) } : dimension === 'interruptionReason'
        ? { status: 'interrupted' as const, interruptionReason: row.name as InterruptionFilter } : { [dimension]: row.name };
      return <button className="dc-share" type="button" key={row.name} disabled={!row.total}
        onClick={() => drill(label, filter)}>
        <span>{label}</span><span><i style={{ width: rate(row.total, total) }} /></span><b>{row.total}</b>
        <small>{rate(row.total, total)}</small>
      </button>;
    })}
    {!total && <small>暂无记录</small>}
  </section>;
}

export function Overview({ data, drill, people }: Report & { people(): void }) {
  const metrics = ['total', 'people', 'day', 'deep', 'openThree', 'finished'] as const;
  return <>
    <div className="dc-totals">
      {metrics.map(k => {
        const label = k === 'people' ? '参与人数' : headings[k];
        return <button type="button" key={k} onClick={k === 'people' ? people : () => drill(label, tests[k])}>
          <span>{label}<ChevronRight size={13}/></span><strong>{data[k]}</strong>
          <small>{delta(data[k] - data.previous[k])}</small>
        </button>;
      })}
    </div>
    <p className="dc-note">同一局可达到多个阶段。到第 2 天的占 {rate(data.deep, data.total)}，已结算的占 {rate(data.finished, data.total)}。剩 3 人未结算的对局单列，方便核对暂停的线下局。</p>
    {data.days.length > 1 && <Trend data={data} drill={drill} />}
    <Breakdown title="玩法" entries={data.modes} drill={drill} name={k => sources[k as keyof typeof sources]}
      filter={source => ({ source: source as Filters['source'] })} />
    <Breakdown title="参与身份" entries={data.byIdentity} drill={drill} name={k => identities[k as keyof typeof identities]}
      filter={identity => ({ identity: identity as Filters['identity'] })} />
  </>;
}

export function People({ data, drill, accounts }: Report & { accounts(): void }) {
  return <>
    <section className="dc-panel"><div className="dc-row"><h3>参与过发牌的用户</h3>
      <button className="text-button" type="button" onClick={accounts}>账号管理<ChevronRight size={15} /></button></div>
      <dl className="dc-facts">
        <div><dt>去重参与人数</dt><dd>{data.people}</dd></div>
        <div><dt>游客身份</dt><dd>{data.guestPeople}</dd></div>
        <div><dt>注册账号</dt><dd>{data.accountPeople}</dd></div>
        <div><dt>参与多局</dt><dd>{data.people - (data.frequencies[0] ?? 0)}</dd></div>
      </dl>
      <div className="dc-frequency">
        {data.frequencies.map((n,i) => <span key={i}>{['1 局','2–4 局','5–9 局','10 局以上'][i]} <b>{n} 人</b></span>)}
      </div>
      <p className="dc-note">按身份去重，同一人在不同设备上的游客身份可能不同。账号与游客同桌时，对局只计一次，人数分别统计。</p>
    </section>
    <Breakdown title="身份与进度" entries={data.byIdentity} drill={drill} name={k => identities[k as keyof typeof identities]}
      filter={identity => ({ identity: identity as Filters['identity'] })} />
  </>;
}

export function GameAnalysis({ data, drill }: Report) {
  return <>
    <Breakdown title="最远阶段" entries={data.stages} drill={drill} name={k => stageLabels[k]!} matrix
      filter={stage => ({ stage: stage as Filters['stage'] })} />
    <div className="dc-tags">
      {(['nominated', 'finalThree', 'openThree', 'settledLong'] as const).map(k =>
        <button className="text-button" type="button" key={k} onClick={() => drill(stageLabels[k]!, { stage: k })}>
          {stageLabels[k]} <b>{data[k]} 局</b><ChevronRight size={13} />
        </button>)}
    </div>
    <p className="dc-note">有 {data.measured} 局可计算时长，中位数 {data.medianMinutes === null ? '—' : data.medianMinutes + ' 分钟'}。未结算只算到最后操作，间隔可能包含等待时间。结合每 5 分钟的操作分布判断是否持续使用。</p>
    <div className="dc-pair">
      <Distribution title="对局时长" rows={data.spans} drill={drill} labels={spanLabels} dimension="span" />
      <Distribution title="有操作的时段" rows={data.activities} drill={drill} labels={activityLabels} dimension="activity" />
      <Distribution title="中断原因" rows={data.interruptions} drill={drill} labels={interruptionLabels} dimension="interruptionReason" />
      <Distribution title="发牌席位" rows={data.seats} drill={drill} dimension="seats" />
    </div>
  </>;
}

export function Repertoire({ data, drill }: Report) {
  return <>
    <p className="dc-note">按出现过该角色的对局数统计，每局每个角色只计一次。使用最后记录的身份，同名剧本合并统计。{data.noScript > 0 && data.noScript + ' 局未记录剧本名称。'}</p>
    <Breakdown title="剧本" entries={data.scripts} drill={drill} name={s => s} filter={script => ({ script })} />
    <Breakdown title="角色" entries={data.roles} drill={drill} name={id => roleById(id)?.name ?? id} filter={role => ({ role })} />
  </>;
}

const loadVoice = async () => voiceDashboard.parse(await http('/admin/voice'));
export function VoiceAnalysis({ data, drill, navigate, onDenied }: Report & { navigate(tab: 'voice' | 'rooms'): void; onDenied(): void }) {
  const reading = useArchiveRead(loadVoice, false, onDenied);
  return <>
    <section className="dc-panel">
      <div className="dc-row"><h3>联机对局</h3><button className="text-button" type="button" onClick={() => navigate('rooms')}>房间管理<ChevronRight size={14}/></button></div>
      <dl className="dc-facts">
        <div><dt>联机发牌</dt><dd>{data.total}</dd></div>
        <div><dt>有语音记录</dt><dd>{data.voicedSample}</dd></div>
        <div><dt>使用语音占比</dt><dd>{rate(data.voiceGames, data.voicedSample)}</dd></div>
        <div><dt>接入人次</dt><dd>{data.voicedSample ? data.voiceMembers : '—'}</dd></div>
      </dl>
      <button type="button" className="text-button" onClick={() => drill('使用过语音', { stage: 'withVoice' })}>
        使用过语音的对局 {data.voicedSample ? data.voiceGames : '—'}<ChevronRight size={14}/>
      </button>
      <p className="dc-note">只在有采集记录的联机局中计算比例。每局按接入身份去重，接入不代表发言。</p>
    </section>
    <div className="dc-row"><h3>当前语音服务</h3>
      <button className="text-button" type="button" onClick={reading.refresh} disabled={reading.loading}>刷新节点</button>
      <button className="text-button" type="button" onClick={() => navigate('voice')}>语音管理<ChevronRight size={14}/></button>
    </div>
    <ReadState error={reading.error} loading={reading.loading && !reading.data} retry={reading.refresh} />
    {reading.data && <div className="voice-admin"><VoiceMetrics data={reading.data} /></div>}
  </>;
}
export function ServiceAnalysis({ data, drill, traces }: Report & { traces(): void }) {
  return <>
    <Distribution title="所选对局的中断原因" rows={data.interruptions} drill={drill} dimension="interruptionReason" labels={interruptionLabels} />
    <div className="dc-row"><p className="dc-note">以下为当前服务状态，不受发牌日期筛选影响。</p>
      <button type="button" className="text-button" onClick={traces}>查看 AI 日志<ChevronRight size={14}/></button></div>
    <div><ServerStatus /></div>
  </>;
}
