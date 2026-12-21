import { useCallback, useEffect, useState } from 'react';
import { ArrowLeft } from 'lucide-react';
import { ROLES } from '../../shared/roles/catalog';
import { CompactGroup } from '../../shared/ui/CompactControls';
import { ReadState, rosterLabel, source, status, storyteller, time } from './controls';
import { gameDetail } from './transport';
import { useArchiveRead } from './useArchiveRead';
import { ArchiveEvents } from './ArchiveEvents';
import { GameAiUsage } from '../admin/GameAiUsage';
import { remarkName, useRemarkVersion } from '../friends/remarkStore';

export function ArchiveDetail({ gameId, onDebug, back, onDenied }: {
  gameId: string; onDebug?(id: string): void; back(): void; onDenied(): void;
}) {
  const admin = !!onDebug;
  useRemarkVersion();
  const load = useCallback(() => gameDetail(admin, gameId), [admin, gameId]);
  const [live, setLive] = useState(false);
  const detail = useArchiveRead(load, live, onDenied);
  const game = detail.data;
  const winner = game?.winner === 'good' ? '善良阵营' : game?.winner === 'evil' ? '邪恶阵营' : '未确认';
  useEffect(() => { setLive(game?.status === 'running'); }, [game?.status]);
  return <section className={admin ? 'archive-workspace' : 'records-history archive-workspace'}>
    <button className="back-link" type="button" autoFocus onClick={back}><ArrowLeft size={16} />返回对局列表</button>
    <ReadState loading={!game && detail.loading} error={detail.error} retry={detail.refresh} />
    {game && <>
      <div className="records-toolbar"><h2>{game.title ?? '对局详情'}</h2>{onDebug && game.source !== 'live-storytelling' && <button type="button" className="button button--secondary" onClick={() => onDebug(gameId)}>查看本局 AI 日志</button>}</div>
      <p className="archive-summary"><strong>{status[game.status]}</strong> · {source[game.source]} · {rosterLabel(game)} · {storyteller[game.storytellerType]}说书人</p>
      <CompactGroup title="对局信息" summary={game.winner ? winner + '获胜' : time(game.startedAt)}>
        <dl className="archive-facts"><div><dt>对局 ID</dt><dd>{gameId}</dd></div><div><dt>房间 ID</dt><dd>{game.roomId ?? '未知'}</dd></div>
          <div><dt>开局时间</dt><dd>{time(game.startedAt)}</dd></div><div><dt>结束时间</dt><dd>{game.endedAt === null ? '—' : time(game.endedAt)}</dd></div>
          <div><dt>胜方</dt><dd>{winner}</dd></div>
          <div><dt>复盘揭秘</dt><dd>{game.revealed ? '已公开' : '未公开'}</dd></div></dl>
      </CompactGroup>
      {game.incomplete && <p className="records-note">部分记录缺失。</p>}
      {'canFavorite' in game && !game.canFavorite && <p className="records-note">仅支持收藏最近 20 场计入战绩的对局，最多可收藏 20 场。</p>}
      {admin && game.source !== 'live-storytelling' && <GameAiUsage gameId={gameId} live={game.status === 'running'} onDenied={onDenied} />}
      <h3>参与者</h3>
      {game.participants.length ? <div className="record-detail-table-wrap archive-participants"><table className="record-detail-table">
        <thead><tr>{['席位', '参与者', '操控方式', '角色', '阵营', '状态', '胜负'].map(label => <th key={label} scope="col">{label}</th>)}</tr></thead>
        <tbody>{game.participants.map(p => <tr key={p.actorId}>
          <td>{p.kind === 'controller' ? '模拟控制者' : p.kind === 'storyteller' ? '说书人' : p.seat === null ? '玩家' : p.seat + ' 号'}</td>
          <td>{p.accountId ? remarkName(p.accountId, p.displayName ?? p.actorId) : p.displayName ?? p.actorId}</td><td>{p.actorType === 'simulated' ? '手动控制' : p.actorType === 'ai' ? 'AI' : '真人'}</td>
          <td>{p.role ? ROLES.find(r => r.id.toLowerCase() === p.role!.replaceAll('-', '').toLowerCase())?.name ?? p.role : '—'}</td>
          <td>{p.alignment === 'good' ? '善良' : p.alignment === 'evil' ? '邪恶' : '—'}</td>
          <td>{p.alive === null ? '—' : p.alive ? '存活' : '出局'}</td><td>{p.won === null ? '—' : p.won ? '胜利' : '落败'}</td>
        </tr>)}</tbody></table></div> : <p className="records-note">暂无参与者记录。</p>}
      <ArchiveEvents admin={admin} game={game} onDenied={onDenied} />
    </>}
  </section>;
}
