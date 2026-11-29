import { useEffect, useRef, useState } from 'react';
import { Trophy, RefreshCw } from 'lucide-react';
import { LoadingDots } from '../../shared/ui/LoadingDots';
import type { GameStatsCountDto } from '@ticktale/protocol';
import { EmptyState } from '../../shared/ui/EmptyState';
import { HttpFailure } from '../../shared/network';
import { ROLES } from '../../shared/roles/catalog';
import { loadStats } from './recordsTransport';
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
      const unavailable = error instanceof HttpFailure && (error.status === 401 || error.status === 403 || error.status === 404);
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
  return <div className="records-message" role="alert"><p>{hidden ? '该玩家未向你公开胜率统计' : missing ? '该玩家账号不存在或已停用' : '暂时无法读取战绩，请稍后重试。'}</p>
    <button type="button" className="button button--secondary" onClick={retry}>重新加载</button></div>;
}
const roleOf = (id: string) => ROLES.find(role => role.id.toLowerCase() === id.replaceAll('-', '').toLowerCase());
const roleName = (id: string) => roleOf(id)?.name ?? id;
const rate = ({ games, wins }: GameStatsCountDto) => games ? `${Number((wins / games * 100).toFixed(1))}%` : '—';

export function GameStats({ accountId }: { accountId: string }) {
  const { state, reload } = useRecords(accountId, loadStats);
  if (state.status === 'loading') return <LoadingDots label="正在读取统计…" />;
  if (state.status === 'error') return <RecordError error={state.error} retry={reload} />;
  const { total, byAlignment, byRole } = state.data;
  return <div className="records-stats" aria-busy={state.refreshing}><dl className="records-totals">
    {[{ label: '总对局数', value: `${total.games} 场`, detail: `${total.wins} 胜 · ${total.games - total.wins} 负` },
      { label: '总胜率', value: rate(total), detail: '已结算的全真人正式对局' },
      { label: '善良阵营胜率', value: rate(byAlignment.good), detail: `${byAlignment.good.wins} 胜 / ${byAlignment.good.games} 场` },
      { label: '邪恶阵营胜率', value: rate(byAlignment.evil), detail: `${byAlignment.evil.wins} 胜 / ${byAlignment.evil.games} 场` }].map(item => <div key={item.label} aria-label={item.label}><dt>{item.label}</dt><dd>{item.value}</dd><small>{item.detail}</small></div>)}
  </dl><div className="records-toolbar"><h2>角色统计</h2><button aria-busy={state.refreshing} type="button" className="text-button refresh-button" disabled={state.refreshing} onClick={reload}><RefreshCw className={state.refreshing ? 'spin' : undefined} size={16} />刷新统计</button></div>
    {state.error !== undefined && <RecordError error={state.error} retry={reload} />}
    {byRole.length ? <table className="records-role-table"><thead><tr><th scope="col">角色</th><th scope="col">对局</th><th scope="col">胜利</th><th scope="col">胜率</th></tr></thead>
      <tbody>{[...byRole].sort((a, b) => b.games - a.games || a.role.localeCompare(b.role)).map(item => <tr key={item.role}><th scope="row">{roleName(item.role)}</th><td>{item.games}</td><td>{item.wins}</td><td>{rate(item)}</td></tr>)}</tbody></table>
      : <EmptyState icon={<Trophy size={30} />} title="还没有胜率统计" description="完成对局后，查看你的阵营与角色表现。" />}
    <p className="records-note">胜率只计入全真人玩家阵容的正式对局。AI 说书人不影响统计。</p>
  </div>;
}
