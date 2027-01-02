import { useCopy, getCopy } from '../../../shared/i18n';
import { playerName } from '../text/playerName';
import { useGuestExit } from '../../single-player/guest';
import { LoadingDots } from '../../../shared/ui/LoadingDots';
import { useCallback, useEffect, useId, useState } from 'react';
import { Check, Trophy, RotateCcw } from 'lucide-react';
import type { JournalEntry } from '@ticktale/core';
import { Modal } from '../../../shared/ui/Modal';
import { roomRoleById } from '../../../shared/roles/roomCatalog';
import { RoleIcon } from '../../../shared/roles/RoleIcon';
import { JournalList } from '../journal/JournalList';
import { journalPhase } from '../journal/journalRendering';
import { tableHistory } from '../table-extras/history';
import { journalSeats } from '../journal/journalSeats';
import type { RoomSnapshot, Seat } from '../model';
import type { AskConfirm, SendCommand } from './types';
import { SettlementExport } from './SettlementExport';

function playerOutcome(snapshot: RoomSnapshot, seat?: Seat): { won: boolean; individual: boolean } | undefined {
  if (!seat || !snapshot.winner) return undefined;
  const individual = snapshot.playerVerdicts?.[String(seat.number)];
  if (individual) return { won: individual === 'win', individual: true };
  if (!seat.revealedFaction) return undefined;
  return { won: seat.revealedFaction === snapshot.winner, individual: false };
}

export function SettlementNotice({ storageKey, snapshot, active, onViewSettlement }: {
  storageKey: string; snapshot: RoomSnapshot; active: boolean; onViewSettlement(): void;
}) {
  const { t } = useCopy();
  const [seen, setSeen] = useState(() => {
    try { return sessionStorage.getItem(storageKey) === '1'; } catch { return false; }
  });
  const acknowledge = useCallback(() => {
    setSeen(true);
    try { sessionStorage.setItem(storageKey, '1'); } catch { /* The current view still remembers. */ }
    onViewSettlement();
  }, [storageKey, onViewSettlement]);

  useEffect(() => {
    if (!active || seen) return;
    const timer = setTimeout(acknowledge, 30000);
    return () => clearTimeout(timer);
  }, [active, seen, acknowledge]);

  if (!active || seen) return null;
  const selfSeat = snapshot.seats.find(seat => seat.id === snapshot.selfSeatId);
  const faction = selfSeat?.revealedFaction;
  const selfOutcome = playerOutcome(snapshot, selfSeat);
  return <Modal title={t('终局揭晓')} dismissible={false} onClose={() => undefined}
    footer={<button className="button button--primary" onClick={acknowledge}>{t('查看结算')}<Check size={16} /></button>}>
    <div className={`game-result game-result--${snapshot.winner}`}>
      <Trophy size={52} strokeWidth={1} /><h2><span className={`game-text game-text--${snapshot.winner}`}>{snapshot.winner === 'good' ? t('善良') : t('邪恶')}{!getCopy().english && t('阵营')}</span>{t('获胜！')}</h2>
      <p>{snapshot.winnerReason}</p>
      {snapshot.selfSeatId && selfOutcome && <p>{t('你的阵营：')}{faction === 'good' ? t('善良') : t('邪恶')} · {selfOutcome.individual ? `个人裁定：${selfOutcome.won ? t('获胜') : t('落败')}` : selfOutcome.won ? t('获胜') : t('落败')}</p>}
    </div>
  </Modal>;
}

export function SettlementPanel({ snapshot, send, leave, selectedSeatId, onClearSeat, live = false, onRestart }: {
  onRestart?(): void;
  live?: boolean;
  snapshot: RoomSnapshot; send: SendCommand; confirm: AskConfirm; leave(): void;
  selectedSeatId?: string;
  onClearSeat?(): void;
}) {
  const { t } = useCopy();
  const phaseId = useId();
  const guest = !!useGuestExit();
  const [reviewOpen, setReviewOpen] = useState(!live || !!selectedSeatId);
  const [phaseFilter, setPhaseFilter] = useState(selectedSeatId ? 'all' : 'latest');
  const seat = snapshot.seats.find(item => item.id === selectedSeatId);
  const role = roomRoleById(seat?.revealedRole);
  const perceivedRole = roomRoleById(seat?.perceivedReveal);
  const phases = [...new Set(snapshot.journal.map(journalPhase))];
  const phase = phaseFilter === 'latest' ? phases.at(-1) : phaseFilter;
  const table = tableHistory(snapshot.journal);
  const includeEntry = (entry: JournalEntry) => (!seat || table.currentSeat(seat.number, entry.seq) && journalSeats([entry]).includes(seat.number))
    && (phase === 'all' || journalPhase(entry) === phase);
  const self = snapshot.seats.find(item => item.id === snapshot.selfSeatId);
  const selfOutcome = playerOutcome(snapshot, self);
  const seatOutcome = playerOutcome(snapshot, seat);
  const hereticInverted = snapshot.winnerReasonKey === 'heretic-inverted';
  const individualVerdicts = Object.entries(snapshot.playerVerdicts ?? {}).map(([seatNumber, result]) => {
    const matched = snapshot.seats.find(item => String(item.number) === seatNumber);
    return { seatNumber, result, seat: matched, role: roomRoleById(matched?.revealedRole) };
  });
  const lastLife = seat && snapshot.journal.findLast(entry => {
    const event = entry.event;
    return ('seat' in event && event.seat === seat.number) && (
      (event.type === 'life.changed' || event.type === 'life.announced') && event.alive === seat.alive
      || event.type === 'death.resolved' && event.outcome === 'killed' && !seat.alive
      || event.type === 'execution.resolved' && event.died && !seat.alive);
  });

  return <div className="game-panel-body settlement-review">
    <header className={`settlement-heading settlement-heading--${snapshot.winner}`}>
      <Trophy size={30} strokeWidth={1.25} aria-hidden="true" />
      <div>
        <h2><span className={`game-text game-text--${snapshot.winner}`}>{snapshot.winner === 'good' ? t('善良') : t('邪恶')}{!getCopy().english && t('阵营')}</span>{t('获胜')}</h2>
        <p>{snapshot.winnerReason}</p>
        {hereticInverted && <span className="settlement-badge settlement-badge--heretic">{t('异端分子反转')}</span>}
      </div>
    </header>
    <div className="settlement-context"><span>{snapshot.script && getCopy().scriptName(snapshot.script.id, snapshot.script.name)} · {getCopy().nights(snapshot.round)}</span>
      {selfOutcome && <span>{t('你')}{selfOutcome.won ? '获胜了' : '落败了'}{selfOutcome.individual ? '（个人裁定）' : ''}</span>}
    </div>
    <div className="button-row">
      {live && onRestart && <button className="button button--primary" onClick={onRestart}><RotateCcw size={16} />同桌再来一局</button>}
      {live && <button className="button button--secondary" aria-expanded={reviewOpen} onClick={() => setReviewOpen(!reviewOpen)}>
        {reviewOpen ? '收起完整复盘' : '查看完整复盘'}
      </button>}
      {snapshot.phase === 'finished' && snapshot.winner && <SettlementExport snapshot={snapshot} send={send} />}
    </div>
    {reviewOpen && individualVerdicts.length > 0 && <section className="settlement-verdicts" aria-label={t('个人胜负裁定')}>
      {individualVerdicts.map(item => (
        <div key={item.seatNumber} className={`settlement-verdict-row settlement-verdict-row--${item.result}`}>
          <RoleIcon role={item.role} size={28} />
          <span>{item.seat ? playerName(item.seat.number, item.seat.name ?? t('玩家')) : `${item.seatNumber}号`}{item.role ? `（${item.role.name}）` : ''}</span>
          <strong className="settlement-verdict-row__result">{item.result === 'win' ? '个人获胜' : '个人落败'}</strong>
        </div>
      ))}
    </section>}

    {reviewOpen && <section className="settlement-history" aria-label={t('终局回顾')}>
      {seat ? <div className="settlement-player">
        <RoleIcon role={role} size={64} />
        <div className="settlement-player__identity"><h3>{playerName(seat.number, seat.name ?? t('玩家'))}</h3>
          <p>{role?.name ?? '身份未揭晓'}{seat.revealedFaction && ` · ${seat.revealedFaction === 'good' ? t('善良') : t('邪恶')}`} · {seat.alive ? t('存活') : `${lastLife ? journalPhase(lastLife) : ''}死亡`}{seatOutcome?.individual ? ` · ${seatOutcome.won ? '个人获胜' : '个人落败'}` : ''}</p>
          {perceivedRole && perceivedRole.id !== role?.id && <p className="settlement-perception">{t('自以为是')}{perceivedRole.name}</p>}
        </div>
        <button type="button" className="text-button" onClick={onClearSeat}>{t('查看全局回顾')}</button>
      </div> : <div className="settlement-history__heading"><h3>{t('全局回顾')}</h3><p>{t('点击圆桌上的玩家，查看其在本局中的相关记录。')}</p></div>}

      {!live && <div className="settlement-toolbar"><label htmlFor={phaseId}>{t('昼夜')}</label>
        <select id={phaseId} value={phaseFilter} onChange={event => setPhaseFilter(event.target.value)}>
          <option value="latest">{t('终局时刻')}</option><option value="all">{t('全部昼夜')}</option>
          {phases.map(label => <option key={label} value={label}>{label}</option>)}
        </select>
      </div>}
      {snapshot.journalStatus?.error && <p className="form-error" role="alert">{t('回顾记录同步失败。')}{snapshot.journalStatus.error}</p>}
      {snapshot.journalStatus?.hasEarlier && <button className="button button--ghost" disabled={snapshot.journalStatus.loading} onClick={() => send({ type: 'loadHistory' })}>{snapshot.journalStatus.loading ? '正在加载历史…' : '加载更早记录'}</button>}
      {snapshot.journalStatus?.loading && !snapshot.journalStatus.error && snapshot.journal.length === 0 && <LoadingDots label={t('正在同步回顾记录…')} />}
      {(!snapshot.journalStatus?.loading || snapshot.journal.length > 0) && <JournalList entries={snapshot.journal} seats={snapshot.seats} reader={{ storyteller: true, settlement: true }}
        includeEntry={live && !seat ? undefined : includeEntry} />}
    </section>}
    <footer className="settlement-footer"><button className="button button--secondary" onClick={leave}>{guest ? t('结束游客体验') : t('返回大厅')}</button></footer>
  </div>;
}
