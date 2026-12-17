import { Fragment, useState } from 'react';
import { ArrowRight, Check, Hand, Plus, Undo2 } from 'lucide-react';
import { Modal } from '../../../shared/ui/Modal';
import { LiveSeatButton } from '../../single-player/live-storytelling/LiveSeatButton';
import { useLive } from '../../single-player/live-storytelling/context';
import { remoteWriteBlocked, type RoomSnapshot } from '../model';
import type { PanelProps } from '../panels/types';
import { playerName } from '../text/playerName';
import { dayBlocked, useLiveDay } from './LiveDayProvider';

export function LiveNomination({ snapshot, begin }: Pick<PanelProps, 'snapshot' | 'begin'>) {
  const live = useLive()!;
  const day = useLiveDay()!;
  const [actor, setActor] = useState('');
  const [target, setTarget] = useState('');
  const [error, setError] = useState('');
  const eligible = live.state.liveDay?.filter(item => item.self.nominationCandidates?.length) ?? [];
  const nominees = eligible.find(item => String(item.self.seat) === actor)?.self.nominationCandidates?.map(String) ?? [];
  const nominator = nominees.length ? snapshot.seats.find(seat => seat.id === actor) : undefined;
  const nominee = nominees.includes(target) ? snapshot.seats.find(seat => seat.id === target) : undefined;
  const blocked = day.busy || remoteWriteBlocked(snapshot);
  if (!eligible.length) return <div className="voting-action-note">当前无人可提名。</div>;

  async function submit() {
    if (!nominator || !nominee || blocked) return;
    setError('');
    try {
      await day.submit(nominator.number, { type: 'nominate', nominee: nominee.number });
      setActor('');
      setTarget('');
    } catch (cause) { setError(cause instanceof Error ? cause.message : '提名未提交，请重试。'); }
  }

  return <>
    <div className="voting-pair live-nomination">
      {[nominator, nominee].map((seat, i) => {
        const title = i ? '提名谁？' : '谁发起提名？';
        return <Fragment key={title}>
          {i === 1 && <ArrowRight size={18} aria-hidden="true" />}
          <button type="button" className="live-nomination__pick" aria-label={title}
            data-selected={!!seat} title={seat ? playerName(seat.number, seat.name) : title}
            disabled={blocked || (i === 1 && !nominator)} onClick={event => begin({
              kind: 'players', count: 1, title, showAvatars: true, finishOnPick: true, trigger: event.currentTarget,
              eligible: i ? nominees : eligible.map(item => String(item.self.seat)),
              complete: ([id]) => {
                if (!id) return;
                if (i) setTarget(id);
                else { setActor(id); setTarget(''); }
                setError('');
              },
            })}>
            <span>{i ? '被提名人' : '提名人'}</span>
            <span className="live-seat__number">{seat ? seat.number : <Plus size={19} aria-hidden="true" />}</span>
            <strong>{seat ? seat.name || `${seat.number}号` : '选择玩家'}</strong>
          </button>
        </Fragment>;
      })}
    </div>
    {error && <p role="alert">{error}</p>}
    <button type="button" className="button button--primary" disabled={blocked || !nominee} onClick={submit}><Check size={16} />确认提名</button>
  </>;
}

export function LiveBallot({ snapshot }: { snapshot: RoomSnapshot }) {
  const live = useLive()!;
  const day = useLiveDay()!;
  const game = live.state.snapshot.game;
  const vote = game?.voting;
  const [consent, setConsent] = useState<number>();
  const [error, setError] = useState('');
  if (!game || !vote) return null;
  const blocked = day.busy || remoteWriteBlocked(snapshot) || dayBlocked(game);
  const pending = vote.order.slice(vote.cursor);
  const ballots = vote.order.map((number, index) => {
    const seat = snapshot.seats.find(seat => seat.number === number)!;
    const source = live.state.liveDay?.find(item => item.self.seat === number);
    const policy = source?.self.dayPolicy;
    const butler = source?.butlerVote;
    const hand = day.hands.findLast(hand => hand.seat === number) ?? vote.ballots.find(ballot => ballot.seat === number);
    const votes = hand?.votes ?? Number(!!(hand && 'raised' in hand && hand.raised));
    const dead = !seat.alive && policy?.consumeDeadVote !== false;
    const locked = index < vote.cursor;
    const max = policy?.maxVotesPerNomination ?? 1;
    const reason = dead && seat.deadVoteUsed ? '死亡票已用完'
      : butler?.unlocked === false && !day.hands.some(hand => hand.seat === butler.master && hand.votes > 0)
        ? butler.master ? `等 ${butler.master} 号举手` : '尚无主人' : '';
    const needsConsent = !locked && !!votes && dead && !seat.deadVoteUsed && !hand?.useDeadVote;
    return { seat, number, locked, votes, dead, max, reason, needsConsent };
  });
  const last = day.hands.at(-1);
  const next = ballots[vote.cursor];

  async function count(all: boolean) {
    setError('');
    // An interruption may have killed someone whose hand was already up.
    const unconfirmed = ballots.find(item => item.needsConsent);
    if (unconfirmed) { setConsent(unconfirmed.number); return; }
    try { await day.count(all); }
    catch (cause) { setError(cause instanceof Error ? cause.message : '计票已停止，请核对后继续。'); }
  }
  return <>
    <div className="live-tally">
      <div><span>暂记票数</span><output aria-label="暂记票数">{ballots.reduce((sum, entry) => sum + entry.votes, 0)} 票</output></div>
      <div><span>处决门槛</span><strong>{vote.threshold ?? '—'} 票</strong></div>
      <div><span>已计座位</span><strong>{vote.cursor} / {vote.order.length}</strong></div>
      <progress aria-label="本轮计票进度" value={vote.cursor} max={Math.max(1, vote.order.length)} />
    </div>
    <div className="live-ballot-tools">
      <span role="status">{next ? `下一席 · ${playerName(next.number, next.seat.name)}` : '已计完所有座位'}</span>
      {last && <button type="button" className="text-button" disabled={blocked}
        onClick={() => { day.undo(); setError(''); }}><Undo2 size={15} />撤销误录 · {last.seat} 号{last.votes ? `举手 ${last.votes} 票` : '放下'}</button>}
    </div>
    <div className="live-seats live-ballots" role="group" aria-label="按计票顺序记录举手">
      {ballots.map(({ seat, number, locked, votes, dead, max, reason, needsConsent }) => {
        const label = playerName(number, seat.name);
        function select(count: number) {
          setError('');
          if (count && dead) setConsent(number);
          else day.record({ seat: number, votes: count, useDeadVote: false });
        }
        return <div key={number} className="live-ballot" data-locked={locked}>
          <LiveSeatButton seat={seat} aria-current={pending[0] === number ? 'step' : undefined} aria-pressed={votes > 0}
            disabled={blocked || locked || !max || (!!reason && !votes)}
            onClick={() => select(votes && !needsConsent ? 0 : 1)}>
            <small>{locked ? <Check size={13} /> : votes > 0 && <Hand size={13} />}{locked ? `已计 ${votes} 票` : needsConsent ? '确认死亡票' : votes ? `${votes} 票` : reason || (dead ? '死亡票' : '未举手')}</small>
          </LiveSeatButton>
          {max > 1 && !locked && <div className="live-vote-counts" role="group" aria-label={`${label}的票数`}>
            {Array.from({ length: max + 1 }, (_, n) => <button key={n} type="button"
              aria-pressed={votes === n} disabled={blocked || (!!reason && !!n)} onClick={() => select(n)}>{n}</button>)}
          </div>}
        </div>;
      })}
    </div>
    {error && <p role="alert">{error}</p>}
    {day.counting ? <button className="button button--secondary" onClick={day.stop}>暂停计票</button>
      : dayBlocked(game) ? <button className="button button--primary" onClick={() => live.focus('decisions')}>处理当前行动</button>
      : !!pending.length && <div className="voting-action-controls">
        <button className="button button--secondary" disabled={blocked} onClick={() => count(false)}>计入下一席</button>
        <button className="button button--primary" disabled={blocked} onClick={() => count(true)}>完成计票</button>
      </div>}
    {consent && pending.includes(consent) && !blocked && !live.isShielded() &&
      <Modal period="day" title={`使用 ${consent} 号的死亡票吗？`} onClose={() => setConsent(undefined)} footer={<>
        <button className="button button--secondary" onClick={() => {
          if (ballots.some(item => item.number === consent && item.needsConsent)) {
            day.record({ seat: consent, votes: 0, useDeadVote: false });
          }
          setConsent(undefined);
        }}>否</button>
        <button className="button button--primary" onClick={() => {
          day.record({ seat: consent, votes: 1, useDeadVote: true });
          setConsent(undefined);
        }}>是</button>
      </>}>请先取得玩家同意。计票时按实际票权结算。</Modal>}
  </>;
}
