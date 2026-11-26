import { playerName } from '../text/playerName';
import { useEffect, useId, useState } from 'react';
import type { ReactNode } from 'react';
import { Check, ChevronRight, Hand, Moon } from 'lucide-react';
import type { AskConfirm, PanelProps } from '../panels/types';
import { isStoryteller, remoteWriteBlocked, type RoomSnapshot } from '../model';
import { Clock } from '../panels/Clock';
import { PlayerSelection } from '../selection/SelectionChoices';

function nominationCandidates(snapshot: RoomSnapshot) {
  const me = snapshot.seats.find(seat => seat.id === snapshot.selfSeatId);
  if (snapshot.viewer !== 'player' || snapshot.phase !== 'day' || snapshot.dayStage !== 'nominations' || !me?.alive || snapshot.nominators.includes(me.id)) return [];
  return snapshot.seats.filter(seat => seat.playerId && !snapshot.nominated.includes(seat.id)).map(seat => seat.id);
}

function NominationForm({ snapshot, begin, send }: Pick<PanelProps, 'snapshot' | 'begin' | 'send'>) {
  const [target, setTarget] = useState('');
  const eligible = nominationCandidates(snapshot);
  const selected = eligible.includes(target) ? target : '';
  const blocked = snapshot.paused || remoteWriteBlocked(snapshot);
  useEffect(() => { if (target && !selected) setTarget(current => current === target ? '' : current); }, [target, selected]);
  return <>
    <PlayerSelection snapshot={snapshot} begin={begin} eligible={eligible} currentCandidates={nominationCandidates} selected={selected ? [selected] : []}
      label="选择要提名的玩家" disabled={blocked} onChange={([id]) => setTarget(id ?? '')} />
    <button className="button button--primary voting-action-wide" data-selection-submit disabled={blocked || !selected} onClick={() => {
      if (selected && send({ type: 'nominate', id: selected })) setTarget('');
    }}>发起提名</button>
  </>;
}

export function VotingPanel({ snapshot, send, begin, now, confirm, decisionCard }: PanelProps & { confirm?: AskConfirm; decisionCard?: ReactNode }) {
  const [deadVote, setDeadVote] = useState(false);
  const [rulesOpen, setRulesOpen] = useState(false);
  const rulesId = useId();
  const host = isStoryteller(snapshot);
  const manual = !!snapshot.manualProgression;
  const writeBlocked = snapshot.paused || remoteWriteBlocked(snapshot);
  const player = snapshot.viewer === 'player';
  const stage = snapshot.phase === 'day' ? snapshot.dayStage : null;
  const me = snapshot.seats.find(seat => seat.id === snapshot.selfSeatId);
  const voteThreshold = snapshot.voteThreshold ?? Math.ceil(snapshot.seats.filter(seat => seat.alive && seat.playerId).length / 2);
  const nomination = stage === 'accepting' || stage === 'debate' || stage === 'vote' ? snapshot.nomination : undefined;
  const nominators = new Set(snapshot.nominators);
  if (nomination) nominators.add(nomination.actorId);
  const nominationRounds = snapshot.seats.filter(seat => seat.playerId && (seat.alive || nominators.has(seat.id))).length;
  const result = stage && stage !== 'chat' ? snapshot.voteResults.at(-1) : undefined;
  const voter = snapshot.seats.find(seat => seat.id === nomination?.order[nomination.cursor]);
  const myTurn = player && !!me && voter?.id === me.id && stage === 'vote';
  const confirmed = !!me && !!nomination && Object.hasOwn(nomination.votes, me.id);
  const hand = me ? nomination?.hands?.[me.id] : undefined;
  const raised = confirmed ? !!nomination?.votes[me!.id] : !!hand?.raised;
  const canVote = player && !!me && stage === 'vote' && !!nomination?.order.includes(me.id) && !confirmed && !writeBlocked && (manual || !myTurn || !snapshot.deadline || snapshot.deadline > now);
  const butlerVote = snapshot.butlerVote;
  const deathConsent = deadVote || !!hand?.useDeadVote;
  const candidate = snapshot.seats.find(seat => seat.id === snapshot.candidateId);
  const names = (id?: string) => { const seat = snapshot.seats.find(item => item.id === id); return seat ? playerName(seat.number, seat.name) : '—'; };
  const votes = nomination ? Object.values(nomination.votes).filter(Boolean).length : result?.votes;
  const previousActorId = result?.actorId;
  const contestActorId = nomination?.actorId ?? previousActorId;
  const contestTargetId = nomination?.targetId ?? result?.targetId;
  const voters = nomination?.order.length || snapshot.seats.filter(seat => seat.playerId).length;
  const counted = nomination ? nomination.cursor : result ? voters : 0;
  const stageLabel = !stage ? '暂未开放' : { chat: '公聊', nominations: '等待提名', accepting: '正在受理提名', debate: '提名对话', vote: '逐座投票', execution: '处决裁定', complete: '今日已结束' }[stage];
  const timedStage = !manual && (stage === 'chat' || stage === 'nominations' || stage === 'debate' || stage === 'vote');
  const voteDetail = manual ? '调整举手后，点击待办中的确认投票按钮，逐座手动推进。' : '顺时针逐座确认；倒计时结束时，举手计一票，未举手不计票。';
  const resultLabel = (id: string, total: number) => id === snapshot.candidateId ? '暂列处决候选' : total < voteThreshold ? '票数不足' : '非唯一最高票';
  const notice = snapshot.network.connection !== 'connected' ? '连接尚未恢复，等待服务器同步' : snapshot.network.busy ? '操作已发送，等待服务器回应' : snapshot.paused ? '对局已暂停' : !stage ? '白天开放提名与投票' : stage === 'accepting' ? '正在核对本次提名' : stage === 'vote' ? myTurn ? '正在确认你的投票' : `正在确认 ${names(voter?.id)} 的投票` : stage === 'debate' ? '提名双方正在对话' : stage === 'nominations' ? result ? '本轮投票结束，等待新提名' : '等待玩家发起提名' : stage === 'execution' ? '投票已结束，等待处决裁定' : stage === 'complete' ? snapshot.executedToday ? '今日已发生处决，等待说书人进入夜晚' : '今日裁定已完成' : '公聊进行中';
  const detail = snapshot.network.connection !== 'connected' ? '服务器继续保留对局；重连后恢复最新票数与计票位置。' : snapshot.paused ? '恢复后继续当前阶段，举手状态与已确认票数保留。' : stage === 'vote' ? voteDetail : stage === 'accepting' ? '说书人确认受理并完成相关裁定后，再进入对话；现在尚未开票。' : stage === 'debate' ? '对话结束后开放举手，再按座位顺时针确认。' : result && stage !== 'complete' ? `${names(result.targetId)} · ${resultLabel(result.targetId, result.votes)}` : stage === 'complete' ? '等待说书人开启夜晚。' : '达到最低票数且为唯一最高票，才会成为处决候选。';
  useEffect(() => { setDeadVote(false); }, [nomination?.actorId, nomination?.targetId, snapshot.round, snapshot.selfSeatId]);
  const request: AskConfirm = (title, body, action) => confirm ? confirm(title, body, action) : action();

  const ballotControls = <>
    <button className="button button--primary voting-ballot-button" aria-pressed={raised} disabled={!canVote || butlerVote?.unlocked === false || (!me?.alive && (me?.deadVoteUsed || !deathConsent))} onClick={() => send({ type: 'vote', yes: true, useDeadVote: deathConsent })}><Hand size={17} aria-hidden="true" />举手{raised && <Check size={16} aria-hidden="true" />}</button>
    <button className="button button--secondary voting-ballot-button" aria-pressed={!raised} disabled={!canVote} onClick={() => send({ type: 'vote', yes: false })}>放下{!raised && <Check size={16} aria-hidden="true" />}</button>
  </>;
  let note: ReactNode = player ? null : !stage ? '当前阶段无需投票。' : host ? null : '等待说书人推进阶段。';
  let controls: ReactNode = stage === 'vote' && (player ? ballotControls : <span className="voting-action-placeholder">{manual ? '通过待办确认当前座位的投票' : '倒计时结束后自动确认，指针移至下一位'}</span>);
  const showDeathConsent = player && stage === 'vote' && me && !me.alive && !confirmed;
  if (player && stage === 'nominations') {
    note = !me ? '请先入座。' : !me.alive ? '死亡玩家不能发起提名，仍可使用剩余死亡票。' : snapshot.nominators.includes(me.id) ? '你今天已发起过提名，请等待其他玩家。' : '每人每天只能发起一次提名，同一玩家只能被提名一次。';
    controls = <NominationForm key={`${snapshot.round}:${snapshot.selfSeatId}`} snapshot={snapshot} begin={begin} send={send} />;
  } else if (player && stage === 'vote') {
    note = confirmed ? `你的结果已确认：${raised ? '举手，计 1 票' : '未举手，不计票'}，本轮不可再修改。` : !me ? '请先入座。' : showDeathConsent ? null : `${raised ? '已举手' : '未举手'} · ${myTurn ? manual ? '手动确认前仍可调整。' : '倒计时结束前仍可调整。' : '可提前举手，确认前可随时放下。'}`;
    if (!confirmed && butlerVote) note = butlerVote.unlocked ? '宿主已举手，本轮已解锁；确认前可举手或放下。' : butlerVote.master === null ? '尚未选择宿主，请等待说书人处理夜间选择。' : `等待宿主 ${names(butlerVote.master)} 首次举手。`;
  } else if (host && stage === 'chat') {
    controls = <><button className="button button--primary" disabled={writeBlocked} onClick={() => request('结束公聊', '确认结束公聊，进入提名阶段？', () => send({ type: 'nominations' }))}>进入提名</button>{!manual && <button className="button button--secondary" disabled={writeBlocked} onClick={() => send({ type: 'extend' })}>延长 60 秒</button>}</>;
  } else if (host && stage === 'nominations') {
    controls = <>{!manual && <button className="button button--secondary" disabled={writeBlocked} onClick={() => send({ type: 'lastCall' })}>最后提名（3 秒）</button>}<button className="button button--primary" disabled={writeBlocked} onClick={() => request('结束提名', '确认结束今日全部提名并进入处决裁定？', () => send({ type: 'endNominations' }))}>结束提名阶段</button></>;
  } else if (host && stage === 'debate') {
    controls = <button className="button button--primary voting-action-wide" disabled={writeBlocked} onClick={() => send({ type: 'startVote' })}>结束对话，进入投票</button>;
  } else if (host && stage === 'vote') {
    note = manual ? '尚未定票时可调整举手；手动确定当前座位后才会推进。' : '尚未定票时玩家可调整举手；倒计时到期自动定票，也可手动提前确定当前座位。';
    controls = <button className="button button--primary voting-action-wide" disabled={writeBlocked} onClick={() => send({ type: 'advanceVote' })}>确定本座并推进</button>;
  } else if (host && stage === 'execution') {
    note = '由服务器结算处决、死亡与胜负；结算完成后，再单独进入夜晚。';
    controls = <button className="button button--danger voting-action-wide" disabled={writeBlocked} onClick={() => request('结算今日处决', candidate ? `确认结算 ${names(candidate.id)} 的处决？死亡与胜负由服务器裁定。` : '确认今日无人处决并结算今日结果？', () => send({ type: 'execute' }))}>结算处决</button>;
  } else if (host && stage === 'complete') {
    controls = <button className="button button--primary voting-action-wide" disabled={writeBlocked} onClick={() => send({ type: 'night' })}><Moon size={16} />进入夜晚</button>;
  }

  return <div className="game-panel-body voting-panel" data-stage={stage ?? 'closed'}>
    <header className="voting-heading">
      <h2>提名与投票</h2>
      {timedStage ? <Clock deadline={snapshot.deadline} now={now} paused={snapshot.paused} disconnected={snapshot.network.connection !== 'connected'} label={stage === 'debate' ? '对话剩余' : stage === 'vote' ? '本座结算' : stage === 'chat' ? '公聊剩余' : '提名窗口'} /> : <span className={`voting-stage${snapshot.paused ? ' voting-stage--paused' : ''}`}>{snapshot.network.connection !== 'connected' ? '连接中断' : snapshot.paused ? '已暂停' : stageLabel}</span>}
      <button type="button" className="text-button voting-rules-toggle" aria-expanded={rulesOpen} aria-controls={rulesId} onClick={() => setRulesOpen(open => !open)}>规则说明</button>
    </header>
    <section id={rulesId} className="voting-rules-drawer" aria-label="提名与投票规则" hidden={!rulesOpen}>
      存活玩家每轮提名都可投票；每人每天只能发起一次提名、被提名一次。死亡玩家整局仅有一张死亡票，举手被计入时消耗，放下不消耗。
    </section>
    <section className="voting-session" aria-label="提名投票进程">
      <div className="voting-nomination-counts">
        <span>今日提名进度</span>
        <strong><output aria-label="当前提名次数" aria-live="off">{nominators.size}</output> / <span aria-label="总提名次数">{nominationRounds} 次</span></strong>
        {votes === undefined && <span><span>待处决门槛</span> <strong>{voteThreshold} 票</strong></span>}
      </div>
      {contestTargetId && <div className={`voting-pair${contestActorId ? '' : ' voting-pair--single'}`}>
        {contestActorId && <><div><span>{nomination ? '提名者' : '上轮提名者'}</span><strong className="nomination-actor" title={names(contestActorId)}>{names(contestActorId)}</strong></div><ChevronRight size={18} aria-hidden="true" /></>}
        <div><span>{nomination ? '被提名者' : '上轮被提名者'}</span><strong className="nomination-target" title={names(contestTargetId)}>{names(contestTargetId)}</strong></div>
      </div>}
      {votes !== undefined && <div className="voting-metrics">
        <div><span>{nomination ? '本轮票数' : '上轮票数'}</span><output aria-label={nomination ? '本轮票数' : '上轮票数'} aria-live="off">{votes} 票</output></div>
        <div><span>待处决最低票数</span><strong>{voteThreshold} <small>票</small></strong></div>
        <progress aria-label="本轮计票进度" value={counted} max={Math.max(1, voters)} />
      </div>}
      <div className={`voting-notice${myTurn ? ' voting-notice--mine' : ''}`} role="status" aria-label="投票阶段提示" aria-atomic="true"><strong title={notice}>{notice}</strong><span title={detail}>{detail}</span></div>
      {(note || controls) && <div className="voting-actions">
        {note && <div className="voting-action-note">{note}</div>}
        {showDeathConsent && <label className="checkbox-row voting-dead-consent"><input type="checkbox" checked={deathConsent} disabled={!canVote || me.deadVoteUsed} onChange={event => {
          const checked = event.target.checked;
          if (!checked && raised && !send({ type: 'vote', yes: false })) return;
          setDeadVote(checked);
        }} />{me.deadVoteUsed ? '死亡票已使用，本轮无法举手' : '使用死亡票（确认举手时消耗）'}</label>}
        {controls && <div className="voting-action-controls">{controls}</div>}
      </div>}
    </section>
    {stage !== 'complete' && <div className={`voting-candidate${candidate ? ' voting-candidate--active' : ''}`} role="status" aria-label="当前处决候选"><strong>{candidate ? `${names(candidate.id)} · 暂列处决候选` : '暂无处决候选'}</strong><span>{candidate ? '全部提名结束后，由说书人裁定。' : '需达到最低票数，且为唯一最高票；平票不处决。'}</span></div>}
    {decisionCard}
    <section className="voting-history" aria-label="今日投票记录"><h3>今日投票记录 <span>{snapshot.voteResults.length} 轮</span></h3><div className="voting-history-scroll" tabIndex={0} aria-label="投票记录列表">{!snapshot.voteResults.length ? <p className="voting-history-empty">投票完成后，结果会记录在这里。</p> : <ol>{[...snapshot.voteResults].reverse().map(result => <li key={result.targetId}><span className="voting-history-name" title={names(result.targetId)}>{names(result.targetId)}</span><strong>{result.votes} 票</strong><small className={result.targetId === snapshot.candidateId ? 'voting-history-leader' : ''}>{resultLabel(result.targetId, result.votes)}</small></li>)}</ol>}</div></section>
  </div>;
}
