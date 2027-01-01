import { useCopy } from '../../../shared/i18n';
import { useState } from 'react';
import { BookOpen, Check, ChevronRight, Circle, Plus, Undo2 } from 'lucide-react';
import { STORYTELLER_SEAT } from '@ticktale/core';
import { Modal } from '../../../shared/ui/Modal';
import { LiveSeatButton } from '../../single-player/live-storytelling/LiveSeatButton';
import { useLive } from '../../single-player/live-storytelling/context';
import { remoteWriteBlocked, type RoomSnapshot, type Seat } from '../model';
import type { PanelProps } from '../panels/types';
import { playerName } from '../text/playerName';
import { dayBlocked, dayPanelBlocked, useLiveDay } from './LiveDayProvider';

type Side = 'actor' | 'target';

export function LivePair({ actor, target, active, onEdit }: {
  actor?: Seat | 'storyteller'; target?: Seat | 'storyteller'; active?: Side; onEdit?(side: Side): void;
}) {
  const { t } = useCopy();
  function pick(side: Side, seat?: Seat | 'storyteller') {
    const first = side === 'actor';
    const label = first ? t('提名人') : t('被提名人');
    const name = seat === 'storyteller' ? t('说书人') : seat && playerName(seat.number, seat.name);
    const content = <>
      <span>{label}</span>
      <span className="live-seat__number">{seat === 'storyteller' ? <BookOpen size={16} aria-hidden="true" /> : seat ? seat.number : <Plus size={16} aria-hidden="true" />}</span>
      <strong>{seat === 'storyteller' ? name : seat ? seat.name?.trim() || seat.number + '号' : t('选择玩家')}</strong>
    </>;
    if (!active) return <div className="live-nomination__pick" title={name}>{content}</div>;
    const question = first ? '谁发起提名？' : '提名谁？';
    return <button type="button" className="live-nomination__pick" aria-label={question} aria-description={name}
      title={name ?? question} aria-pressed={active === side}
      disabled={!onEdit || (!first && !actor)} onClick={() => onEdit?.(side)}>{content}</button>;
  }
  return <div className="voting-pair live-nomination">
    {pick('actor', actor)}<ChevronRight size={16} strokeWidth={1.75} aria-hidden="true" />{pick('target', target)}
  </div>;
}

function orderedSeats(snapshot: RoomSnapshot) {
  return [...snapshot.seats].sort((a, b) => a.number - b.number);
}

export function LiveNomination({ snapshot, send }: Pick<PanelProps, 'snapshot' | 'send'>) {
  const { t } = useCopy();
  const live = useLive()!;
  const day = useLiveDay()!;
  const [actor, setActor] = useState<number>();
  const [target, setTarget] = useState<number>();
  const [side, setSide] = useState<Side>('actor');
  const [error, setError] = useState('');
  const candidates = new Map(live.state.liveDay?.flatMap(({ self }) =>
    self.nominationCandidates?.length ? [[self.seat, self.nominationCandidates] as const] : []));
  const nominator = actor && candidates.has(actor) ? snapshot.seats.find(seat => seat.number === actor) : undefined;
  const nominees = nominator ? candidates.get(nominator.number)! : [];
  const nominee = target === STORYTELLER_SEAT && nominees.includes(target) ? 'storyteller'
    : snapshot.seats.find(seat => seat.number === target && nominees.includes(seat.number));
  const active = nominator ? side : 'actor';
  const blocked = day.busy || snapshot.paused || remoteWriteBlocked(snapshot);

  function choose(number: number) {
    setError('');
    if (active === 'actor') {
      setActor(number);
      if (target !== undefined && !candidates.get(number)?.includes(target)) setTarget(undefined);
      setSide('target');
    } else setTarget(number);
  }

  async function submit() {
    if (!nominator || !nominee || blocked) return;
    setError('');
    try {
      await day.submit(nominator.number, { type: 'nominate', nominee: nominee === 'storyteller' ? STORYTELLER_SEAT : nominee.number });
      setActor(undefined);
      setTarget(undefined);
      setSide('actor');
    } catch (cause) { setError(cause instanceof Error ? cause.message : '提名未提交，请重试。'); }
  }

  return <>
    <LivePair actor={nominator} target={nominee} active={active} onEdit={blocked ? undefined : setSide} />
    <div className="live-ballot-tools" role="status">
      {!candidates.size ? '当前无人可提名' : active === 'actor' ? '选择提名人'
        : nominee ? '请核对提名双方' : '选择被提名人'}
    </div>
    <div className="live-vote-list" role="group" aria-label={t('选择提名双方')}>
      {active === 'target' && nominees.includes(STORYTELLER_SEAT) &&
        <button type="button" className="live-seat" disabled={blocked} aria-pressed={nominee === 'storyteller'}
          onClick={() => choose(STORYTELLER_SEAT)}>
          <span className="live-seat__number"><BookOpen size={16} aria-hidden="true" /></span>{t('说书人')}
        </button>}
      {orderedSeats(snapshot).map(seat => {
        const first = seat === nominator;
        const second = seat === nominee;
        const eligible = active === 'actor' ? candidates.has(seat.number) : nominees.includes(seat.number);
        return <LiveSeatButton key={seat.id} seat={seat} disabled={blocked || !eligible}
          data-side={first ? 'actor' : second ? 'target' : undefined} onClick={() => choose(seat.number)}>
          {(first || second) && <small>{first && second ? '自提' : first ? t('提名人') : t('被提名人')}</small>}
        </LiveSeatButton>;
      })}
    </div>
    {error && <p role="alert">{error}</p>}
    <div className="voting-action-controls">
      <button type="button" className="button button--ghost" disabled={blocked}
        onClick={() => send({ type: 'endNominations' })}>{t('结束提名')}</button>
      <button type="button" className="button button--primary" disabled={blocked || !nominee} onClick={submit}>
        <Check size={16} />{t('确认提名')}
      </button>
    </div>
  </>;
}

export function LiveBallot({ snapshot }: { snapshot: RoomSnapshot }) {
  const { t } = useCopy();
  const live = useLive()!;
  const day = useLiveDay()!;
  const game = live.state.snapshot.game;
  const vote = game?.voting;
  const [consent, setConsent] = useState<number>();
  const [error, setError] = useState('');
  if (!game || !vote) return null;
  const blocked = day.busy || remoteWriteBlocked(snapshot) || dayBlocked(game);
  const pending = vote.order.slice(vote.cursor);
  const ballots = orderedSeats(snapshot).map(seat => {
    const number = seat.number;
    const index = vote.order.indexOf(number);
    const source = live.state.liveDay?.find(item => item.self.seat === number);
    const policy = source?.self.dayPolicy;
    const butler = source?.butlerVote;
    const hand = day.hands.findLast(hand => hand.seat === number) ?? vote.ballots.find(ballot => ballot.seat === number);
    const votes = hand?.votes ?? Number(!!(hand && 'raised' in hand && hand.raised));
    const dead = !seat.alive && policy?.consumeDeadVote !== false;
    const locked = index >= 0 && index < vote.cursor;
    const max = index < 0 ? 0 : policy?.maxVotesPerNomination ?? 1;
    const reason = !max ? '无投票权' : dead && seat.deadVoteUsed ? '死亡票已用完'
      : butler?.unlocked === false && !day.hands.some(hand => hand.seat === butler.master && hand.votes > 0)
        ? butler.master ? `等 ${butler.master} 号举手` : '尚无主人' : '';
    const needsConsent = !locked && !!votes && dead && !seat.deadVoteUsed && !hand?.useDeadVote;
    return { seat, number, locked, votes, dead, max, reason, needsConsent };
  });
  const last = day.hands.at(-1);
  const total = ballots.reduce((sum, entry) => sum + entry.votes, 0);

  async function count() {
    setError('');
    // An interruption may have killed someone whose hand was already up.
    const unconfirmed = ballots.find(item => item.needsConsent);
    if (unconfirmed) { setConsent(unconfirmed.number); return; }
    try { await day.count(); }
    catch (cause) { setError(cause instanceof Error ? cause.message : '计票已停止，请核对后继续。'); }
  }
  return <>
    <div className="live-ballot-tools">
      <span>{t('当前')} <output aria-label={t('暂记票数')}>{total} {t('票')}</output></span>
      <span>{t('门槛')} {vote.threshold ?? '—'} {t('票')}</span>
      <button type="button" className="text-button" disabled={blocked || !last} aria-label={t('撤销误录')}
        title={last ? '撤销 ' + last.seat + ' 号的操作' : undefined}
        onClick={() => { day.undo(); setError(''); }}><Undo2 size={15} />{t('撤销误录')}</button>
    </div>
    <div className="live-vote-list" role="group" aria-label={t('按座号记录举手')}>
      {ballots.map(({ seat, number, locked, votes, dead, max, reason, needsConsent }) => {
        const label = playerName(number, seat.name);
        function select(count: number) {
          setError('');
          if (count && dead) setConsent(number);
          else day.record({ seat: number, votes: count, useDeadVote: false });
        }
        return <div key={number} className="live-ballot" data-locked={locked}>
          <LiveSeatButton seat={seat} aria-pressed={votes > 0}
            disabled={blocked || locked || !max || (!!reason && !votes)}
            onClick={() => select(votes && !needsConsent ? 0 : 1)}>
            <small>{locked ? '已计 ' + votes + ' 票' : needsConsent ? '确认死亡票'
              : votes ? <>{votes > 1 && votes + ' 票'}<Check size={18} aria-label={t('已举手')} /></>
              : reason || (dead ? t('死亡票') : <Circle size={15} aria-label={t('未举手')} />)}</small>
          </LiveSeatButton>
          {max > 1 && !locked && <div className="live-vote-counts" role="group" aria-label={`${label}的票数`}>
            {Array.from({ length: max + 1 }, (_, n) => <button key={n} type="button"
              aria-pressed={votes === n} disabled={blocked || (!!reason && !!n)} onClick={() => select(n)}>{n}</button>)}
          </div>}
        </div>;
      })}
    </div>
    {error && <p role="alert">{error}</p>}
    {dayPanelBlocked(game) ? <button className="button button--primary" onClick={() => live.focus('decisions')}>{t('处理当前行动')}</button>
      : !!pending.length && <button className="button button--primary" disabled={blocked} onClick={count}>
        <span>{day.counting ? '计票中…' : '完成计票'}</span> · {total} {t('票')}
      </button>}
    {consent && pending.includes(consent) && !blocked && !live.isShielded() &&
      <Modal period="day" title={`使用 ${consent} 号的死亡票吗？`} onClose={() => setConsent(undefined)} footer={<>
        <button className="button button--secondary" onClick={() => {
          if (ballots.some(item => item.number === consent && item.needsConsent)) {
            day.record({ seat: consent, votes: 0, useDeadVote: false });
          }
          setConsent(undefined);
        }}>{t('否')}</button>
        <button className="button button--primary" onClick={() => {
          day.record({ seat: consent, votes: 1, useDeadVote: true });
          setConsent(undefined);
        }}>{t('是')}</button>
      </>}>请先取得玩家同意。计票时按实际票权结算。</Modal>}
  </>;
}
