import { useCopy, getCopy } from '../../../shared/i18n';
import { useDeadlinePassed } from '../roomTime';
import { useEffect, useState, type ReactNode } from 'react';
import { BookOpen, ChevronRight, Hand, Moon, Vote } from 'lucide-react';
import { Avatar } from '../../../shared/ui/Avatar';
import { Modal } from '../../../shared/ui/Modal';
import type { AskConfirm, PanelProps } from '../panels/types';
import { isStoryteller, remoteWriteBlocked, type DayStage, type RoomSnapshot, type Seat } from '../model';
import { Clock } from '../panels/Clock';
import { PlayerSelection } from '../selection/SelectionChoices';
import { playerName, STORYTELLER_ID } from '../text/playerName';
import { votingHistory } from './votingHistory';
import { useLive } from '../../single-player/live-storytelling/context';
import { LiveUndo } from '../../single-player/live-storytelling/LiveUndo';
import { dayPanelBlocked, useLiveDay } from './LiveDayProvider';
import { LiveBallot, LiveNomination, LivePair } from './LiveVoting';
import { LiveInitiative, useLiveInitiatives } from './LiveInitiative';

function seatLabel(seat?: Seat) {
  return seat ? playerName(seat.number, seat.name) : '—';
}

function nameOf(snapshot: RoomSnapshot, id: string) {
  if (id === STORYTELLER_ID) return getCopy().t('说书人');
  return seatLabel(snapshot.seats.find(item => item.id === id));
}

function NominationPlayer({ seat, side, storyteller }: { seat?: Seat; side: 'actor' | 'target'; storyteller?: boolean }) {
  const { t } = useCopy();
  const name = storyteller ? t('说书人') : seatLabel(seat);
  return <div className={`voting-player nomination-${side}`}>
    <strong title={name}><span className="sr-only">{side === 'actor' ? t('提名者') : t('被提名者')}</span>{name}</strong>
    {storyteller && <BookOpen size={42} strokeWidth={1.4} aria-hidden="true" />}
    {seat && <Avatar profile={{ displayName: seat.name?.trim() || name, avatar: seat.avatar }} size={64} />}
  </div>;
}

function nominationCandidates(snapshot: RoomSnapshot) {
  if (isStoryteller(snapshot) && snapshot.phase === 'day' && snapshot.dayStage === 'nominations') return snapshot.nominationCandidates ?? [];
  const me = snapshot.seats.find(seat => seat.id === snapshot.selfSeatId);
  if (snapshot.viewer !== 'player' || snapshot.phase !== 'day' || snapshot.dayStage !== 'nominations' || !me) return [];
  if (snapshot.nominationCandidates !== undefined) return snapshot.nominationCandidates;
  const policy = snapshot.dayPolicy;
  const allowWhileDead = policy?.allowWhileDead === true;
  if (!me.alive && !allowWhileDead) return [];
  const maxPerDay = policy?.maxNominationsPerDay ?? 1;
  const usedToday = snapshot.nominators.filter(id => id === me.id).length;
  if (usedToday >= maxPerDay) return [];
  return snapshot.seats.filter(seat => seat.playerId && !snapshot.nominated.includes(seat.id)).map(seat => seat.id);
}

const playerCandidates = (snapshot: RoomSnapshot) => nominationCandidates(snapshot).filter(id => id !== STORYTELLER_ID);

function NominationForm({ snapshot, begin, send }: Pick<PanelProps, 'snapshot' | 'begin' | 'send'>) {
  const { t } = useCopy();
  const [target, setTarget] = useState('');
  const eligible = nominationCandidates(snapshot);
  const players = eligible.filter(id => id !== STORYTELLER_ID);
  const selected = eligible.includes(target) ? target : '';
  const storyteller = selected === STORYTELLER_ID;
  const canChooseStoryteller = eligible.includes(STORYTELLER_ID);
  const blocked = snapshot.paused || remoteWriteBlocked(snapshot);
  const me = snapshot.seats.find(seat => seat.id === snapshot.selfSeatId);
  const policy = snapshot.dayPolicy;
  const remaining = Math.max(0, (policy?.maxNominationsPerDay ?? 1) - snapshot.nominators.filter(id => id === me?.id).length);
  const golem = snapshot.myRole?.roleId === 'Golem';
  const note = isStoryteller(snapshot) ? '本轮由说书人发起提名。'
    : !me ? '请先入座。'
    : golem && !remaining ? '你已经用过本局唯一的提名机会。'
    : !me.alive && !policy?.allowWhileDead ? '你已死亡，无法提名。'
    : policy?.allowWhileDead && policy.maxNominationsPerDay > 1
      ? `${remaining ? `今天还可提名 ${remaining} 次` : '今天的提名机会已用完'}，每轮最多投 ${policy.maxVotesPerNomination} 票。`
    : policy?.maxNominationsPerDay === 0 ? '你今天无法提名。'
    : !remaining ? '你今天已经提名过了。'
    : !eligible.length ? '今天已无人可提名。'
    : storyteller ? '处决说书人将决定本局胜负。'
    : golem ? '你整局只能提名一次。被提名的玩家若不是恶魔，就会立即死亡。'
    : null;
  useEffect(() => { if (target && !selected) setTarget(current => current === target ? '' : current); }, [target, selected]);
  return <>
    {note && <div className="voting-action-note">{note}</div>}
    {eligible.length > 0 && <div className="voting-action-controls">
      {players.length > 0 && <PlayerSelection snapshot={snapshot} begin={request => begin({ ...request, showAvatars: true })}
        eligible={players} currentCandidates={playerCandidates} selected={selected && !storyteller ? [selected] : []}
        label={t('你想提名谁？')} disabled={blocked} onChange={([id]) => setTarget(id ?? '')} />}
      {canChooseStoryteller && <button type="button" className="button button--secondary" disabled={blocked}
        aria-pressed={storyteller} onClick={() => setTarget(storyteller ? '' : STORYTELLER_ID)}>
        <BookOpen size={16} aria-hidden="true" />{t('说书人')}
      </button>}
      <button className={`button button--primary${canChooseStoryteller ? '' : ' voting-action-wide'}`} data-selection-submit disabled={blocked || !selected} onClick={() => {
        if (selected && send({ type: 'nominate', id: selected })) setTarget('');
      }}>{storyteller ? '提名说书人' : selected ? `提名 ${snapshot.seats.find(seat => seat.id === selected)?.number} 号` : t('发起提名')}</button>
    </div>}
  </>;
}

function Ballot({ snapshot, send, now }: Pick<PanelProps, 'snapshot' | 'send' | 'now'>) {
  const { t } = useCopy();
  const deadlinePassed = useDeadlinePassed(now, snapshot.deadline || undefined);
  const [deadVote, setDeadVote] = useState(false);
  const me = snapshot.seats.find(seat => seat.id === snapshot.selfSeatId);
  const { nomination, butlerVote, dayPolicy } = snapshot;
  if (!me || !nomination) return null;
  const index = nomination.order.indexOf(me.id);
  const confirmed = Object.hasOwn(nomination.votes, me.id);
  const hand = nomination.hands?.[me.id];
  const raised = confirmed ? !!nomination.votes[me.id] : !!hand?.raised;
  const myVotes = (confirmed ? nomination.voteCounts?.[me.id] : hand?.votes) ?? (raised ? 1 : 0);
  const maxVotes = dayPolicy?.maxVotesPerNomination ?? 1;
  const needsDeadVote = !me.alive && dayPolicy?.consumeDeadVote !== false;
  const deathConsent = deadVote || !!hand?.useDeadVote;
  const expired = !snapshot.manualProgression && index === nomination.cursor && deadlinePassed;
  const blocked = confirmed || index < nomination.cursor || expired || snapshot.paused || remoteWriteBlocked(snapshot);
  const cannotRaise = blocked || !maxVotes || butlerVote?.unlocked === false || (needsDeadVote && (me.deadVoteUsed || !deathConsent));

  let note: ReactNode = maxVotes > 1 ? t('计票前，你可以随时调整票数。') : t('计票前，你可以随时举手或放下。');
  if (confirmed) {
    note = myVotes > 0 && nomination.visibility === 'blind' && butlerVote
      ? '已记录你的举手。' : myVotes > 0 ? `你已投出 ${myVotes} 票。` : '本轮你未投票。';
  } else if (needsDeadVote && me.deadVoteUsed) {
    note = '你的死亡票已用完。';
  } else if (index < 0 || !maxVotes) {
    return <div className="voting-action-note">{t('本轮你无法投票。')}</div>;
  } else if (needsDeadVote) {
    note = <label className="checkbox-row"><input type="checkbox" checked={deathConsent} disabled={blocked} onChange={event => {
      const checked = event.target.checked;
      if (!checked && raised && !send({ type: 'vote', yes: false })) return;
      setDeadVote(checked);
    }} />{t('使用死亡票（计票时消耗）')}</label>;
  } else if (butlerVote?.unlocked === false) {
    note = butlerVote.master === null ? '你尚未选定主人。' : `你的主人 ${nameOf(snapshot, butlerVote.master)} 举手后，你才能举手。`;
  } else if (expired || snapshot.paused || snapshot.network.connection !== 'connected') {
    note = null;
  } else if (me.alive && snapshot.seats.filter(seat => seat.alive).length >= 5
    && [snapshot.myRole?.roleId, snapshot.myRole?.abilityRoleId, ...(snapshot.myRole?.abilityRoleIds ?? [])]
      .some(id => id?.toLowerCase() === 'zealot')) {
    note = '狂热者能力生效时，至少五人存活就必须为每次提名举手。';
  }

  return <>
    {note && <div className="voting-action-note" role="status">{note}</div>}
    <div className="voting-action-controls">
      {maxVotes > 1 ? Array.from({ length: maxVotes + 1 }, (_, count) => (
        <button key={count} className={`button ${count > 0 ? 'button--primary' : 'button--secondary'} voting-ballot-button`}
          aria-pressed={myVotes === count} disabled={count > 0 ? cannotRaise : blocked}
          onClick={() => send({ type: 'vote', value: count, yes: count > 0, useDeadVote: needsDeadVote && deathConsent })}>
          {count > 0 && <Hand size={17} />}{count === 0 ? '不投票' : `投 ${count} 票`}
        </button>
      )) : <>
        <button className="button button--primary voting-ballot-button" aria-pressed={raised} disabled={cannotRaise}
          onClick={() => send({ type: 'vote', yes: true, useDeadVote: needsDeadVote && deathConsent })}><Hand size={17} />{t('举手')}</button>
        <button className="button button--secondary voting-ballot-button" aria-pressed={!raised} disabled={blocked}
          onClick={() => send({ type: 'vote', yes: false })}>{t('放下')}</button>
      </>}
    </div>
  </>;
}

type VotingProps = PanelProps & { confirm?: AskConfirm; decisionCard?: ReactNode };

function storytellerControls({ snapshot, send, confirm }: VotingProps) {
  const manual = snapshot.manualProgression;
  const blocked = snapshot.paused || remoteWriteBlocked(snapshot);
  const execute = () => {
    const body = snapshot.candidateId ? `确认处决 ${nameOf(snapshot, snapshot.candidateId)}？` : '确认今天无人被处决？';
    const submit = () => send({ type: 'execute' });
    if (confirm) confirm(snapshot.candidateId ? '确认处决' : '今日无人被处决', body, submit);
    else submit();
  };
  switch (snapshot.dayStage) {
    case 'chat': return <>
      <button className="button button--primary" disabled={blocked} onClick={() => send({ type: 'nominations' })}>{getCopy().t('开放提名')}</button>
      {!manual && <button className="button button--secondary" disabled={blocked} onClick={() => send({ type: 'extend' })}>{getCopy().t('延长 60 秒')}</button>}
    </>;
    case 'nominations': return <>
      {!manual && <button className="button button--secondary" disabled={blocked} onClick={() => send({ type: 'lastCall' })}>{getCopy().t('最后提名（3 秒）')}</button>}
      <button className="button button--primary" disabled={blocked} onClick={() => send({ type: 'endNominations' })}>{getCopy().t('结束提名')}</button>
    </>;
    case 'debate': return <button className="button button--primary" disabled={blocked} onClick={() => send({ type: 'startVote' })}>{getCopy().t('开始投票')}</button>;
    case 'vote': return <button className="button button--primary" disabled={blocked} onClick={() => send({ type: 'advanceVote' })}>{getCopy().t('确认计票')}</button>;
    case 'execution': return <button className="button button--danger" disabled={blocked} onClick={execute}>{snapshot.candidateId ? '确认处决' : '确认无人被处决'}</button>;
    case 'complete': return <button className="button button--primary" disabled={blocked} onClick={() => send({ type: 'night' })}><Moon size={16} />{getCopy().t('进入夜晚')}</button>;
    default: return null;
  }
}

const stages = {
  chat: '公聊', nominations: '开放提名', accepting: '确认提名', debate: '提名辩论',
  vote: '计票', execution: '处决', complete: '白天结束',
};
const timers: Partial<Record<DayStage, string>> = { chat: '公聊剩余', nominations: '提名剩余', debate: '辩论剩余', vote: '计票剩余' };

function LiveHistory({ count, last, children }: { count: number; last?: string; children: ReactNode }) {
  const { t } = useCopy();
  const [open, setOpen] = useState(false);
  return <div className="live-history">
    <button type="button" aria-haspopup="dialog" disabled={!count} onClick={() => setOpen(true)}>
      {t('今日投票记录 ·')} {count} 轮
      {last && <><span>{last}</span><ChevronRight size={15} aria-hidden="true" /></>}
    </button>
    {open && <Modal title={t('今日投票记录')} onClose={() => setOpen(false)}>{children}</Modal>}
  </div>;
}

export function VotingPanel(props: VotingProps) {
  const { t, label, phase, nomination: nominationLabel } = useCopy();
  const { snapshot, now, decisionCard } = props;
  const live = useLive();
  const initiatives = useLiveInitiatives(snapshot);
  const day = useLiveDay();
  const game = live?.state.snapshot.game;
  const paused = !!game && dayPanelBlocked(game);
  const host = isStoryteller(snapshot);
  const player = snapshot.viewer === 'player';
  const stage = snapshot.phase === 'day' ? snapshot.dayStage : null;
  const nomination = stage === 'accepting' || stage === 'debate' || stage === 'vote' ? snapshot.nomination : undefined;
  const voting = stage === 'vote';
  const voterId = voting && nomination ? nomination.order[nomination.cursor] : undefined;
  const myTurn = player && !!voterId && voterId === snapshot.selfSeatId;
  const blind = nomination?.visibility === 'blind';
  const concealed = (blind || !!snapshot.tallyConcealed) && !host;
  const threshold = snapshot.voteThreshold ?? Math.ceil(snapshot.seats.filter(seat => seat.alive && seat.playerId).length / 2);
  const history = stage && stage !== 'chat' && !concealed ? votingHistory(snapshot, threshold) : [];
  const latest = history.at(-1);
  const last = !live && stage === 'nominations' ? latest : undefined;
  const pair = nomination ?? last;
  // A player may nominate twice. Only the target is unique for the day.
  const round = Math.max(snapshot.nominated.length, snapshot.nominators.length, snapshot.voteResults.length)
    + Number(!!nomination && !snapshot.nominated.includes(nomination.targetId));
  const votes = nomination ? Object.entries(nomination.votes).reduce((sum, [id, voted]) =>
    sum + (voted ? nomination.voteCounts?.[id] ?? 1 : 0), 0) : last?.votes;
  const candidate = !concealed && stage && stage !== 'complete' && stage !== 'chat' ? snapshot.candidateId : null;
  const candidateVotes = history.find(item => item.targetId === candidate)?.votes;
  const liveRound = !!live && (stage === 'nominations' || stage === 'accepting' || stage === 'debate' || voting);
  const showCandidate = !concealed && stage !== 'complete' && (liveRound || candidate || history.length > 0 || stage === 'execution');
  const tallyLabel = nomination ? t('本轮票数') : t('上轮票数');
  const interrupted = snapshot.network.connection !== 'connected' ? t('连接中断，正在重连。')
    : live && paused ? voting ? '计票暂停' : '请处理当前行动'
    : snapshot.paused ? `${voting ? t('投票') : t('对局')}暂停 · 等待声明裁定` : null;
  const timer = !interrupted && !snapshot.manualProgression && snapshot.deadline && stage ? timers[stage] : null;
  const notice = live && paused && voting && nomination?.cursor ? `已计至 ${snapshot.seats.find(seat => seat.id === nomination.order[nomination.cursor - 1])?.number} 号。`
    : interrupted || (live && voterId) ? null
    : voting && voterId ? myTurn ? t('正在为你计票') : `${t('正在计票')} · ${nameOf(snapshot, voterId)}`
    : stage === 'accepting' ? host ? t('请在「能力决策」中确认提名。') : t('等待说书人确认提名')
    : stage === 'debate' ? t('请提名双方发言。')
    : stage === 'execution' && !host ? t('等待说书人宣布处决结果')
    : stage === 'complete' && snapshot.executedToday ? t('今天已有人被处决。') : null;
  const hostNomination = host && stage === 'nominations' && !!snapshot.nominationCandidates?.length;
  const controls = host && stage && !(live && (voting || (stage === 'nominations' && !hostNomination) || paused || day?.busy)) ? storytellerControls(props) : null;
  const candidateRow = showCandidate && <div className={`voting-candidate${candidate ? ' voting-candidate--active' : ''}`} role="status" aria-label={t('当前处决候选')}>
    <strong>{candidate ? `待处决 · ${nameOf(snapshot, candidate)}${candidateVotes === undefined ? '' : ` · ${candidateVotes} 票`}` : '暂无人待处决'}</strong>
  </div>;
  const records = history.length > 0 && <div className="voting-history-scroll" tabIndex={0} aria-label={t('投票记录列表')}>
    <ol>{history.slice().reverse().map(item => <li key={item.targetId}>
      <span className="voting-history-name" title={nameOf(snapshot, item.targetId)}>{nameOf(snapshot, item.targetId)}</span>
      <strong>{item.votes} {t('票')}</strong>
      <small className={item.targetId === candidate ? 'voting-history-leader' : ''}>{item.label}</small>
    </li>)}</ol>
  </div>;

  return <div className="game-panel-body voting-panel" data-live={live ? true : undefined} data-live-round={liveRound || undefined} data-stage={stage ?? 'closed'}>
    <header className="voting-heading">
      <h2>{t('提名投票')}</h2>
      {timer ? <Clock deadline={snapshot.deadline} now={now} paused={false} disconnected={false} label={label(timer)} />
        : <span role="status" className={`voting-stage${interrupted ? ' voting-stage--paused' : ''}`}>{interrupted ?? (stage ? (live && stage === 'chat' ? t('自由讨论') : label(stages[stage])) : t('暂未开放'))}</span>}
      {live && stage && <div className="live-header-tools" role="group" aria-label={t('投票操作')}>
        <LiveUndo blocked={remoteWriteBlocked(snapshot)} />
        <LiveInitiative snapshot={snapshot} begin={props.begin} choices={initiatives} />
      </div>}
    </header>
    <section className="voting-session" aria-label={t('提名投票进程')}>
      {live && stage === 'chat' && !interrupted && <div className="live-voting-start">
        <Vote size={44} strokeWidth={1.2} aria-hidden="true" />
        <strong>{phase(false, snapshot.round)} · {t('自由讨论')}</strong>
        <p>讨论结束后开放提名，依次记录提名人和被提名人。</p>
        {initiatives.some(item => item.kinds.length) && <button type="button" className="button button--secondary"
          onClick={() => live.focus('decisions')}>{t('查看白天行动卡')}</button>}
      </div>}
      {live && nomination && <LivePair actor={nomination.actorId === STORYTELLER_ID ? 'storyteller' : snapshot.seats.find(seat => seat.id === nomination.actorId)}
        target={nomination.targetId === STORYTELLER_ID ? 'storyteller' : snapshot.seats.find(seat => seat.id === nomination.targetId)} />}
      {blind && voting && <p className="voting-blind-banner" role="status">{host
        ? (live ? '本轮盲投，请让玩家闭眼投票，暂不公布票数。' : '本轮盲投，只有你能看到举手和票数。')
        : '本轮盲投，你看不到他人的举手和票数。'}</p>}
      {!live && pair && <>
        <div className="voting-round" aria-label={t('当前提名次数')}>{nominationLabel(round)}</div>
        {pair.actorId && <div className="voting-pair voting-pair--players">
          <NominationPlayer seat={snapshot.seats.find(seat => seat.id === pair.actorId)} storyteller={pair.actorId === STORYTELLER_ID} side="actor" />
          <ChevronRight size={18} aria-hidden="true" />
          <NominationPlayer seat={snapshot.seats.find(seat => seat.id === pair.targetId)} storyteller={pair.targetId === STORYTELLER_ID} side="target" />
        </div>}
      </>}
      {!concealed && votes !== undefined && (voting || last) && !(live && voting) && <div className="voting-metrics">
        <div><span>{tallyLabel}</span><output aria-label={tallyLabel} aria-live="off">{votes} {t('票')}</output></div>
        <div><span>{t('处决门槛')}</span><strong>{nomination ? threshold : last?.threshold} <small>{t('票')}</small></strong></div>
      </div>}
      {voting && nomination && !live && <div className="voting-progress">
        <progress aria-label={t('本轮计票进度')} value={nomination.cursor} max={Math.max(1, nomination.order.length)} />
      </div>}
      {stage === 'execution' && candidateRow}
      {notice && <div className={`voting-notice${myTurn ? ' voting-notice--mine' : ''}`} role="status" aria-label={t('投票阶段提示')}>
        <strong>{notice}</strong>
      </div>}
      {((player && stage === 'nominations') || (hostNomination && !paused)) && <NominationForm key={`${snapshot.round}:${snapshot.selfSeatId}`} {...props} />}
      {player && voting && nomination && <Ballot key={`${snapshot.round}:${nomination.targetId}:${snapshot.selfSeatId}`} {...props} />}
      {live && stage === 'nominations' && !hostNomination && !paused && <LiveNomination key={snapshot.round} {...props} />}
      {live && voting && nomination && <LiveBallot key={game?.voting?.id} snapshot={snapshot} />}
      {live && stage && !voting && paused && <button className="button button--primary" onClick={() => live.focus('decisions')}>{t('处理当前行动')}</button>}
      {controls && <div className="voting-action-controls">{controls}</div>}
    </section>
    {stage !== 'execution' && candidateRow}
    {decisionCard}
    {live ? (liveRound || latest) && <LiveHistory count={history.length}
      last={latest && `上轮 ${nameOf(snapshot, latest.targetId)} · ${latest.votes} 票`}>
      {records}
    </LiveHistory> : records && <section className="voting-history" aria-label={t('今日投票记录')}>
      <h3>{t('今日投票记录')} <span>{history.length} 轮</span></h3>
      {records}
    </section>}
  </div>;
}
