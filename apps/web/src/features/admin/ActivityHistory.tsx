import { useState } from 'react';
import { ArrowLeft, ChevronRight, RefreshCw, Search } from 'lucide-react';
import { ROOM_CODE_SOURCE } from '@ticktale/core';
import { ArchiveDetail } from '../records/ArchiveDetail';
import { ReadState } from '../records/controls';
import { EmptyState } from '../../shared/ui/EmptyState';
import { ActivityPager, Actor, GuestLinks, RoomLink } from './ActivityLinks';
import {
  beijingTime, gameStates, modes, periods, useActivity, type Activity, type Destination,
  type Explore, type HistoryFilter,
} from './activity';

const titles = { spaces: '房间历史', games: '关联对局', events: '操作记录', detail: '对局详情' };
const guestViews = { spaces: '房间与线下说书', games: '关联对局', events: '相关操作' } as const;

type Page = { target: Destination; offset: number };
// 进入另一条关联记录时保留来源的条件与页码，返回时重新读取管理员可见的数据。
export function ActivityHistory({ initial, source, onBack, onDenied, onDebug }: {
  initial: Destination; source: string; onBack(): void; onDenied(): void; onDebug(id: string): void;
}) {
  const [pages, setPages] = useState<Page[]>([{ target: initial, offset: 0 }]);
  const { target, offset } = pages.at(-1)!;
  const previous = pages.at(-2);
  const backLabel = '返回' + (previous ? titles[previous.target.view] : source);
  const back = () => previous ? setPages(pages.slice(0, -1)) : onBack();
  const explore: Explore = target => setPages([...pages, { target, offset: 0 }]);
  const replace = (target: Destination, offset = 0) => setPages([...pages.slice(0, -1), { target, offset }]);
  const paginate = (next: number) => replace(target, next);
  if (target.view === 'detail') return <ArchiveDetail key={target.gameId} gameId={target.gameId} back={back} backLabel={backLabel}
    onDebug={onDebug} onDenied={onDenied} explore={explore} />;
  return <section className="activity-history" key={pages.length}>
    <button type="button" className="back-link" autoFocus onClick={back}><ArrowLeft size={16} />{backLabel}</button>
    <HistoryPage filter={target} offset={offset} change={replace} paginate={paginate} explore={explore} onDenied={onDenied} />
  </section>;
}

function FilterBar({ filter, change }: { filter: HistoryFilter; change(next: HistoryFilter): void }) {
  const { view, code, roomId, mode, period, status, guestsOnly } = filter;
  const [room, setRoom] = useState(roomId ?? '');
  const games = view === 'games';
  return <>
    {code && <div className="usage-sections" role="group" aria-label="游客关联记录">
      {(Object.keys(guestViews) as (keyof typeof guestViews)[]).map(key => <button type="button" key={key} aria-pressed={view === key}
        onClick={() => change({ view: key, code })}>{guestViews[key]}</button>)}
    </div>}
    {view !== 'events' && <form className="activity-filters" onSubmit={event => {
      event.preventDefault();
      change({ ...filter, roomId: room.trim().replace(/^#/, '') || undefined });
    }}>
      {!(games && roomId) && <select aria-label="记录模式" value={mode ?? ''} onChange={event => {
        const next = event.target.value as HistoryFilter['mode'];
        if (next === 'live-storytelling') setRoom('');
        change({ ...filter, mode: next || undefined, roomId: next === 'live-storytelling' ? undefined : roomId });
      }}>
        <option value="">全部模式</option>
        {Object.entries(modes).map(([key, name]) => <option key={key} value={key}>{name}</option>)}
      </select>}
      <select aria-label={games ? '开局日期' : '记录日期'} value={period ?? ''}
        onChange={event => change({ ...filter, period: event.target.value as HistoryFilter['period'] || undefined })}>
        <option value="">全部日期</option>
        {Object.entries(periods).map(([key, name]) => <option key={key} value={key}>{name}</option>)}
      </select>
      {games ? <select aria-label="对局状态" value={status ?? ''}
        onChange={event => change({ ...filter, status: event.target.value as HistoryFilter['status'] || undefined })}>
        <option value="">全部状态</option>
        {Object.entries(gameStates).map(([key, name]) => <option key={key} value={key}>{name}</option>)}
      </select> : !code && <>
        {mode !== 'live-storytelling' && <div className="admin-search">
          <input aria-label="历史房号" type="search" inputMode="numeric" value={room} pattern={'#?' + ROOM_CODE_SOURCE}
            placeholder="六位房号" maxLength={7} onChange={event => setRoom(event.target.value)} />
          <button type="submit" className="button button--secondary" aria-label="搜索历史房号"><Search size={16} /></button>
        </div>}
        <label><input type="checkbox" checked={guestsOnly === 'true'} onChange={e => change({ ...filter,
          guestsOnly: e.target.checked ? 'true' : undefined })} />只看有游客的记录</label>
      </>}
      {(mode || period || roomId || status || guestsOnly) && <button type="button" className="text-button"
        onClick={() => { setRoom(''); change({ view, code }); }}>清除筛选</button>}
    </form>}
  </>;
}

function RelatedRows({ items, filter, explore }: { items: Activity[]; filter: HistoryFilter; explore: Explore }) {
  const games = filter.view === 'games';
  const actions = filter.view === 'events';
  if (!items.length) return <EmptyState title={games ? '没有符合条件的游客对局' : '暂无匹配的房间或说书记录'}
    description={games ? '可调整开局日期或对局状态。' : '操作记录保留 90 天。早期对局可能只有摘要。'} />;
  return <ul className="activity-rows" aria-label={titles[filter.view]}>
    {items.map(row => {
      const codes = actions ? [] : row.codes.filter(code => code !== filter.code && code !== row.actor);
      return <li key={actions ? row.id : row.spaceId ?? row.gameId ?? row.id}>
        <div>
          <strong className={row.kind === 'failed' ? 'activity-failure' : undefined}>{actions ? row.label : row.title || '未命名'}</strong>
          {actions ? <small>{row.actor && <Actor item={row} explore={explore} />}{filter.code && (row.actor ? ' · ' : '') + row.title}</small> : <small>{row.roomId && row.roomId !== filter.roomId
            ? <RoomLink roomId={row.roomId} explore={explore} />
            : row.roomId ? '房号 #' + row.roomId : (row.codes.length ? '游客' : '账号') + modes[row.mode]} · {row.seatCount} 席</small>}
          {codes.length > 0 && <GuestLinks codes={codes} explore={explore} />}
        </div>
        <div><span>{row.phase}</span>
          {!actions && <small className={row.kind === 'failed' ? 'activity-failure' : undefined}>
            {row.actor && <><Actor item={row} explore={explore} /> · </>}{row.label}
          </small>}
          <small>{games ? '开局' : '记录于'} <time>{beijingTime(row.at)}</time></small>
        </div>
        <div className="activity-links">
          {row.spaceId && !filter.spaceId && <button type="button" className="admin-table__link"
            onClick={() => explore({ view: 'events', spaceId: row.spaceId! })}>操作记录</button>}
          {row.gameId && <button type="button" className="admin-table__link"
            onClick={() => explore({ view: 'detail', gameId: row.gameId! })}>查看对局<ChevronRight size={14} /></button>}
        </div>
      </li>;
    })}
  </ul>;
}

function HistoryPage({ filter, offset, change, paginate, explore, onDenied }: {
  filter: HistoryFilter; offset: number; change(next: HistoryFilter): void; paginate(offset: number): void;
  explore: Explore; onDenied(): void;
}) {
  const { data, loading, error, refresh } = useActivity(filter, offset, false, onDenied);
  const { view, code, spaceId, roomId } = filter;
  const first = data?.items[0];
  const codes = spaceId ? [...new Set(data?.items.flatMap(item => item.codes))] : [];
  const heading = code ? '游客 #' + code : view === 'games' ? (roomId ? '房号 #' + roomId + ' · ' : '') + '含游客的对局'
    : spaceId ? first?.title || '操作记录' : roomId ? '房号 #' + roomId + ' 历史' : '房间与线下说书历史';
  const note = view === 'games' ? (roomId ? '涵盖该房号历次建房。' : '') + '按发牌成功的时间倒序排列，含只有摘要的早期对局。'
    : view === 'spaces' ? '每次建房或线下重新准备单独列出，显示符合筛选条件的最后一条记录。'
    : code ? '含该编号在房间或说书过程中关联的记录，也可能由其他人操作。' : '仅显示本次建房或线下准备后的记录。';
  return <div aria-busy={loading}>
    <div className="records-toolbar">
      <div><h2>{heading}</h2><p>{note}</p></div>
      <button type="button" className="text-button refresh-button" disabled={loading} onClick={refresh}>
        <RefreshCw size={16} className={loading ? 'spin' : undefined} />刷新记录
      </button>
    </div>
    {!spaceId && <FilterBar filter={filter} change={change} />}
    {roomId && view === 'spaces' && <button className="text-button" type="button"
      onClick={() => explore({ view: 'games', roomId })}>同房号的游客对局<ChevronRight size={15} /></button>}
    {spaceId && first && <div className="activity-links">
      {first.roomId ? <RoomLink roomId={first.roomId} explore={explore} /> : (codes.length ? '游客' : '账号') + modes[first.mode]}
      <GuestLinks codes={codes} explore={explore} />
    </div>}
    <p className="records-note">北京时间 · 最新在前{view !== 'games' && ' · 保留 90 天'}
      {data?.total != null && ' · 共 ' + data.total + ' 条'}</p>
    <ReadState loading={!data && loading} error={error} retry={refresh} />
    {data && <RelatedRows items={data.items} filter={filter} explore={explore} />}
    <ActivityPager offset={offset} more={!!data?.more} loading={loading} change={paginate} />
  </div>;
}
