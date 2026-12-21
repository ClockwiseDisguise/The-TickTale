import { useCallback, useEffect, useState } from 'react';
import { BookOpen, ChevronRight, ContactRound, RefreshCw, Search, Users } from 'lucide-react';
import { adminUsageResponseSchema, type AdminUsageQuery, type AdminUsageResponse } from '@ticktale/protocol';
import { http } from '../../shared/network';
import { isOffset, isRecord, isString, useViewState } from '../../shared/pageState';
import { EmptyState } from '../../shared/ui/EmptyState';
import { Field } from '../../shared/ui/Field';
import { Pager, ReadState, time } from '../records/controls';
import { queryString } from '../records/transport';
import { useArchiveRead } from '../records/useArchiveRead';
import './mode-usage.css';

const pageSize = 20;
const initial = { query: '', status: '', offset: 0 };
const valid = (value: unknown): value is typeof initial => isRecord(value) && isOffset(value.offset)
  && isString(value.query) && value.query.length <= 64 && isString(value.status) && ['', 'finished', 'unfinished'].includes(value.status);

function Summary({ data, onRooms }: { data: AdminUsageResponse; onRooms(): void }) {
  const [period, setPeriod] = useState('week');
  const days = period === 'week' ? data.days : data.days.filter(row => row.day === period);
  const sum = (key: Exclude<keyof typeof days[number], 'day'>) => days.reduce((n, row) => n + row[key], 0);
  const rows = [
    { name: '游客联机', Icon: Users, opens: sum('guestSessions'), unit: '新会话', games: sum('guestGames'),
      detail: `建房 ${sum('guestRooms')} · 加入 ${sum('guestJoins')}` },
    { name: '游客线下说书', Icon: BookOpen, opens: sum('guestStories'), unit: '新体验', games: sum('guestDeals'),
      detail: '同一局重连只算一次' },
    { name: '账号线下说书', Icon: ContactRound, opens: sum('accountVisits'), unit: '进入', games: sum('accountDeals'),
      detail: '含重新打开存档' },
  ];
  const max = Math.max(1, ...rows.map(row => row.games));
  return <>
    <div className="usage-period">
      <label>全站统计 <select value={period} onChange={event => setPeriod(event.target.value)}>
        <option value="week">近 7 天</option>
        {data.days.map(({ day }, index) => <option key={day} value={day}>{index === 0 ? '今天' : day}</option>)}
      </select></label>
      <small>按北京时间统计，发牌完成计为开局。仅含统计上线后的数据。</small>
    </div>
    <ul className="usage-summary">
      {rows.map(({ name, Icon, opens, unit, detail, games }) => <li key={name}>
        <strong><Icon size={17} aria-hidden="true" />{name}</strong>
        <span>{unit} <b>{opens}</b></span><small>{detail}</small>
        <span className="usage-starts">开局 <b>{games}</b><i aria-hidden="true" style={{ width: games / max * 100 + '%' }} /></span>
      </li>)}
    </ul>
    <div className="usage-heading">
      <h3>游客临时局</h3>
      <button className="text-button" type="button" onClick={onRooms}>查看游客房间<ChevronRight size={15} /></button>
    </div>
    <p className="usage-note">联机游客 {data.roomGuestSessions} 个会话，闲置 24 小时后失效。线下说书可恢复 {data.guestStories.length} 局，离开 1 小时后清除。</p>
    {data.guestStories.length > 0 && <ul className="usage-entries usage-guests" aria-label="游客线下说书临时局">
      {data.guestStories.map((story, index) => <li key={index}>
        <strong>{story.scriptName ?? '未选剧本'}</strong><span>{story.seatCount} 人 · {story.phase}</span>
        <small>最近连接 {time(story.lastSeen)}</small><small>进度更新 {time(story.updatedAt)}</small>
      </li>)}
    </ul>}
  </>;
}

export function ModeUsage({ username, onRooms, onGame, onDenied }: {
  username?: string; onRooms(): void; onGame(id: string): void; onDenied(): void;
}) {
  const [filters, setFilters] = useViewState('usage', username ? { ...initial, query: '@' + username } : initial, valid, !username);
  const [search, setSearch] = useState(filters.query);
  const { query, status, offset } = filters;
  const load = useCallback(async () => {
    const input: AdminUsageQuery = { query, status: status === 'finished' || status === 'unfinished' ? status : undefined,
      offset, limit: pageSize };
    return adminUsageResponseSchema.parse(await http('/admin/usage' + queryString(input)));
  }, [query, status, offset]);
  const { data, loading, error, refresh } = useArchiveRead(load, false, onDenied);
  const [overview, setOverview] = useState<AdminUsageResponse>();
  useEffect(() => { if (data) setOverview(data); }, [data]);
  const saves = data?.saves;
  const siteUsage = overview && <Summary data={overview} onRooms={onRooms} />;
  useEffect(() => {
    if (saves && offset && offset >= saves.total) setFilters(current => ({ ...current, offset: 0 }));
  }, [saves, offset, setFilters]);
  return <section className="mode-usage" aria-busy={loading}>
    <div className="records-toolbar">
      <div><h2>使用情况</h2><p>查看游客联机和线下说书的开局次数、存档与进度。</p></div>
      <button className="text-button refresh-button" type="button" disabled={loading} onClick={refresh}>
        <RefreshCw size={16} className={loading ? 'spin' : undefined} />刷新统计
      </button>
    </div>
    {!username && siteUsage}
    <div className="usage-heading"><h3>账号线下说书存档</h3>
      {saves && <small>{saves.owners} 个账号 · {saves.total} 份存档</small>}
    </div>
    <form className="admin-filters" onSubmit={event => {
      event.preventDefault();
      setFilters({ ...filters, query: search.trim(), offset: 0 });
    }}>
      <Field label="搜索存档"><div className="admin-search">
        <input type="search" value={search} maxLength={64} placeholder="@账号、昵称、存档或剧本" onChange={event => setSearch(event.target.value)} />
        <button className="button button--secondary" type="submit" aria-label="搜索存档"><Search size={16} /></button>
      </div></Field>
      <Field label="存档状态"><select value={status} onChange={event => setFilters({ ...filters, status: event.target.value, offset: 0 })}>
        <option value="">全部状态</option><option value="unfinished">未结束</option><option value="finished">已结束</option>
      </select></Field>
      {(query || status) && <button type="button" className="text-button" onClick={() => { setSearch(''); setFilters(initial); }}>清除筛选</button>}
    </form>
    <ReadState loading={!data && loading} error={error} retry={refresh} />
    {saves && (saves.items.length === 0
      ? <EmptyState title={query || status ? '没有符合条件的存档' : '暂无账号存档'} description={query || status ? '请检查搜索内容或清除筛选。' : '注册用户进入线下说书后，存档会显示在这里。'} />
      : <ul className="usage-entries usage-saves" aria-label="账号线下说书存档">
        {saves.items.map(save => <li key={save.ownerId + '/' + save.id}>
          <span><strong className="archive-starter">{save.displayName}</strong><small>@{save.username}</small></span>
          <span><strong>{save.name}</strong><small>{save.scriptName ?? '未选剧本'} · {save.seatCount} 人</small></span>
          <span>{save.phase}<small>更新于 {time(save.updatedAt)}</small></span>
          {save.gameId && <button type="button" className="admin-table__link" onClick={() => onGame(save.gameId!)}>查看对局<ChevronRight size={14} /></button>}
        </li>)}
      </ul>)}
    <Pager index={offset / pageSize} more={!!saves && offset + pageSize < saves.total} busy={loading}
      previous={() => setFilters({ ...filters, offset: offset - pageSize })} next={() => setFilters({ ...filters, offset: offset + pageSize })} />
    {username && siteUsage}
  </section>;
}
