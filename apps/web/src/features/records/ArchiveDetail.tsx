import { useCallback, useEffect, useState } from 'react';
import { ArrowLeft } from 'lucide-react';
import { isRoomCode } from '@ticktale/core';
import { roleById } from '../../shared/roles/catalog';
import { CompactGroup } from '../../shared/ui/CompactControls';
import { ReadState, StarterName, duration, gameSource, identity, rosterLabel, status, storyteller, time } from './controls';
import { gameDetail } from './transport';
import { useArchiveRead } from './useArchiveRead';
import { ArchiveEvents } from './ArchiveEvents';
import { GameAiUsage } from '../admin/GameAiUsage';
import { beijingTime, gameStates, type Explore } from '../admin/activity';
import { GuestLinks, RoomLink } from '../admin/ActivityLinks';
import { remarkName, useRemarkVersion } from '../friends/remarkStore';

export function ArchiveDetail({ gameId, onDebug, back, onDenied, backLabel = '返回对局列表', explore }: {
  gameId: string; onDebug?(id: string): void; back(): void; onDenied(): void;
  backLabel?: string; explore?: Explore;
}) {
  const admin = !!onDebug;
  const displayTime = admin ? beijingTime : time;
  useRemarkVersion();
  const load = useCallback(() => gameDetail(admin, gameId), [admin, gameId]);
  const [live, setLive] = useState(false);
  const detail = useArchiveRead(load, live, onDenied);
  const game = detail.data;
  const origin = game && (admin && explore && game.source === 'room' && isRoomCode(game.roomId)
    ? <RoomLink roomId={game.roomId} explore={explore} /> : gameSource(game));
  const guest = game && 'guest' in game ? game.guest : undefined;
  const spaceId = game && 'spaceId' in game ? game.spaceId : undefined;
  const progress = game && 'progress' in game ? game.progress : undefined;
  const winner = game?.winner === 'good' ? '善良阵营' : game?.winner === 'evil' ? '邪恶阵营' : '未确认';
  useEffect(() => { setLive(game?.status === 'running'); }, [game?.status]);
  return <section className={admin ? 'archive-workspace' : 'records-history archive-workspace'}>
    <button className="back-link" type="button" autoFocus onClick={back}><ArrowLeft size={16} />{backLabel}</button>
    <ReadState loading={!game && detail.loading} error={detail.error} retry={detail.refresh} />
    {game && <>
      <div className="records-toolbar"><h2>{game.title ?? '对局详情'}</h2>{onDebug && !guest && game.source !== 'live-storytelling' && <button type="button" className="button button--secondary" onClick={() => onDebug(gameId)}>查看本局 AI 日志</button>}</div>
      {admin && <p className="archive-byline">开局人 <StarterName game={game} /></p>}
      <p className="archive-summary"><strong>{(admin ? gameStates : status)[game.status]}</strong> · {origin && <>{origin} · </>}
        {rosterLabel(game)} · {storyteller[game.storytellerType]}说书人</p>
      <CompactGroup title="对局信息" summary={game.winner ? winner + '获胜' : displayTime(game.startedAt)}>
        <dl className="archive-facts">
          <div><dt>开局时间{admin && '（北京时间）'}</dt><dd>{displayTime(game.startedAt)}</dd></div><div><dt>结束时间</dt><dd>{game.endedAt === null ? '—' : displayTime(game.endedAt)}</dd></div>
          {progress && <div><dt>{game.status === 'running' ? '当前进度' : '最后进度'}</dt><dd>{progress}</dd></div>}
          <div><dt>胜方</dt><dd>{winner}</dd></div>
          <div><dt>对局时长</dt><dd>{duration(game.startedAt, game.endedAt)}</dd></div>
          {guest ? <>
            <div><dt>参与身份</dt><dd>{identity[guest.identity]}</dd></div>
            <div><dt>剧本</dt><dd>{guest.scriptName}</dd></div>
            <div><dt>玩家席位</dt><dd>{guest.seatCount} 席</dd></div>
          </> : <div><dt>复盘揭秘</dt><dd>{game.revealed ? '已公开' : '未公开'}</dd></div>}
        </dl>
      </CompactGroup>
      {guest && explore && <div className="activity-links">游客编号
        {guest.codes.length ? <GuestLinks codes={guest.codes} explore={explore} /> : '未记录'}
        <small>含游客的对局不计入个人战绩。</small>
      </div>}
      {admin && explore && spaceId && <div className="activity-links">
        <button className="text-button" type="button" onClick={() => explore({ view: 'events', spaceId })}>
          {game.source === 'room' ? '本次房间记录' : '本次说书记录'}
        </button>
      </div>}
      {guest && !game.participants.length ? <p className="records-note">本局仅保留了对局摘要，未保存参与者和游戏事件。</p> : <>
      {game.incomplete && <p className="records-note">部分记录缺失。</p>}
      {'canFavorite' in game && !game.canFavorite && <p className="records-note">仅支持收藏最近 20 场计入战绩的对局，最多可收藏 20 场。</p>}
      {admin && !guest && game.source !== 'live-storytelling' && <GameAiUsage gameId={gameId} live={game.status === 'running'} onDenied={onDenied} />}
      <h3>参与者</h3>
      {game.participants.length ? <div className="record-detail-table-wrap archive-participants"><table className="record-detail-table">
        <thead><tr>{['席位', '参与者', '操控方式', '角色', '阵营', '状态', '胜负'].map(label => <th key={label} scope="col">{label}</th>)}</tr></thead>
        <tbody>{game.participants.map(p => <tr key={p.actorId}>
          <td>{p.kind === 'controller' ? '模拟控制者' : p.kind === 'storyteller' ? '说书人' : p.seat === null ? '玩家' : p.seat + ' 号'}</td>
          <td>{p.accountId ? remarkName(p.accountId, p.displayName || '未记录') : p.displayName || '未记录'}</td><td>{p.actorType === 'simulated' ? '手动控制' : p.actorType === 'ai' ? 'AI' : '真人'}</td>
          <td>{p.role ? roleById(p.role)?.name ?? '未知角色' : '—'}</td>
          <td>{p.alignment === 'good' ? '善良' : p.alignment === 'evil' ? '邪恶' : '—'}</td>
          <td>{p.alive === null ? '—' : p.alive ? '存活' : '出局'}</td><td>{p.won === null ? '—' : p.won ? '胜利' : '落败'}</td>
        </tr>)}</tbody></table></div> : <p className="records-note">暂无参与者记录。</p>}
      <ArchiveEvents admin={admin} game={game} onDenied={onDenied} />
      </>}
    </>}
  </section>;
}
