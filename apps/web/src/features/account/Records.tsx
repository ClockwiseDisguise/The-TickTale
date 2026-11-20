import { useEffect, useRef, useState } from 'react';
import { ChevronRight, FileClock, LoaderCircle, Star, Trophy } from 'lucide-react';
import type { JournalEntry } from '@ticktale/core';
import type { GameDetailDto, GameStatsCountDto } from '@ticktale/protocol';
import { EmptyState } from '../../shared/ui/EmptyState';
import { Modal } from '../../shared/ui/Modal';
import { HttpFailure } from '../../shared/network';
import { ROLES } from '../../shared/roles/catalog';
import { RoleIcon } from '../../shared/roles/RoleIcon';
import { JournalList } from '../game/journal/JournalList';
import type { Seat } from '../game/model';
import { loadGameDetail, loadGameJournal, loadHistory, loadStats, setFavorite } from './recordsTransport';
import './records.css';

type Resource<T> = { accountId: string } & ({ status: 'loading' } | { status: 'ready'; data: T; refreshing: boolean; error?: unknown } | { status: 'error'; error: unknown });
function useRecords<T>(accountId: string, loader: (id: string) => Promise<T>) {
  const [snapshot, setState] = useState<Resource<T>>({ accountId, status: 'loading' });
  const [revision, setRevision] = useState(0);
  const requesting = useRef(true);
  useEffect(() => {
    let active = true;
    requesting.current = true;
    setState(current => current.accountId === accountId && current.status === 'ready'
      ? { accountId, status: 'ready', data: current.data, refreshing: true }
      : { accountId, status: 'loading' });
    void loader(accountId).then(data => {
      if (!active) return;
      requesting.current = false;
      setState({ accountId, status: 'ready', data, refreshing: false });
    }, error => {
      if (!active) return;
      requesting.current = false;
      const unavailable = error instanceof HttpFailure && (error.status === 403 || error.status === 404);
      setState(current => !unavailable && current.accountId === accountId && current.status === 'ready'
        ? { accountId, status: 'ready', data: current.data, refreshing: false, error }
        : { accountId, status: 'error', error });
    });
    return () => { active = false; };
  }, [accountId, loader, revision]);
  // A changed account must never render the previous account's retained records.
  const state: Resource<T> = snapshot.accountId === accountId ? snapshot : { accountId, status: 'loading' };
  return { state, reload: () => {
    if (requesting.current) return;
    requesting.current = true;
    setState(current => current.accountId === accountId && current.status === 'ready'
      ? { accountId, status: 'ready', data: current.data, refreshing: true }
      : { accountId, status: 'loading' });
    setRevision(value => value + 1);
  } };
}
function RecordError({ error, retry }: { error: unknown; retry(): void }) {
  const hidden = error instanceof HttpFailure && error.status === 403;
  const missing = error instanceof HttpFailure && error.status === 404;
  return <div className="records-message" role="alert"><p>{hidden ? '该玩家未向你公开对局记录与统计' : missing ? '该玩家账号不存在或已停用' : '暂时无法读取战绩，请稍后重试。'}</p>
    <button type="button" className="button button--secondary" onClick={retry}>重新加载</button></div>;
}
const roleOf = (id: string) => ROLES.find(role => role.id.toLowerCase() === id.replaceAll('-', '').toLowerCase());
const roleName = (id: string) => roleOf(id)?.name ?? id;
const date = (time: number) => new Intl.DateTimeFormat('zh-CN', { year: 'numeric', month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit' }).format(time);
const rate = ({ games, wins }: GameStatsCountDto) => games ? `${Number((wins / games * 100).toFixed(1))}%` : '—';

export function GameHistory({ accountId, own = false }: { accountId: string; own?: boolean }) {
  const { state, reload } = useRecords(accountId, loadHistory);
  const [favorites, setFavorites] = useState(false);
  const [pending, setPending] = useState<string | null>(null);
  const [detailGame, setDetailGame] = useState<string | null>(null);
  const [feedback, setFeedback] = useState<{ text: string; error: boolean } | null>(null);
  const writing = useRef(false);
  const mounted = useRef(false);
  useEffect(() => { mounted.current = true; return () => { mounted.current = false; }; }, []);
  async function favorite(gameId: string, next: boolean) {
    if (!own || writing.current || state.status !== 'ready' || state.refreshing || state.error !== undefined) return;
    writing.current = true; setPending(gameId); setFeedback(null);
    try {
      await setFavorite(gameId, next);
      if (mounted.current) { setFeedback({ text: next ? '已收藏对局' : '已取消收藏', error: false }); reload(); }
    } catch (error) {
      if (mounted.current) setFeedback({ text: error instanceof HttpFailure && error.code === 'favorite-limit-reached' ? '收藏已达 20 场上限，请先取消其他收藏。' : '收藏更新失败，请刷新记录后重试。', error: true });
    } finally { writing.current = false; if (mounted.current) setPending(null); }
  }
  const entries = state.status === 'ready' ? favorites ? state.data.favorites : state.data.recent : [];
  const loading = state.status === 'loading' || (state.status === 'ready' && state.refreshing);
  return <div className="records-history" aria-busy={loading || pending !== null}>
    <div className="records-toolbar"><div className="records-switch" role="group" aria-label="对局范围">
      <button type="button" aria-pressed={!favorites} onClick={() => setFavorites(false)}>最近对局</button>
      <button type="button" aria-pressed={favorites} onClick={() => setFavorites(true)}><Star size={15} />收藏对局</button>
    </div><button className="text-button" type="button" disabled={loading || pending !== null} onClick={reload}>刷新记录</button></div>
    <p className="records-note">最近保留 20 场对局，最多收藏 20 场。{own ? '收藏后可保留在对局回顾中。' : ''}</p>
    {feedback && <p className={feedback.error ? 'form-error' : 'text-success'} role={feedback.error ? 'alert' : 'status'}>{feedback.text}</p>}
    {state.status === 'loading' && <p className="records-message" role="status"><LoaderCircle size={18} className="spin" />正在读取对局…</p>}
    {state.status === 'error' && <RecordError error={state.error} retry={reload} />}
    {state.status === 'ready' && state.error !== undefined && <RecordError error={state.error} retry={reload} />}
    {state.status === 'ready' && (entries.length ? <ul className="record-list">{entries.map(entry => <li key={entry.gameId}>
      <button type="button" className="record-open" aria-label={`查看对局 ${entry.gameId} 详情`} onClick={() => setDetailGame(entry.gameId)}>
        <span className={`record-result ${entry.won ? 'text-success' : 'muted'}`}>{entry.won ? '胜利' : '落败'}</span>
        <span className="record-identity"><strong>{roleName(entry.role)}</strong><span className={`faction-label${entry.alignment === 'evil' ? ' faction-label--evil' : ''}`}>{entry.alignment === 'good' ? '善良' : '邪恶'}</span>
          <time dateTime={new Date(entry.endedAt).toISOString()}>{date(entry.endedAt)}</time><small>对局 {entry.gameId}</small></span>
        <ChevronRight className="record-open__chevron" size={18} aria-hidden="true" />
      </button>
      {own ? <button type="button" className="record-favorite icon-button" aria-label={`${entry.favorited ? '取消收藏' : '收藏'}对局 ${entry.gameId}`} aria-pressed={entry.favorited} disabled={loading || pending !== null || state.error !== undefined} onClick={() => void favorite(entry.gameId, !entry.favorited)}>
        {pending === entry.gameId ? <LoaderCircle className="spin" size={18} /> : <Star size={18} fill={entry.favorited ? 'currentColor' : 'none'} />}</button>
        : entry.favorited && <Star size={16} aria-label="已收藏" className="gold" />}
    </li>)}</ul> : <EmptyState icon={<FileClock size={30} />} title={favorites ? '还没有收藏对局' : '还没有对局记录'} description={favorites ? '收藏的对局会保留在这里。' : '完成一场对局后，记录会显示在这里。'} />)}
    {detailGame && <GameDetailModal accountId={accountId} gameId={detailGame} onClose={() => setDetailGame(null)} />}
  </div>;
}

type JournalState =
  | { status: 'idle' }
  | { status: 'loading' }
  | { status: 'ready'; entries: JournalEntry[]; hasMore: boolean; loadingMore: boolean; error?: unknown }
  | { status: 'error'; error: unknown };

const journalFailure = (error: unknown) => {
  if (error instanceof HttpFailure && error.status === 403) return '仅对局参与者可查看行动日志。';
  if (error instanceof HttpFailure && error.status === 404) return '该对局已不在保留范围内。';
  return '暂时无法读取行动日志，请稍后重试。';
};
const journalRetryable = (error: unknown) => !(error instanceof HttpFailure) || (error.status !== 403 && error.status !== 404);

/** 日志按需加载：展开时才请求首页，之后用最后一条 seq 继续翻页。 */
function GameJournalSection({ accountId, gameId, players }: {
  accountId: string; gameId: string; players: GameDetailDto['players'];
}) {
  const [open, setOpen] = useState(false);
  const [state, setState] = useState<JournalState>({ status: 'idle' });
  const generation = useRef(0);
  useEffect(() => {
    generation.current += 1;
    setOpen(false);
    setState({ status: 'idle' });
  }, [accountId, gameId]);
  async function load(afterSeq: number) {
    const current = generation.current += 1;
    setState(previous => previous.status === 'ready'
      ? { ...previous, loadingMore: true, error: undefined }
      : { status: 'loading' });
    try {
      const page = await loadGameJournal(accountId, gameId, afterSeq);
      if (generation.current !== current) return;
      setState(previous => ({
        status: 'ready',
        entries: previous.status === 'ready' ? [...previous.entries, ...page.entries] : [...page.entries],
        hasMore: page.hasMore,
        loadingMore: false,
      }));
    } catch (error) {
      if (generation.current !== current) return;
      setState(previous => previous.status === 'ready'
        ? { ...previous, loadingMore: false, error }
        : { status: 'error', error });
    }
  }
  const seats: Seat[] = players.map(player => ({
    id: `seat-${player.seat}`, number: player.seat, name: player.displayName,
    online: false, alive: player.alive, deadVoteUsed: false,
  }));
  const reader = { seatNames: new Map(players.map(player => [player.seat, player.displayName])) };
  return <section className="record-detail-journal">
    <button type="button" className="text-button" aria-expanded={open}
      onClick={() => { setOpen(value => !value); if (!open && state.status === 'idle') void load(0); }}>
      {open ? '收起行动日志' : '查看行动日志'}
    </button>
    {open && <>
      {state.status === 'loading' && <p className="records-message" role="status"><LoaderCircle size={18} className="spin" />正在读取行动日志…</p>}
      {state.status === 'error' && <div className="records-message" role="alert">
        <p>{journalFailure(state.error)}</p>
        {journalRetryable(state.error) && <button type="button" className="button button--secondary" onClick={() => void load(0)}>重新加载</button>}
      </div>}
      {state.status === 'ready' && <>
        {state.entries.length
          ? <JournalList entries={state.entries} seats={seats} reader={reader} history={state.entries} />
          : <p className="records-message">该对局没有可用的行动日志。</p>}
        {state.error !== undefined && <p className="form-error" role="alert">{journalFailure(state.error)}</p>}
        {state.hasMore && <button type="button" className="button button--secondary" disabled={state.loadingMore}
          onClick={() => void load(state.entries.at(-1)?.seq ?? 0)}>
          {state.loadingMore ? <><LoaderCircle size={16} className="spin" />正在加载…</> : '加载更多'}
        </button>}
      </>}
    </>}
  </section>;
}

type DetailState = { status: 'loading' } | { status: 'ready'; data: GameDetailDto } | { status: 'error'; error: unknown };
function GameDetailModal({ accountId, gameId, onClose }: { accountId: string; gameId: string; onClose(): void }) {
  const [state, setState] = useState<DetailState>({ status: 'loading' });
  const [revision, setRevision] = useState(0);
  useEffect(() => {
    let active = true;
    setState({ status: 'loading' });
    void loadGameDetail(accountId, gameId).then(
      data => { if (active) setState({ status: 'ready', data }); },
      error => { if (active) setState({ status: 'error', error }); },
    );
    return () => { active = false; };
  }, [accountId, gameId, revision]);
  const unavailable = state.status === 'error' && state.error instanceof HttpFailure && (state.error.status === 403 || state.error.status === 404);
  return <Modal title="对局详情" onClose={onClose} footer={<button type="button" className="button button--secondary" onClick={onClose}>关闭</button>}>
    {state.status === 'loading' && <p className="records-message" role="status"><LoaderCircle size={18} className="spin" />正在读取对局详情…</p>}
    {state.status === 'error' && <div className="records-message" role="alert">
      <p>{unavailable ? '该对局记录不可见或已不在保留范围内。' : '暂时无法读取对局详情，请稍后重试。'}</p>
      {!unavailable && <button type="button" className="button button--secondary" onClick={() => setRevision(value => value + 1)}>重新加载</button>}
    </div>}
    {state.status === 'ready' && <>
      <div className="record-detail-summary">
        <span className={`record-detail-winner${state.data.winner === 'evil' ? ' record-detail-winner--evil' : ''}`}>{state.data.winner === 'good' ? '善良阵营胜利' : '邪恶阵营胜利'}</span>
        <time dateTime={new Date(state.data.endedAt).toISOString()}>{date(state.data.endedAt)}</time>
        <small>对局 {state.data.gameId}</small>
      </div>
      <div className="record-detail-table-wrap"><table className="record-detail-table">
        <thead><tr><th scope="col">座位</th><th scope="col">玩家</th><th scope="col">角色</th><th scope="col">阵营</th><th scope="col">结果</th><th scope="col">状态</th></tr></thead>
        <tbody>{state.data.players.map(player => <tr key={player.seat} className={player.alive ? undefined : 'record-detail-dead'}>
          <td>{player.seat}</td>
          <td className="record-detail-player">{player.displayName}</td>
          <td><span className="record-detail-role"><RoleIcon role={roleOf(player.role)} size={22} />{roleName(player.role)}</span></td>
          <td><span className={`faction-label${player.alignment === 'evil' ? ' faction-label--evil' : ''}`}>{player.alignment === 'good' ? '善良' : '邪恶'}</span></td>
          <td className={player.won ? 'text-success' : 'muted'}>{player.won ? '胜利' : '落败'}</td>
          <td>{player.alive ? '存活' : '出局'}</td>
        </tr>)}</tbody>
      </table></div>
      <GameJournalSection accountId={accountId} gameId={state.data.gameId} players={state.data.players} />
    </>}
  </Modal>;
}

export function GameStats({ accountId }: { accountId: string }) {
  const { state, reload } = useRecords(accountId, loadStats);
  if (state.status === 'loading') return <p className="records-message" role="status"><LoaderCircle className="spin" size={18} />正在读取统计…</p>;
  if (state.status === 'error') return <RecordError error={state.error} retry={reload} />;
  const { total, byAlignment, byRole } = state.data;
  return <div className="records-stats" aria-busy={state.refreshing}><dl className="records-totals">
    {[{ label: '总对局数', value: `${total.games} 场`, detail: `${total.wins} 胜 · ${total.games - total.wins} 负` },
      { label: '总胜率', value: rate(total), detail: '全部已结算对局' },
      { label: '善良阵营胜率', value: rate(byAlignment.good), detail: `${byAlignment.good.wins} 胜 / ${byAlignment.good.games} 场` },
      { label: '邪恶阵营胜率', value: rate(byAlignment.evil), detail: `${byAlignment.evil.wins} 胜 / ${byAlignment.evil.games} 场` }].map(item => <div key={item.label} aria-label={item.label}><dt>{item.label}</dt><dd>{item.value}</dd><small>{item.detail}</small></div>)}
  </dl><div className="records-toolbar"><h2>角色足迹</h2><button type="button" className="text-button" disabled={state.refreshing} onClick={reload}>刷新统计</button></div>
    {state.error !== undefined && <RecordError error={state.error} retry={reload} />}
    {byRole.length ? <table className="records-role-table"><thead><tr><th scope="col">角色</th><th scope="col">对局</th><th scope="col">胜利</th><th scope="col">胜率</th></tr></thead>
      <tbody>{[...byRole].sort((a, b) => b.games - a.games || a.role.localeCompare(b.role)).map(item => <tr key={item.role}><th scope="row">{roleName(item.role)}</th><td>{item.games}</td><td>{item.wins}</td><td>{rate(item)}</td></tr>)}</tbody></table>
      : <EmptyState icon={<Trophy size={30} />} title="还没有胜率统计" description="完成对局后，查看你的阵营与角色表现。" />}
    <p className="records-note">统计包含全部已结算对局，不受最近记录和收藏数量影响；没有对局时不计算胜率。</p>
  </div>;
}
