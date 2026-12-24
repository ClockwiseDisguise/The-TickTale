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
    <div className="usage-notes">
      <p>成功进入、恢复或手动操作的游客编号在时段内去重。同一人可有多个编号，自动轮询不算操作。</p>
      <p>开局按成功发牌的对局去重。进行中、已完成和已中断均归入开局日。</p>
      {(untrackedGames > 0 || untrackedDeals > 0) && <p className="usage-legacy">
        历史汇总中没有对应对局明细的开局次数为联机 {untrackedGames} 次、线下说书 {untrackedDeals} 次，不计入上表和趋势。
      </p>}
    </div>
    <div className="usage-context">
      <span>游客建房成功 {sum('guestRooms')} 次 · 加入房间成功 {sum('guestJoins')} 次</span>
      <div className="activity-links">
        <button className="text-button" type="button" onClick={() => explore({ view: 'spaces', mode: 'room', period, guestsOnly: 'true' })}>
          本期房间历史<ChevronRight size={15} />
        </button>
        <button className="text-button" type="button" onClick={() => explore({ view: 'spaces', mode: 'live-storytelling', period, guestsOnly: 'true' })}>
          本期线下说书记录<ChevronRight size={15} />
        </button>
      </div>
    </div>
    <div className="usage-context">
      {period !== 'yesterday' && <span>近 5 分钟成功手动操作过的有效游客编号数（滚动统计） · 联机 <b>{guests.room.active}</b> · 线下说书 <b>{guests['live-storytelling'].active}</b></span>}
      <button className="text-button" type="button" onClick={onRooms}>当前含游客的联机房间<ChevronRight size={15} /></button>
    </div>
    <details className="usage-explain"><summary>统计说明</summary>
      <p>每次成功进入或恢复计一次。恢复沿用原编号，重复进入会增加次数。退出或过期后再进入会生成新编号。</p>
      <p>每日趋势按当天的编号去重。选中多天时，每种模式内跨日重复的编号只计一次，不能把每天的编号数直接相加。</p>
      <p>自动读取和重连可能更新最近连接。只有成功的手动操作才会更新最近成功操作时间。轮询、重连、恢复回放、系统结算、失败请求、退出和过期都不会更新它。</p>
      <p>退出、过期或服务重启后，编号失效。近五分钟的统计按查询时刻往前计算，只保留查询时仍有效的编号。</p>
      <p>游客房间只列当前含游客的联机房间。历史按操作发生时间筛选，同一房号的多次建房分开记录。</p>
    </details>
  </>;
}
