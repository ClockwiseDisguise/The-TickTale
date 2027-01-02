import { useCopy } from '../../shared/i18n';
import { useCallback, useEffect, useState } from 'react';
import { ArrowLeft, ChevronDown } from 'lucide-react';
import { isRoomCode } from '@ticktale/core';
import type { AdminGameRecordListDto } from '@ticktale/protocol';
import { roleById } from '../../shared/roles/catalog';
import { CompactGroup } from '../../shared/ui/CompactControls';
import { Pager, ReadState, StarterName, duration, gameSource, identity, roomReuseNote, rosterLabel, status, storyteller, time } from './controls';
import { gameDetail, games, queryString } from './transport';
import { useArchiveRead } from './useArchiveRead';
import { ArchiveEvents } from './ArchiveEvents';
import { ArchiveInsights, archiveDuration } from './ArchiveInsights';
import { GameAiUsage } from '../admin/GameAiUsage';
import { beijingTime, gameStates, interruptionLabel } from '../admin/activity';
import { remarkName, useRemarkVersion } from '../friends/remarkStore';

type Props = {
  gameId: string; onDebug?(id: string): void; back(): void; onDenied(): void;
  backLabel?: string;
};

export function ArchiveDetail(props: Props) {
  const [related, setRelated] = useState('');
  const gameId = related || props.gameId;
  return <Detail key={gameId} {...props} gameId={gameId} openRelated={id => setRelated(id === props.gameId ? '' : id)}
    back={related ? () => setRelated('') : props.back} backLabel={related ? '返回原对局' : props.backLabel} />;
}

function Detail({ gameId, onDebug, back, onDenied, backLabel = '返回对局列表', openRelated }: Props & {
  openRelated(id: string): void;
}) {
  const { t } = useCopy();
  const admin = !!onDebug;
  const displayTime = admin ? beijingTime : time;
  useRemarkVersion();
  const load = useCallback(() => gameDetail(admin, gameId), [admin, gameId]);
  const [live, setLive] = useState(false);
  const [showRoom, setShowRoom] = useState(false);
  const detail = useArchiveRead(load, live, onDenied);
  const game = detail.data;
  const origin = game && gameSource(game);
  const guest = game && 'guest' in game ? game.guest : undefined;
  const scriptName = game && 'scriptName' in game ? game.scriptName : undefined;
  const seatCount = game && 'seatCount' in game ? game.seatCount : undefined;
  const progress = game && 'progress' in game ? game.progress : undefined;
  const winner = game?.winner === 'good' ? t('善良阵营') : game?.winner === 'evil' ? t('邪恶阵营') : t('未确认');
  useEffect(() => { setLive(game?.status === 'running'); }, [game?.status]);
  return <section className={admin ? 'archive-workspace' : 'records-history archive-workspace'}>
    <button className="back-link" type="button" autoFocus onClick={back}><ArrowLeft size={16} />{backLabel}</button>
    <ReadState loading={!game && detail.loading} error={detail.error} retry={detail.refresh} />
    {game && <>
      <div className="records-toolbar"><h2>{game.title ?? t('对局详情')}</h2>{onDebug && !guest && game.source !== 'live-storytelling' && <button type="button" className="button button--secondary" onClick={() => onDebug(gameId)}>查看本局 AI 日志</button>}</div>
      {admin && <p className="archive-byline">{t('开局人')} <StarterName game={game} /></p>}
      <p className="archive-summary"><strong>{(admin ? gameStates : status)[game.status]}</strong> · {origin && <>{origin} · </>}
        {rosterLabel(game)} · {storyteller[game.storytellerType]}{t('说书人')}</p>
      <CompactGroup title={t('对局信息')} summary={game.winner ? winner + '获胜' : displayTime(game.startedAt)}>
        <dl className="archive-facts">
          <div><dt>{t('开局时间')}{admin && '（北京时间）'}</dt><dd>{displayTime(game.startedAt)}</dd></div>
          <div><dt>{admin && game.status === 'interrupted' ? '中断时间' : t('结束时间')}</dt><dd>{game.endedAt === null ? '—' : displayTime(game.endedAt)}</dd></div>
          {progress && <div><dt>{game.status === 'running' ? t('当前进度') : t('最后进度')}</dt><dd>{progress}</dd></div>}
          {admin && game.status === 'interrupted' && <div><dt>{t('中断原因')}</dt><dd>{interruptionLabel(game)}</dd></div>}
          <div><dt>{t('胜方')}</dt><dd>{winner}</dd></div>
          {!admin && <div><dt>{t('对局时长')}</dt><dd>{duration(game.startedAt, game.endedAt)}</dd></div>}
          {scriptName && <div><dt>{t('剧本')}</dt><dd>{scriptName}</dd></div>}
          {seatCount && <div><dt>{t('玩家席位')}</dt><dd>{seatCount} 席</dd></div>}
          {guest ? <>
            <div><dt>{t('参与身份')}</dt><dd>{identity[guest.identity]}</dd></div>
            <div><dt>{t('游客编号')}</dt><dd>{guest.codes.map(code => '#' + code).join('、') || t('未记录')}</dd></div>
          </> : <div><dt>{t('复盘揭秘')}</dt><dd>{game.revealed ? '已公开' : '未公开'}</dd></div>}
        </dl>
      </CompactGroup>
      {admin && <ArchiveInsights game={game} />}
      {admin && game.source === 'room' && isRoomCode(game.roomId) && <div className="archive-related">
        <button className="text-button" type="button" aria-expanded={showRoom} onClick={() => setShowRoom(!showRoom)}>
          同房号其他对局<ChevronDown size={15} />
        </button>
        {showRoom && <RelatedGames roomId={game.roomId} gameId={gameId} open={openRelated} onDenied={onDenied} />}
      </div>}
      {guest && !game.participants.length ? <p className="records-note">本局仅保留了对局摘要，未保存参与者和游戏事件。</p> : <>
      {game.incomplete && <p className="records-note">部分记录缺失。</p>}
      {'canFavorite' in game && !game.canFavorite && <p className="records-note">仅支持收藏最近 20 场计入战绩的对局，最多可收藏 20 场。</p>}
      {admin && !guest && game.source !== 'live-storytelling' && <GameAiUsage gameId={gameId} live={game.status === 'running'} onDenied={onDenied} />}
      <h3>{t('参与者')}</h3>
      {game.participants.length ? <div className="record-detail-table-wrap archive-participants"><table className="record-detail-table">
        <thead><tr>{[t('席位'), t('参与者'), t('操控方式'), t('角色'), t('阵营'), t('状态'), t('胜负')].map(label => <th key={label} scope="col">{label}</th>)}</tr></thead>
        <tbody>{game.participants.map(p => <tr key={p.actorId}>
          <td>{p.kind === 'controller' ? '模拟控制者' : p.kind === 'storyteller' ? t('说书人') : p.seat === null ? t('玩家') : p.seat + ' 号'}</td>
          <td>{p.accountId ? remarkName(p.accountId, p.displayName || t('未记录')) : p.displayName || t('未记录')}</td><td>{p.actorType === 'simulated' ? '手动控制' : p.actorType === 'ai' ? 'AI' : t('真人')}</td>
          <td>{p.role ? roleById(p.role)?.name ?? t('未知角色') : '—'}</td>
          <td>{p.alignment === 'good' ? t('善良') : p.alignment === 'evil' ? t('邪恶') : '—'}</td>
          <td>{p.alive === null ? '—' : p.alive ? t('存活') : t('出局')}</td><td>{p.won === null ? '—' : p.won ? t('胜利') : t('落败')}</td>
        </tr>)}</tbody></table></div> : <p className="records-note">{t('暂无参与者记录。')}</p>}
      <ArchiveEvents admin={admin} game={game} onDenied={onDenied} />
      </>}
    </>}
  </section>;
}

function RelatedGames({ roomId, gameId, open, onDenied }: {
  roomId: string; gameId: string; open(id: string): void; onDenied(): void;
}) {
  const [pages, setPages] = useState<NonNullable<AdminGameRecordListDto['nextCursor']>[]>([]);
  const cursor = pages.at(-1);
  const load = useCallback(() => games(true, queryString({
    source: 'room', roomId, afterAt: cursor?.at, afterGameId: cursor?.gameId,
  })), [roomId, cursor]);
  const list = useArchiveRead(load, false, onDenied);
  const items = list.data?.items.filter(game => game.gameId !== gameId);
  const next = list.data?.nextCursor;
  return <>
    <p className="records-note">{roomReuseNote}</p>
    <ReadState loading={list.loading} error={list.error} retry={list.refresh} />
    {items && (!items.length ? <p className="records-note">没有其他同房号对局。</p> : <ul>
      {items.map(item => <li key={item.gameId}>
        <button className="text-button" type="button" onClick={() => open(item.gameId)}>
          {item.title || '未命名对局'} · {beijingTime(item.startedAt)} · {gameStates[item.status]} · {archiveDuration(item)}
        </button>
      </li>)}
    </ul>)}
    <Pager index={pages.length} more={!!next} busy={list.loading} previous={() => setPages(pages.slice(0, -1))}
      next={() => { if (next) setPages([...pages, next]); }} />
  </>;
}
