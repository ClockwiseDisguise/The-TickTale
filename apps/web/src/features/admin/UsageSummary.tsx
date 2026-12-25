import { useState } from 'react';
import { BookOpen, ChevronRight, Users } from 'lucide-react';
import type { AdminGuestUsageResponse } from '@ticktale/protocol';
import { gameStates, modes, type Explore, type Mode, type Period } from './activity';

type Daily = AdminGuestUsageResponse['days'][number];
const metrics = { requests: '成功进入或恢复次数', sessions: '游客编号数（去重）', starts: '开局总数', ...gameStates };
type Metric = keyof typeof metrics;

function Trend({ days }: { days: Daily[] }) {
  const [metric, setMetric] = useState<Metric>('sessions');
  const [picked, setPicked] = useState('');
  const series = days.slice().reverse().map(row => ({ day: row.day, values: [row.room[metric], row['live-storytelling'][metric]] }));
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

export function UsageSummary({ data, period, onRooms, onVisitors, explore }: {
  data: AdminGuestUsageResponse; period: Period; onRooms(): void; onVisitors(mode: Mode): void; explore: Explore;
}) {
  const { days, guests } = data;
  const sum = (key: 'guestRooms' | 'guestJoins' | 'untrackedGames' | 'untrackedDeals') =>
    days.reduce((n, row) => n + row[key], 0);
  const untrackedGames = sum('untrackedGames'), untrackedDeals = sum('untrackedDeals');
  function count(mode: Mode, key: Metric) {
    const n = guests[mode][key];
    if (!n) return n;
    const visitors = key === 'sessions' || key === 'requests';
    const unit = key === 'sessions' ? '个' : key === 'requests' ? '次' : '局';
    return <button type="button" className="usage-drill" aria-label={modes[mode] + ' · ' + metrics[key] + ' ' + n + ' ' + unit}
      onClick={() => visitors ? onVisitors(mode) : explore({ view: 'games', mode, period, status: key === 'starts' ? undefined : key })}>
      {n}<ChevronRight size={13} aria-hidden="true" />
    </button>;
  }
  return <>
    <div className="usage-overview">
      <table aria-label="游客使用统计">
        <thead><tr><th scope="col">游客统计</th>
          <th scope="col"><Users size={15} aria-hidden="true" />联机</th>
          <th scope="col"><BookOpen size={15} aria-hidden="true" />线下说书</th>
        </tr></thead>
        <tbody>{(Object.keys(metrics) as Metric[]).map(key => <tr key={key}>
          <th scope="row">{metrics[key]}</th><td>{count('room', key)}</td><td>{count('live-storytelling', key)}</td>
        </tr>)}</tbody>
      </table>
      {days.length > 1 && <Trend days={days} />}
    </div>
    {(untrackedGames > 0 || untrackedDeals > 0) && <p className="usage-legacy">
      未计入的历史开局（缺少明细） · 联机 {untrackedGames} 局 · 线下说书 {untrackedDeals} 局
    </p>}
    <div className="usage-context">
      <span>游客建房 {sum('guestRooms')} 次 · 加入房间 {sum('guestJoins')} 次</span>
      <button className="text-button" type="button" onClick={onRooms}>当前游客房间<ChevronRight size={15} /></button>
    </div>
    {period !== 'yesterday' && <div className="usage-context">
      <span>近 5 分钟有手动操作的有效编号 · 联机 <b>{guests.room.active}</b> · 线下说书 <b>{guests['live-storytelling'].active}</b></span>
    </div>}
    <details className="usage-explain"><summary>统计说明</summary>
      <p>按模式统计成功进入、恢复或手动操作的游客编号，时段内去重。轮询和重连不算手动操作。</p>
      <p>每局按首次成功发牌的日期计一次。列表显示最近一局，未开局的编号失效或 1 小时无手动操作后隐藏，统计保留。</p>
    </details>
  </>;
}
