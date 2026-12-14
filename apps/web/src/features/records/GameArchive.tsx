import { useCallback, useEffect, useRef, useState } from 'react';
import { ChevronRight, FileClock, Star, RefreshCw } from 'lucide-react';
import type { AdminGameRecordListDto, GameRecordSummaryDto } from '@ticktale/protocol';
import { EmptyState } from '../../shared/ui/EmptyState';
import { HttpFailure } from '../../shared/network';
import { notify } from '../../shared/ui/useToast';
import { isOffset, isOption, isRecord, isString, stringFields, useViewState } from '../../shared/pageState';
import { setFavorite } from '../account/recordsTransport';
import { Pager, ReadState, SelectFilter, roster, source, status, storyteller, time } from './controls';
import { ArchiveDetail } from './ArchiveDetail';
import { games, queryString } from './transport';
import { accessDenied, useArchiveRead } from './useArchiveRead';
import '../account/records.css';

type Props = { initialGame?: string; onDebug?(id: string): void; onDenied?(): void };
const initialFilters = { roster: '', status: '', source: '', storytellerType: '', favorites: '' };
const validFilterFields = stringFields(initialFilters);
const validFilters = (value: unknown): value is typeof initialFilters => validFilterFields(value)
  && isOption(value.roster, roster) && isOption(value.status, status) && isOption(value.source, source)
  && isOption(value.storytellerType, storyteller) && ['', 'true'].includes(value.favorites);
type GamePages = NonNullable<AdminGameRecordListDto['nextCursor']>[];
const validPages = (value: unknown): value is GamePages => Array.isArray(value)
  && value.every(cursor => isRecord(cursor) && isOffset(cursor.at) && isString(cursor.gameId));
export function GameArchive({ initialGame, onDebug, onDenied }: Props) {
  const [selected, setSelected] = useViewState('games.selected', initialGame ?? '', isString, !initialGame);
  const [denied, setDenied] = useState(false);
  const revoke = useCallback(() => { setDenied(true); onDenied?.(); }, [onDenied]);
  const [filters, setFilters] = useViewState('games.filters', initialFilters, validFilters);
  const [pages, setPages] = useViewState<GamePages>('games.pages', [], validPages);
  function filter(key: keyof typeof filters, value: string) {
    setFilters(current => ({ ...current, [key]: value }));
    setPages([]);
  }
  if (denied) return <p role="alert">你暂无权限查看这些对局记录。</p>;
  if (selected) return <ArchiveDetail key={selected} gameId={selected} onDebug={onDebug} back={() => setSelected('')} onDenied={revoke} />;
  const cursor = pages.at(-1);
  const search = queryString({ ...filters, afterAt: cursor?.at, afterGameId: cursor?.gameId });
  const watchNewGames = !!onDebug && !cursor && filters.source !== 'legacy' && (!filters.status || filters.status === 'running');
  return <section className={onDebug ? 'archive-workspace' : 'records-history archive-workspace'}>
    <div className="records-toolbar">
      <div>
        <h2>{onDebug ? '对局记录' : '我的对局'}</h2>
        {onDebug && <p className="muted">按阵容、状态、来源与说书人筛选全部对局记录，查看详情与复盘。</p>}
      </div>
      {!onDebug && <div className="records-switch" role="group" aria-label="对局范围">
        <button type="button" aria-pressed={!filters.favorites} onClick={() => filter('favorites', '')}>全部对局</button>
        <button type="button" aria-pressed={!!filters.favorites} onClick={() => filter('favorites', 'true')}><Star size={15} />收藏对局</button>
      </div>}
    </div>
    <div className="archive-filters">
      <SelectFilter label="玩家阵容" value={filters.roster} options={roster} change={value => filter('roster', value)} />
      <SelectFilter label="对局状态" value={filters.status} options={status} change={value => filter('status', value)} />
      <SelectFilter label="来源" value={filters.source} options={source} change={value => filter('source', value)} />
      <SelectFilter label="说书人" value={filters.storytellerType} options={storyteller} change={value => filter('storytellerType', value)} />
    </div>
    <GamePage key={search} admin={!!onDebug} watchNewGames={watchNewGames} search={search} onDenied={revoke} open={setSelected} index={pages.length}
      previous={() => setPages(pages.slice(0, -1))} next={cursor => setPages([...pages, cursor])} />
  </section>;
}
function GamePage({ admin, watchNewGames, search, onDenied, open, index, previous, next }: {
  admin: boolean; watchNewGames: boolean; search: string; onDenied(): void; open(id: string): void; index: number; previous(): void;
  next(cursor: NonNullable<AdminGameRecordListDto['nextCursor']>): void;
}) {
  const [hasRunningGame, setHasRunningGame] = useState(false);
  const load = useCallback(() => games(admin, search), [admin, search]);
  const list = useArchiveRead(load, watchNewGames || hasRunningGame, onDenied);
  useEffect(() => { setHasRunningGame(!!list.data?.items.some(item => item.status === 'running')); }, [list.data]);
  const [writing, setWriting] = useState(false);
  const mounted = useRef(false);
  useEffect(() => { mounted.current = true; return () => { mounted.current = false; }; }, []);
  async function favorite(item: GameRecordSummaryDto) {
    setWriting(true);
    try {
      await setFavorite(item.gameId, !item.favorited);
      if (mounted.current) { notify(item.favorited ? '已取消收藏' : '已收藏对局', 'success'); list.refresh(); }
    } catch (error) {
      if (!mounted.current) return;
      if (accessDenied(error)) { onDenied(); return; }
      notify(error instanceof HttpFailure && error.code === 'favorite-limit-reached' ? '收藏已达 20 场上限，请先取消其他收藏。' : '收藏更新失败，请刷新记录后重试。', 'error');
    } finally { if (mounted.current) setWriting(false); }
  }
  return <div aria-busy={list.loading || writing}>
    <div className="archive-list-tools">
      <button aria-busy={list.loading} className="text-button refresh-button" type="button" disabled={list.loading || writing} onClick={list.refresh}><RefreshCw className={list.loading ? 'spin' : undefined} size={16} />刷新记录</button></div>
    <ReadState loading={!list.data && list.loading} error={list.error} retry={list.refresh} />
    {list.data && (!list.data.items.length ? <EmptyState icon={<FileClock size={28} />} title={search ? '没有符合条件的对局' : '还没有对局记录'}
      description={search ? '调整筛选条件后再试。' : '开局后可以在这里查看记录。'} /> : <div className="admin-table-wrap game-archive-list"><table className="admin-table">
      <thead><tr><th>对局</th><th>状态</th><th>阵容 / 说书人</th><th>来源</th><th>时间</th><th className="admin-table__actions">操作</th></tr></thead>
      <tbody>{list.data.items.map(item => {
        const personal = 'canFavorite' in item ? item as GameRecordSummaryDto : null;
        const badge = item.status === 'running' ? 'admin-badge admin-badge--active'
          : item.status === 'finished' ? 'admin-badge admin-badge--ok' : 'admin-badge admin-badge--fail';
        return <tr key={item.gameId}>
          <td><span className="admin-table__primary">{item.title ?? '未命名对局'}</span>{item.incomplete && <span className="admin-table__muted"> · 不完整</span>}</td>
          <td className="admin-table__nowrap"><span className={badge}>{status[item.status]}</span></td>
          <td className="admin-table__nowrap">{roster[item.roster]}<span className="admin-table__muted"> · {storyteller[item.storytellerType]}说书人</span></td>
          <td className="admin-table__nowrap admin-table__muted">{source[item.source]}</td>
          <td className="admin-table__nowrap admin-table__muted">{item.startedAt !== null ? time(item.startedAt) : time(item.endedAt)}</td>
          <td className="admin-table__actions">
            {personal && (personal.canFavorite || personal.favorited) && <button type="button" className="record-favorite icon-button"
              aria-label={(personal.favorited ? '取消收藏' : '收藏') + '对局 ' + item.gameId} aria-pressed={personal.favorited}
              disabled={writing || list.loading || !!list.error} onClick={() => void favorite(personal)}><Star size={15} fill={personal.favorited ? 'currentColor' : 'none'} /></button>}
            <button type="button" className="admin-table__link" aria-label={'查看对局 ' + (item.title ?? item.gameId) + ' 详情'} onClick={() => open(item.gameId)}>详情<ChevronRight size={14} /></button>
          </td>
        </tr>;
      })}</tbody>
    </table></div>)}
    <Pager index={index} more={!!list.data?.nextCursor} busy={list.loading || writing} previous={previous}
      next={() => { if (list.data?.nextCursor) next(list.data.nextCursor); }} />
  </div>;
}
