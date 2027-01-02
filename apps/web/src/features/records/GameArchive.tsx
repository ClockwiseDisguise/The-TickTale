import { useCopy, getCopy } from '../../shared/i18n';
import { compactViewportQuery, useViewportMatch } from '../../shared/useViewportMatch';
import { MotionTabs } from '../../shared/motion';
import { Modal } from '../../shared/ui/Modal';
import { useCallback, useEffect, useRef, useState, type ReactNode } from 'react';
import { ArrowLeft, ChevronRight, FileClock, Star, SlidersHorizontal, RefreshCw, Search } from 'lucide-react';
import type { AdminGameRecordListDto, GameRecordSummaryDto } from '@ticktale/protocol';
import { EmptyState } from '../../shared/ui/EmptyState';
import { HttpFailure } from '../../shared/network';
import { notify } from '../../shared/ui/useToast';
import { isOffset, isOption, isRecord, isString, stringFields, useViewState } from '../../shared/pageState';
import { setFavorite } from '../account/recordsTransport';
import { Pager, ReadState, SelectFilter, StarterName, gameSource, identity, roomReuseNote, roster, rosterLabel, source, sourceOptions, status, storyteller, time } from './controls';
import { ArchiveFilters, activeCriteria, criteriaError, emptyCriteria, validCriteria, type Criteria } from './ArchiveFilters';
import { ActivityChart, GameDepth, GameTimes } from './ArchiveInsights';
import { ArchiveDetail } from './ArchiveDetail';
import { beijingTime, gameStates, interruptionLabel, interruptionLabels, modes, periods, type GameFilter } from '../admin/activity';
import { games, queryString } from './transport';
import { accessDenied, useArchiveRead } from './useArchiveRead';
import '../account/records.css';

type Props = { initialGame?: string; onDebug?(id: string): void; onDenied?(): void };
const initialFilters = { roster: '', status: '', source: '', storytellerType: '', favorites: '', identity: '' };
const adminStates = { ...gameStates, ...interruptionLabels };
const validFilterFields = stringFields(initialFilters);
const validFilters = (value: unknown): value is typeof initialFilters => validFilterFields(value)
  && isOption(value.roster, roster) && isOption(value.status, adminStates) && isOption(value.source, sourceOptions)
  && isOption(value.storytellerType, storyteller) && isOption(value.identity, identity) && ['', 'true'].includes(value.favorites);
type GamePages = NonNullable<AdminGameRecordListDto['nextCursor']>[];
const validPages = (value: unknown): value is GamePages => Array.isArray(value)
  && value.every(cursor => isRecord(cursor) && isOffset(cursor.at) && isString(cursor.gameId));

type Filters = typeof initialFilters;
function FiltersForm({ value, change, children, admin, extra }: {
  admin: boolean; value: Filters; change(key: keyof Filters, next: string): void; children?: ReactNode; extra?: ReactNode;
}) {
  const { t } = useCopy();
  return <div className="archive-filters">
      {children}
      <SelectFilter label={t('类型')} value={value.source} options={sourceOptions} change={value => change('source', value)} />
      {admin && <SelectFilter label={t('参与身份')} value={value.identity} options={identity} change={value => change('identity', value)} />}
      <SelectFilter label={t('对局状态')} value={value.status} options={admin ? adminStates : status} change={value => change('status', value)} />
      <SelectFilter label={t('玩家阵容')} value={value.roster} options={roster} change={value => change('roster', value)} />
      <SelectFilter label={t('说书人')} value={value.storytellerType} options={storyteller} change={value => change('storytellerType', value)} />
      {extra}
    </div>;
}

function FilterDialog({ value, criteria, apply, close, admin }: {
  admin: boolean; value: Filters; criteria: Criteria; apply(next: Filters, criteria: Criteria): void; close(): void;
}) {
  const { t } = useCopy();
  const [draft, setDraft] = useState(value);
  const [extra, setExtra] = useState(criteria);
  return <Modal title={t('筛选对局')} onClose={close} footer={<>
    <button className="text-button" type="button" onClick={() => { setDraft({ ...initialFilters, favorites: value.favorites }); setExtra(emptyCriteria); }}>{t('重置')}</button>
    <button className="button button--primary" type="button" disabled={admin && !!criteriaError(extra)}
      onClick={() => { apply(draft, extra); close(); }}>{t('查看结果')}</button>
  </>}>
    <FiltersForm admin={admin} value={draft} change={(key, next) => setDraft(current => ({ ...current, [key]: next }))}
      extra={admin && <ArchiveFilters value={extra} change={setExtra} />} />
  </Modal>;
}

function optionName(options: Record<string, string>, value: string) { return options[value]; }

function archiveTitle(game: AdminGameRecordListDto['items'][number]) {
  if (game.source === 'live-storytelling' && game.scriptName && (!game.title || game.title === source[game.source])) {
    return game.scriptName;
  }
  return game.title || getCopy().t('未命名对局');
}

function guestLabel(game: AdminGameRecordListDto['items'][number]) {
  if (!game.guest) return null;
  return (game.guest.identity === 'mixed' ? '混合局' : '纯游客') + (game.seatCount ? ' · ' + game.seatCount + ' 席' : '');
}

function shortTime(at: number | null) {
  const formatted = time(at);
  return at !== null && new Date(at).getFullYear() === new Date().getFullYear() ? formatted.slice(5) : formatted;
}

export function GameArchive({ initialGame, onDebug, onDenied }: Props) {
  const { t } = useCopy();
  const compact = useViewportMatch(compactViewportQuery);
  const [filtering, setFiltering] = useState(false);
  const [selected, setSelected] = useViewState('games.selected', initialGame ?? '', isString, !initialGame);
  const [denied, setDenied] = useState(false);
  const revoke = useCallback(() => { setDenied(true); onDenied?.(); }, [onDenied]);
  const [filters, setFilters] = useViewState('games.filters', initialFilters, validFilters);
  const [criteria, setCriteria] = useViewState('games.criteria', emptyCriteria, validCriteria, !!onDebug);
  const [draft, setDraft] = useState(criteria);
  const [query, setQuery] = useViewState('games.query', '', (value): value is string => isString(value) && value.length <= 64);
  const [searchText, setSearchText] = useState(query);
  const [pages, setPages] = useViewState<GamePages>('games.pages', [], validPages);
  function filter(key: keyof typeof filters, value: string) {
    setFilters(current => ({ ...current, [key]: value }));
    setPages([]);
  }
  const active = [optionName(roster, filters.roster), optionName(onDebug ? adminStates : status, filters.status), optionName(source, filters.source), optionName(identity, filters.identity),
    filters.storytellerType && optionName(storyteller, filters.storytellerType) + '说书人', ...activeCriteria(criteria)].filter(Boolean);
  function apply(next: Filters, extra: Criteria) {
    setFilters(next);
    setDraft(extra);
    setCriteria(extra);
    setPages([]);
  }
  if (denied) return <p role="alert">{t('你暂无权限查看这些对局记录。')}</p>;
  if (selected) return <ArchiveDetail key={selected} gameId={selected} onDebug={onDebug} back={() => setSelected('')} onDenied={revoke} />;
  const cursor = pages.at(-1);
  const byReason = Object.hasOwn(interruptionLabels, filters.status);
  const search = queryString({ ...filters, ...(onDebug && criteria), status: byReason ? 'interrupted' : filters.status,
    interruptionReason: onDebug && byReason ? filters.status : undefined, identity: onDebug ? filters.identity : undefined,
    query: onDebug ? query : undefined, afterAt: cursor?.at, afterGameId: cursor?.gameId });
  function reset() {
    setSearchText(''); setQuery('');
    apply({ ...initialFilters, favorites: filters.favorites }, emptyCriteria);
  }
  const searchForm = onDebug && <form className="admin-search archive-search" onSubmit={event => {
    event.preventDefault(); setQuery(searchText.trim().replace(/^#(?=[\da-f]+$)/i, '')); setPages([]);
  }}>
    <input id="archive-search" aria-label={t('搜索对局')} type="search" maxLength={64} placeholder={t('游客编号、房号或开局人')} title={t('按对局编号、游客编号、房号、剧本、局名、开局人或 @账号 搜索')}
      value={searchText} onChange={event => setSearchText(event.target.value)} />
    <button type="submit" className="button button--secondary" aria-label={t('搜索对局')}><Search size={16} /></button>
  </form>;
  const watchNewGames = !!onDebug && !cursor && (!filters.status || filters.status === 'running');
  return <section className={onDebug ? 'archive-workspace admin-archive-list' : 'records-history archive-workspace'}>
    {!compact && <><div className="records-toolbar">
      <div>
        <h2>{onDebug ? t('对局记录') : t('我的对局')}</h2>
      </div>
      {onDebug && (query || active.length > 0 || criteriaError(draft)) && <button type="button" className="text-button" onClick={reset}>{t('清除筛选')}</button>}
      {!onDebug && <div className="records-switch" role="group" aria-label={t('对局范围')}>
        <button type="button" aria-pressed={!filters.favorites} onClick={() => filter('favorites', '')}>{t('全部对局')}</button>
        <button type="button" aria-pressed={!!filters.favorites} onClick={() => filter('favorites', 'true')}><Star size={15} />{t('收藏对局')}</button>
      </div>}
    </div>
    <FiltersForm admin={!!onDebug} value={filters} change={filter} extra={onDebug && <ArchiveFilters value={draft} change={next => {
      if (criteriaError(next)) setDraft(next);
      else apply(filters, next);
    }} />}>
      {onDebug && <div className="field"><label className="field__label" htmlFor="archive-search">{t('搜索对局')}</label>{searchForm}</div>}
    </FiltersForm>
    </>}
    {compact && <div className="archive-compact-tools">
      {searchForm}
      {!onDebug && <MotionTabs label={t('对局范围')} activeKey={filters.favorites} className="archive-tabs">
        <button type="button" role="tab" aria-selected={!filters.favorites} onClick={() => filter('favorites', '')}>{t('全部')}</button>
        <button type="button" role="tab" aria-selected={!!filters.favorites} onClick={() => filter('favorites', 'true')}><Star size={14} />{t('收藏')}</button>
      </MotionTabs>}
      <button type="button" className="text-button" aria-haspopup="dialog" onClick={() => setFiltering(true)}>
        <SlidersHorizontal size={16} />{t('筛选')}{active.length ? ' ' + active.length : ''}
      </button>
    </div>}
    {compact && (active.length > 0 || !!query) && <div className="archive-active">{[query, ...active].filter(Boolean).join(' · ')}
      <button type="button" className="text-button" onClick={reset}>{t('清除')}</button>
    </div>}
    {compact && filtering && <FilterDialog admin={!!onDebug} value={filters} criteria={draft} apply={apply} close={() => setFiltering(false)} />}
    <GamePage key={search} admin={!!onDebug} watchNewGames={watchNewGames} search={search} onDenied={revoke} open={setSelected} index={pages.length}
      previous={() => setPages(pages.slice(0, -1))} next={cursor => setPages([...pages, cursor])} />
  </section>;
}
export function FilteredGames({ filter, onBack, onDebug, onDenied }: {
  filter: GameFilter; onBack(): void; onDebug(id: string): void; onDenied(): void;
}) {
  const [pages, setPages] = useState<GamePages>([]);
  const [selected, setSelected] = useState('');
  if (selected) return <ArchiveDetail gameId={selected} onDebug={onDebug} back={() => setSelected('')} onDenied={onDenied} />;
  const { mode, period, status, roomId, interruptionReason, analytics } = filter;
  const cursor = pages.at(-1);
  const params = analytics ?? { source: mode, period, status, roomId, interruptionReason, identity: period ? 'with-guests' : undefined };
  const search = queryString({ ...params, ...(cursor && { afterAt: cursor.at, afterGameId: cursor.gameId }) });
  const title = filter.title ?? (roomId ? '房号 #' + roomId + ' 的对局' : mode
    ? [period && periods[period], '游客' + modes[mode], interruptionReason ? interruptionLabels[interruptionReason]
      : status ? gameStates[status] : '开局总数'].filter(Boolean).join(' · ') : '对局明细');
  return <section className="archive-workspace admin-archive-list">
    <button className="back-link" type="button" onClick={onBack}><ArrowLeft size={16} />{roomId && !analytics ? '返回房间管理' : '返回数据中心'}</button>
    <div className="records-toolbar"><div><h2>{title}</h2>{params.roomId && <p>{roomReuseNote}</p>}</div></div>
    <GamePage key={search} admin watchNewGames={!cursor && (!params.status || params.status === 'running')} search={search}
      onDenied={onDenied} open={setSelected} index={pages.length} previous={() => setPages(pages.slice(0, -1))}
      next={next => setPages([...pages, next])} />
  </section>;
}

function GamePage({ admin, watchNewGames, search, onDenied, open, index, previous, next }: {
  admin: boolean; watchNewGames: boolean; search: string; onDenied(): void; open(id: string): void; index: number; previous(): void;
  next(cursor: NonNullable<AdminGameRecordListDto['nextCursor']>): void;
}) {
  const { t } = useCopy();
  const compact = useViewportMatch(compactViewportQuery);
  const displayTime = admin ? beijingTime : time;
  const states = admin ? gameStates : status;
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
  function favoriteButton(personal: GameRecordSummaryDto | null) {
    return personal && (personal.canFavorite || personal.favorited) && <button type="button" className="record-favorite icon-button"
      aria-label={(personal.favorited ? t('取消收藏') : t('收藏')) + '对局 ' + (personal.title || t('未命名对局')) + ' ' + time(personal.startedAt ?? personal.endedAt)} aria-pressed={personal.favorited}
      disabled={writing || list.loading || !!list.error} onClick={() => void favorite(personal)}><Star size={15} fill={personal.favorited ? 'currentColor' : 'none'} /></button>;
  }
  return <div className="archive-results" aria-busy={list.loading || writing}>
    <div className="archive-list-tools">
      <button aria-busy={list.loading} className="text-button refresh-button" aria-label={t('刷新记录')} type="button" disabled={list.loading || writing} onClick={list.refresh}><RefreshCw className={list.loading ? 'spin' : undefined} size={16} />{!compact && '刷新记录'}</button></div>
    <ReadState loading={!list.data && list.loading} error={list.error} retry={list.refresh} />
    {list.data && (!list.data.items.length ? <EmptyState icon={<FileClock size={28} />} title={search ? t('没有符合条件的对局') : t('还没有对局记录')}
      description={search ? t('调整筛选条件后再试。') : t('开局后可以在这里查看记录。')} /> : compact ? <ul className="archive-rows">
      {list.data.items.map(item => {
        const personal = 'canFavorite' in item ? item as GameRecordSummaryDto : null;
        const guest = guestLabel(item);
        const at = item.startedAt ?? item.endedAt;
        return <li key={item.gameId}>
          <button type="button" className="archive-row" onClick={() => open(item.gameId)}>
            <strong>{archiveTitle(item)}</strong>
            <span className={`archive-state archive-state--${item.status}`}>{states[item.status]}
              {admin && item.status === 'interrupted' && ' · ' + interruptionLabel(item)}</span>
            {admin && <span className="archive-byline">{t('开局人')} <StarterName game={item} /></span>}
            {guest ? <span className="archive-source archive-guest-source">
              <span>{item.source === 'room' && item.roomId ? '联机 #' + item.roomId : source[item.source]}</span>
              <span>{guest}</span>
            </span> : <span className="archive-source">{item.incomplete && '不完整 · '}{admin
              ? gameSource(item) || rosterLabel(item) + ' · ' + storyteller[item.storytellerType] + '说书人'
              : source[item.source] + ' · ' + storyteller[item.storytellerType] + '说书人'}</span>}
            {admin ? <>
              <GameDepth game={item} />
              <span className="archive-row-activity"><ActivityChart game={item} /><GameTimes game={item} /></span>
            </> : <time title={displayTime(at)}>{shortTime(at)}</time>}
          </button>
          {favoriteButton(personal) || <ChevronRight size={15} aria-hidden="true" />}
        </li>;
      })}
    </ul> : admin ? <AdminGames items={list.data.items} open={open} /> : <div className="admin-table-wrap game-archive-list"><table className="admin-table" aria-label={t('对局列表')}>
      <thead><tr><th>{t('对局')}</th><th>{t('状态')}</th><th>{t('阵容 / 说书人')}</th><th>{t('类型')}</th><th>{t('时间')}</th><th className="admin-table__actions">{t('操作')}</th></tr></thead>
      <tbody>{list.data.items.map(item => {
        const personal = 'canFavorite' in item ? item as GameRecordSummaryDto : null;
        return <tr key={item.gameId}>
          <td><span className="admin-table__primary">{archiveTitle(item)}</span>
            {item.incomplete && <span className="admin-table__muted"> · 不完整</span>}</td>
          <td className="admin-table__nowrap"><StateBadge game={item} admin={false} /></td>
          <td className="admin-table__nowrap">{rosterLabel(item)}<span className="admin-table__muted"> · {storyteller[item.storytellerType]}{t('说书人')}</span></td>
          <td className="admin-table__nowrap admin-table__muted">{source[item.source]}</td>
          <td className="admin-table__nowrap admin-table__muted">{displayTime(item.startedAt ?? item.endedAt)}</td>
          <td className="admin-table__actions">
            {favoriteButton(personal)}
            <button type="button" className="admin-table__link" aria-label={'查看对局 ' + (archiveTitle(item)) + ' ' + displayTime(item.startedAt ?? item.endedAt) + ' 详情'} onClick={() => open(item.gameId)}>{t('详情')}<ChevronRight size={14} /></button>
          </td>
        </tr>;
      })}</tbody>
    </table></div>)}
    <Pager index={index} more={!!list.data?.nextCursor} busy={list.loading || writing} previous={previous}
      next={() => { if (list.data?.nextCursor) next(list.data.nextCursor); }} />
  </div>;
}

type Summary = AdminGameRecordListDto['items'][number];

function StateBadge({ game, admin }: { game: Summary; admin: boolean }) {
  const tone = game.status === 'running' ? 'active' : game.status === 'finished' ? 'ok' : 'fail';
  return <span className={'admin-badge admin-badge--' + tone}>{(admin ? gameStates : status)[game.status]}</span>;
}

function AdminGames({ items, open }: { items: Summary[]; open(id: string): void }) {
  return <div className="admin-table-wrap game-archive-list"><table className="admin-table" aria-label="对局列表">
    <thead><tr><th>对局 / 状态</th><th>开局人</th><th>类型</th><th>进度</th><th>有效操作 · 每格 5 分钟</th><th>时间（北京时间）</th><th className="admin-table__actions">操作</th></tr></thead>
    <tbody>{items.map(game => {
      const title = archiveTitle(game);
      const guest = guestLabel(game);
      const defaultTitle = game.source !== 'room' && title === source[game.source];
      return <tr key={game.gameId}>
        <td>{defaultTitle ? <span className="admin-table__muted">未命名</span> : <span className="admin-table__primary">{title}</span>}
          {game.incomplete && <span className="admin-table__muted"> · 不完整</span>}
          {game.source === 'room' && game.roomId && <small>#{game.roomId}</small>}
          <small><StateBadge game={game} admin /> {interruptionLabel(game)}</small></td>
        <td><StarterName game={game} /><small>{rosterLabel(game)} · {storyteller[game.storytellerType]}说书人</small></td>
        <td>{source[game.source]}{guest && <small>{guest}</small>}</td>
        <td><GameDepth game={game} /></td>
        <td><ActivityChart game={game} /></td>
        <td><GameTimes game={game} /></td>
        <td className="admin-table__actions"><button type="button" className="admin-table__link"
          aria-label={'查看对局 ' + title + ' ' + beijingTime(game.startedAt) + ' 详情'}
          onClick={() => open(game.gameId)}>详情<ChevronRight size={14} /></button></td>
      </tr>;
    })}</tbody>
  </table></div>;
}
