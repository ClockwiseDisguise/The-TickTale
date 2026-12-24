import { useCallback, useEffect, useState } from 'react';
import { ArrowLeft, ChevronRight, RefreshCw, Search } from 'lucide-react';
import { adminUsageResponseSchema, type AdminUsageQuery } from '@ticktale/protocol';
import { http } from '../../shared/network';
import { EmptyState } from '../../shared/ui/EmptyState';
import { Field } from '../../shared/ui/Field';
import { Pager, ReadState } from '../records/controls';
import { beijingTime } from './activity';
import { queryString } from '../records/transport';
import { useArchiveRead } from '../records/useArchiveRead';
import './mode-usage.css';

const initial = { query: '', status: '', offset: 0 };
const pageSize = 20;
export function AccountStorySaves({ username, onBack, onGame, onDenied }: {
  username: string; onBack(): void; onGame(id: string): void; onDenied(): void;
}) {
  const [filters, setFilters] = useState({ ...initial, query: '@' + username });
  const [search, setSearch] = useState(filters.query);
  const { query, status, offset } = filters;
  const load = useCallback(async () => {
    const input: AdminUsageQuery = { query, status: status === 'finished' || status === 'unfinished' ? status : undefined,
      offset, limit: pageSize };
    return adminUsageResponseSchema.parse(await http('/admin/usage' + queryString(input))).saves;
  }, [query, status, offset]);
  const { data: saves, loading, error, refresh } = useArchiveRead(load, false, onDenied);
  useEffect(() => {
    if (saves && offset && offset >= saves.total) setFilters(current => ({ ...current, offset: 0 }));
  }, [saves, offset, setFilters]);
  return <section className="mode-usage" aria-busy={loading}>
    <div className="records-toolbar">
      <button type="button" className="back-link" onClick={onBack}><ArrowLeft size={16} />返回账号管理</button>
      <button className="text-button refresh-button" type="button" disabled={loading} onClick={refresh}>
        <RefreshCw size={16} className={loading ? 'spin' : undefined} />刷新存档
      </button>
    </div>
    <ReadState loading={!saves && loading} error={error} retry={refresh} />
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
    {saves && (saves.items.length === 0
      ? <EmptyState title={query || status ? '没有符合条件的存档' : '暂无账号存档'} description={query || status ? '请检查搜索内容或清除筛选。' : '注册用户进入线下说书后，存档会显示在这里。'} />
      : <ul className="usage-entries usage-saves" aria-label="账号线下说书存档">
        {saves.items.map(save => <li key={save.ownerId + '/' + save.id}>
          <span><strong className="archive-starter">{save.displayName}</strong><small>@{save.username}</small></span>
          <span><strong>{save.name}</strong><small>{save.scriptName ?? '未选剧本'} · {save.seatCount} 席</small></span>
          <span>{save.phase}<small>更新于 {beijingTime(save.updatedAt)}（北京）</small></span>
          {save.gameId && <button type="button" className="admin-table__link" onClick={() => onGame(save.gameId!)}>查看对局<ChevronRight size={14} /></button>}
        </li>)}
      </ul>)}
    <Pager index={offset / pageSize} more={!!saves && offset + pageSize < saves.total} busy={loading}
      previous={() => setFilters({ ...filters, offset: offset - pageSize })} next={() => setFilters({ ...filters, offset: offset + pageSize })} />
  </section>;
}
