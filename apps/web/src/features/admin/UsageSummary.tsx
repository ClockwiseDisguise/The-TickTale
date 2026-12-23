import { useState } from 'react';
import { BookOpen, ChevronRight, Users } from 'lucide-react';
import type { AdminGuestUsageResponse } from '@ticktale/protocol';

type Daily = AdminGuestUsageResponse['days'][number];
const metrics = { sessions: '会话数', requests: '请求数', starts: '开局数', finished: '完成局数', interrupted: '中断局数' };
type Metric = keyof typeof metrics;
function pair(day: Daily, metric: Metric): [number, number] {
  return metric === 'starts' ? [day.guestGames, day.guestDeals] : [day.room[metric], day['live-storytelling'][metric]];
}

function Trend({ days }: { days: Daily[] }) {
  const [metric, setMetric] = useState<Metric>('sessions');
  const [picked, setPicked] = useState('');
  const series = days.slice().reverse().map(row => ({ day: row.day, values: pair(row, metric) }));
  const max = Math.max(1, ...series.flatMap(row => row.values));
  const selected = series.find(row => row.day === picked) ?? series.at(-1)!;
  return <section className="usage-trend" aria-label="每日趋势">
    <div className="usage-heading"><h3>每日趋势</h3>
      <select aria-label="趋势指标" value={metric} onChange={e => setMetric(e.target.value as Metric)}>
        {Object.entries(metrics).map(([key, name]) => <option key={key} value={key}>{name}</option>)}
      </select>
    </div>
    <div className="usage-legend" aria-live="polite">
      <time>{selected.day.slice(5)}</time>
      <span>联机 <b>{selected.values[0]}</b></span><span>线下说书 <b>{selected.values[1]}</b></span>
    </div>
    <div className="usage-bars">
      {series.map(({ day, values }) => <button key={day} type="button" aria-pressed={day === selected.day}
        aria-label={day + ' ' + metrics[metric] + '，联机 ' + values[0] + '，线下说书 ' + values[1]}
        onFocus={() => setPicked(day)} onPointerEnter={() => setPicked(day)} onClick={() => setPicked(day)}>
        {values.map((value, index) => <i key={index} style={{ height: value / max * 100 + '%', minHeight: value ? 2 : 0 }} />)}
      </button>)}
    </div>
    <div className="usage-axis"><span>{series[0]!.day.slice(5)}</span><span>{series.at(-1)!.day.slice(5)}</span></div>
  </section>;
}

export function UsageSummary({ data, onRooms }: { data: AdminGuestUsageResponse; onRooms(): void }) {
  const { days, guests } = data;
  const online = guests.room, offline = guests['live-storytelling'];
  const sum = (key: 'guestRooms' | 'guestJoins' | 'guestGames' | 'guestDeals') =>
    days.reduce((n, row) => n + row[key], 0);
  const rows = [
    ['进入请求', online.requests, offline.requests],
    ['独立会话', online.sessions, offline.sessions],
    ['开局', sum('guestGames'), sum('guestDeals')],
    ['已完成', online.finished, offline.finished],
    ['已中断', online.interrupted, offline.interrupted],
    ['近 5 分钟活跃', online.active, offline.active],
  ] as const;
  return <>
    <div className="usage-overview">
      <table aria-label="游客使用统计">
        <thead><tr><th scope="col">游客统计</th>
          <th scope="col"><Users size={15} aria-hidden="true" />联机</th>
          <th scope="col"><BookOpen size={15} aria-hidden="true" />线下说书</th>
        </tr></thead>
        <tbody>{rows.map(([label, room, story]) => <tr key={label}>
          <th scope="row">{label}</th><td>{room}</td><td>{story}</td>
        </tr>)}</tbody>
      </table>
      {days.length > 1 && <Trend days={days} />}
    </div>
    <div className="usage-context">
      <span>游客建房 {sum('guestRooms')} · 加入 {sum('guestJoins')}</span>
      <button className="text-button" type="button" onClick={onRooms}>查看游客房间<ChevronRight size={15} /></button>
    </div>
    <details className="usage-explain"><summary>统计说明</summary>
      <p>按北京时间统计。进入或恢复成功计一次请求，刷新会增加请求次数。每种模式在所选时段内按会话去重，跨日只算一次。会话过期后再进入会生成新编号。</p>
      <p>开局以发牌成功为准，完成与中断按开局日期统计。活跃会话按当前时间计算。历史汇总保留原有开局次数，新增指标和明细只覆盖上线后的数据。</p>
    </details>
  </>;
}
