import { useState } from 'react';
import { BookOpen, ChevronDown, ChevronRight, Users } from 'lucide-react';
import type { AdminGuestUsageResponse } from '@ticktale/protocol';
import { gameStates, interruptionLabels, modes, type Explore, type InterruptionFilter, type Mode, type Period } from './activity';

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

export function UsageSummary({ data, period, fromDate, toDate, onRooms, onVisitors, explore }: {
  data: AdminGuestUsageResponse; period?: Period; fromDate?: string; toDate?: string;
  onRooms(): void; onVisitors(mode: Mode): void; explore: Explore;
}) {
  const { days, guests, storyRecovery } = data;
  const [showReasons, setShowReasons] = useState(false);
  const reasons = (Object.keys(interruptionLabels) as InterruptionFilter[]).filter(reason =>
    guests.room.interruptions?.[reason] || guests['live-storytelling'].interruptions?.[reason]);
  const sum = (key: 'guestRooms' | 'guestJoins') => days.reduce((n, row) => n + row[key], 0);
  function count(mode: Mode, key: Metric, reason?: InterruptionFilter) {
    const n = reason ? guests[mode].interruptions?.[reason] ?? 0 : guests[mode][key];
    if (!n) return n;
    const visitors = key === 'sessions' || key === 'requests';
    const unit = key === 'sessions' ? '个' : key === 'requests' ? '次' : '局';
    const label = reason ? interruptionLabels[reason] : metrics[key];
    return <button type="button" className="usage-drill" aria-label={modes[mode] + ' · ' + label + ' ' + n + ' ' + unit}
      onClick={() => {
        if (visitors) return onVisitors(mode);
        const filters = { status: key === 'starts' ? undefined : key, interruptionReason: reason };
        if (period) explore({ view: 'games', mode, period, ...filters });
        else explore({ view: 'games', title: '含游客的' + modes[mode] + ' · ' + label,
          analytics: { fromDate, toDate, identity: 'with-guests', source: mode, ...filters } });
      }}>
      {n}<ChevronRight size={13} aria-hidden="true" />
    </button>;
  }
  return <>
    <div className="usage-overview">
      <table aria-label="游客使用统计">
        <thead><tr><th scope="col">统计项</th>
          <th scope="col"><Users size={15} aria-hidden="true" />联机</th>
          <th scope="col"><BookOpen size={15} aria-hidden="true" />线下说书</th>
        </tr></thead>
        <tbody>{(Object.keys(metrics) as Metric[]).map(key => <tr key={key}>
          <th scope="row">{key === 'interrupted' && reasons.length > 0
            ? <button type="button" className="text-button usage-reasons" aria-expanded={showReasons}
                onClick={() => setShowReasons(!showReasons)}>已中断 · 原因{showReasons ? <ChevronDown size={14} /> : <ChevronRight size={14} />}</button>
            : metrics[key]}</th><td>{count('room', key)}</td><td>{count('live-storytelling', key)}</td>
        </tr>)}
          {showReasons && reasons.map(reason => <tr key={reason} className="usage-reason">
            <th scope="row">{interruptionLabels[reason]}</th>
            <td>{count('room', 'interrupted', reason)}</td><td>{count('live-storytelling', 'interrupted', reason)}</td>
          </tr>)}
        </tbody>
        {period && period !== 'yesterday' && <tfoot><tr>
          <th scope="row">近 5 分钟有操作的编号</th>
          <td>{guests.room.active}</td><td>{guests['live-storytelling'].active}</td>
        </tr></tfoot>}
      </table>
      {days.length > 1 && <Trend days={days} />}
    </div>
    <div className="usage-context">
      <dl>
        <div><dt>游客建房</dt><dd>{sum('guestRooms')} 次</dd></div>
        <div><dt>游客加入房间</dt><dd>{sum('guestJoins')} 次</dd></div>
        {storyRecovery && <>
          <div><dt>线下恢复成功</dt><dd>{storyRecovery.resumed} 次</dd></div>
          <div><dt>未找到进度</dt><dd>{storyRecovery.missing} 次</dd></div>
          <div><dt>恢复出错</dt><dd>{storyRecovery.failed} 次</dd></div>
        </>}
      </dl>
      <button className="text-button" type="button" onClick={onRooms}>当前游客房间<ChevronRight size={15} /></button>
    </div>
  </>;
}
