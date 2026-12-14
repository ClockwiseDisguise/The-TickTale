import { playerName } from '../text/playerName';
import { useEffect, useState } from 'react';
import type { ReactNode } from 'react';
import { ChevronRight, Hand, Moon } from 'lucide-react';
import { phoneViewportQuery, useViewportMatch } from '../../../shared/useViewportMatch';
import { Disclosure } from '../../../shared/ui/Disclosure';
import type { AskConfirm, PanelProps } from '../panels/types';
import { isStoryteller, remoteWriteBlocked, type RoomSnapshot } from '../model';
import { Clock } from '../panels/Clock';
import { PlayerSelection } from '../selection/SelectionChoices';

function nominationCandidates(snapshot: RoomSnapshot) {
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
  const phone = useViewportMatch(phoneViewportQuery);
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
  const myVotes = confirmed
    ? (nomination?.voteCounts?.[me!.id] ?? (raised ? 1 : 0))
    : (hand?.votes ?? (raised ? 1 : 0));
  const dayPolicy = snapshot.dayPolicy;
  const maxVotes = dayPolicy?.maxVotesPerNomination ?? 1;
  const needsDeadVote = !me?.alive && dayPolicy?.consumeDeadVote !== false;
  const isBlind = nomination?.visibility === 'blind' || snapshot.tallyConcealed === true;
  const concealTally = isBlind && !host;
  const canVote = player && !!me && stage === 'vote' && !!nomination?.order.includes(me.id) && !confirmed && !writeBlocked && (manual || !myTurn || !snapshot.deadline || snapshot.deadline > now);
  const butlerVote = snapshot.butlerVote;
  const deathConsent = deadVote || !!hand?.useDeadVote;
  const candidate = snapshot.seats.find(seat => seat.id === snapshot.candidateId);
  const names = (id?: string) => { const seat = snapshot.seats.find(item => item.id === id); return seat ? playerName(seat.number, seat.name) : '—'; };
  const votes = nomination
    ? Object.entries(nomination.votes).reduce((sum, [seatId, voted]) => sum + (voted ? (nomination.voteCounts?.[seatId] ?? 1) : 0), 0)
    : result?.votes;
  const voters = nomination?.order.length || snapshot.seats.filter(seat => seat.playerId).length;
  const counted = nomination ? nomination.cursor : result ? voters : 0;
  const stageLabel = !stage ? '暂未开放' : { chat: '公聊', nominations: '等待提名', accepting: '正在确认提名', debate: '提名对话', vote: '逐座投票', execution: '处决裁定', complete: '今日已结束' }[stage];
  const timedStage = !manual && (stage === 'chat' || stage === 'nominations' || stage === 'debate' || stage === 'vote');
  const voteDetail = concealTally ? '闭眼盲投进行中：他人举手与累计票数已隐藏，仅记录你的选择。' : manual ? '调整举手后，点击待办中的确认按钮逐座计票。' : '顺时针逐座确认；倒计时结束时，举手计一票，未举手不计票。';
  const resultLabel = (id: string, total?: number, hidden?: boolean) => hidden || total === undefined ? '盲投（票数隐藏）' : id === snapshot.candidateId ? '暂列处决候选' : total < voteThreshold ? '票数不足' : '非唯一最高票';
  const notice = snapshot.network.connection !== 'connected' ? '连接尚未恢复，正在同步状态' : snapshot.network.busy ? '操作已发送，请稍候' : snapshot.paused ? '对局已暂停' : !stage ? '白天开放提名与投票' : stage === 'accepting' ? '正在核对本次提名' : stage === 'vote' ? myTurn ? '正在确认你的投票' : `正在确认 ${names(voter?.id)} 的投票` : stage === 'debate' ? '提名双方正在对话' : stage === 'nominations' ? result ? '本轮投票结束，等待新提名' : '等待玩家发起提名' : stage === 'execution' ? '投票已结束，等待处决裁定' : stage === 'complete' ? snapshot.executedToday ? '今日已发生处决，等待说书人进入夜晚' : '今日裁定已完成' : '公聊进行中';
  const detail = snapshot.network.connection !== 'connected' ? '对局进度已保留，重连后将自动恢复当前票数与计票位置。' : snapshot.paused ? '恢复后继续当前阶段，举手状态与已确认票数保留。' : stage === 'vote' ? voteDetail : stage === 'accepting' ? '待说书人确认提名并完成相关裁定后进入发言，目前尚未开始投票。' : stage === 'debate' ? '对话结束后开放举手，再按座位顺时针确认。' : result && stage !== 'complete' ? `${names(result.targetId)} · ${resultLabel(result.targetId, result.votes, result.tallyConcealed || concealTally)}` : stage === 'complete' ? '等待说书人开启夜晚。' : '达到最低票数且为唯一最高票，才会成为处决候选。';
  useEffect(() => { setDeadVote(false); }, [nomination?.actorId, nomination?.targetId, snapshot.round, snapshot.selfSeatId]);
  const request: AskConfirm = (title, body, action) => confirm ? confirm(title, body, action) : action();

  const ballotControls = maxVotes > 1
    ? <>{Array.from({ length: maxVotes + 1 }, (_, count) => (
      <button key={count} className={`button ${count > 0 ? 'button--primary' : 'button--secondary'} voting-ballot-button`}
        aria-pressed={stage === 'vote' ? myVotes === count : undefined}
        disabled={!canVote || (count > 0 && (butlerVote?.unlocked === false || (needsDeadVote && (me?.deadVoteUsed || !deathConsent))))}
        onClick={() => send({ type: 'vote', value: count, yes: count > 0, useDeadVote: needsDeadVote && deathConsent })}>
        {count > 0 && <Hand size={17} />}{count === 0 ? '不投票 (0票)' : `投 ${count} 票`}
      </button>
    ))}</>
    : <><button className="button button--primary voting-ballot-button" aria-pressed={stage === 'vote' ? raised : undefined} disabled={!canVote || butlerVote?.unlocked === false || (needsDeadVote && (me?.deadVoteUsed || !deathConsent))} onClick={() => send({ type: 'vote', yes: true, useDeadVote: deathConsent })}><Hand size={17} />举手</button><button className="button button--secondary voting-ballot-button" aria-pressed={stage === 'vote' ? !raised : undefined} disabled={!canVote} onClick={() => send({ type: 'vote', yes: false })}>放下</button></>;
  let note: ReactNode = player ? null : !stage ? '当前阶段无需投票。' : host ? null : '等待说书人推进阶段。';
  let controls: ReactNode = player ? ballotControls : <span className="voting-action-placeholder">{stage === 'vote' ? manual ? '通过待办确认当前座位的投票' : '倒计时结束后自动确认，指针移至下一位' : '暂无需要你执行的操作'}</span>;
  if (player && stage === 'nominations') {
    const usedToday = me ? snapshot.nominators.filter(id => id === me.id).length : 0;
    const maxPerDay = dayPolicy?.maxNominationsPerDay ?? 1;
    const isGolem = snapshot.myRole?.roleId === 'Golem';
    const isBansheeActive = dayPolicy?.allowWhileDead === true && maxPerDay > 1;
    note = !me ? '请先入座。'
      : isBansheeActive ? `报丧女妖已觉醒：今日已提名 ${usedToday}/${maxPerDay} 次，每轮可投 0～${maxVotes} 票。`
      : maxPerDay === 0 ? (isGolem ? '你本局的提名资格已用尽（魔像每局限提名一次）。' : '你今天已无法发起提名。')
      : !me.alive && !dayPolicy?.allowWhileDead ? '死亡玩家不能发起提名，仍可使用剩余死亡票。'
      : usedToday >= maxPerDay ? '你今天已发起过提名，请等待其他玩家。'
      : isGolem ? '魔像：整局仅可发起一次提名，提名非恶魔玩家将使其立即死亡。'
      : '每人每天只能发起一次提名，同一玩家只能被提名一次。';
    controls = <><NominationForm key={`${snapshot.round}:${snapshot.selfSeatId}`} snapshot={snapshot} begin={begin} send={send} />{ballotControls}</>;
  } else if (player && stage === 'vote') {
    note = confirmed ? `本轮投票已确认：${myVotes > 0 ? `举手（计 ${myVotes} 票）` : '未举手（不计票）'}，不可再修改。` : !me ? '请先入座。' : needsDeadVote ? <label className="checkbox-row"><input type="checkbox" checked={deathConsent} disabled={!canVote || me.deadVoteUsed} onChange={event => { const checked = event.target.checked; if (!checked && raised && !send({ type: 'vote', yes: false })) return; setDeadVote(checked); }} />{me.deadVoteUsed ? '死亡票已使用，本轮无法举手' : '使用死亡票（确认举手时消耗）'}</label> : `${myVotes > 0 ? (maxVotes > 1 ? `已选择投 ${myVotes} 票` : '已举手') : '未举手'} · ${myTurn ? manual ? '手动确认前仍可调整。' : '倒计时结束前仍可调整。' : '可提前举手，确认前可随时放下。'}`;
    if (!confirmed && butlerVote) note = butlerVote.unlocked ? '主人已举手，本轮已解锁；确认前可随时调整。' : butlerVote.master === null ? '尚未选定主人，请等待说书人处理夜间选择。' : `等待主人 ${names(butlerVote.master)} 首次举手。`;
  } else if (host && stage === 'chat') {
    controls = <><button className="button button--primary" disabled={writeBlocked} onClick={() => send({ type: 'nominations' })}>进入提名</button>{!manual && <button className="button button--secondary" disabled={writeBlocked} onClick={() => send({ type: 'extend' })}>延长 60 秒</button>}</>;
  } else if (host && stage === 'nominations') {
    controls = <>{!manual && <button className="button button--secondary" disabled={writeBlocked} onClick={() => send({ type: 'lastCall' })}>最后提名（3 秒）</button>}<button className="button button--primary" disabled={writeBlocked} onClick={() => send({ type: 'endNominations' })}>结束提名</button></>;
  } else if (host && stage === 'debate') {
    controls = <button className="button button--primary voting-action-wide" disabled={writeBlocked} onClick={() => send({ type: 'startVote' })}>结束对话，进入投票</button>;
  } else if (host && stage === 'vote') {
    note = manual ? '尚未定票时可调整举手；手动确定当前座位后才会推进。' : '尚未定票时玩家可调整举手；倒计时到期自动定票，也可手动提前确定当前座位。';
    controls = <button className="button button--primary voting-action-wide" disabled={writeBlocked} onClick={() => send({ type: 'advanceVote' })}>确定本座并推进</button>;
  } else if (host && stage === 'execution') {
    note = '按规则结算今日处决、死亡与胜负，完成后再进入夜晚。';
    controls = <button className="button button--danger voting-action-wide" disabled={writeBlocked} onClick={() => request('结算今日处决', candidate ? `确认处决 ${names(candidate.id)}？死亡与胜负结果将按规则自动结算。` : '确认今日无人处决并结算今日结果？', () => send({ type: 'execute' }))}>结算处决</button>;
  } else if (host && stage === 'complete') {
    controls = <button className="button button--primary voting-action-wide" disabled={writeBlocked} onClick={() => send({ type: 'night' })}><Moon size={16} />进入夜晚</button>;
  }

  const rules = <p className="voting-action-note" aria-label="提名与投票规则">存活玩家每轮提名都可投票；每人每天只能发起一次提名、被提名一次。死亡玩家整局仅有一张死亡票，举手被计入时消耗，放下不消耗。</p>;
  return <div className="game-panel-body voting-panel" data-stage={stage ?? 'closed'}>
    <header className="voting-heading"><h2>提名与投票</h2>{timedStage ? <Clock deadline={snapshot.deadline} now={now} paused={snapshot.paused} disconnected={snapshot.network.connection !== 'connected'} label={stage === 'debate' ? '对话剩余' : stage === 'vote' ? '本座计票' : stage === 'chat' ? '公聊剩余' : '提名窗口'} /> : <span className={`voting-stage${snapshot.paused ? ' voting-stage--paused' : ''}`}>{snapshot.network.connection !== 'connected' ? '连接中断' : snapshot.paused ? '已暂停' : stageLabel}</span>}</header>
    <section className="voting-session" aria-label="提名投票进程">
      {isBlind && <p className="voting-blind-banner" role="status">{host ? '街头风琴手盲投进行中（玩家不可见他人举手与票数）' : '街头风琴手盲投进行中：他人举手与票数已隐藏'}</p>}
      <div className="voting-metrics voting-nomination-counts"><div><span>当前提名次数</span><output aria-label="当前提名次数" aria-live="off"><small>第</small> {nominators.size} <small>次</small></output></div><div><span>总提名次数</span><strong aria-label="总提名次数">{nominationRounds} <small>次</small></strong></div></div>
      <div className="voting-pair"><div><span>提名者</span><strong className="nomination-actor" title={names(nomination?.actorId)}>{nomination ? names(nomination.actorId) : '—'}</strong></div><ChevronRight size={18} aria-hidden="true" /><div><span>{nomination || !result ? '被提名者' : '上轮被提名者'}</span><strong className="nomination-target" title={names(nomination?.targetId ?? result?.targetId)}>{names(nomination?.targetId ?? result?.targetId)}</strong></div></div>
      <div className="voting-metrics"><div><span>{nomination || !result ? '本轮票数' : '上轮票数'}</span><output aria-label={nomination || !result ? '本轮票数' : '上轮票数'} aria-live="off">{concealTally ? '盲投隐藏' : votes === undefined ? '—' : `${votes} 票`}</output></div><div><span>待处决最低票数</span><strong>{voteThreshold} <small>票</small></strong></div></div>
      <div className="voting-progress"><progress aria-label="本轮计票进度" value={counted} max={Math.max(1, voters)} /></div>
      <div className={`voting-notice${myTurn ? ' voting-notice--mine' : ''}`} role="status" aria-label="投票阶段提示" aria-atomic="true"><strong title={notice}>{notice}</strong><span title={detail}>{detail}</span></div>
      <div className="voting-actions">{note && <div className="voting-action-note">{note}</div>}<div className="voting-action-controls">{controls}</div></div>
    </section>
    {stage !== 'complete' && <div className={`voting-candidate${candidate && !concealTally ? ' voting-candidate--active' : ''}`} role="status" aria-label="当前处决候选"><strong>{concealTally ? '盲投阶段隐藏候选' : candidate ? `${names(candidate.id)} · 暂列处决候选` : '暂无处决候选'}</strong><span>{concealTally ? '盲投期间不公开当前处决候选，最终由说书人按真实票数结算。' : candidate ? '全部提名结束后，由说书人裁定。' : '需达到最低票数，且为唯一最高票；平票不处决。'}</span></div>}
    {!phone && rules}
    {decisionCard}
    <section className="voting-history" aria-label="今日投票记录"><h3>今日投票记录 <span>{snapshot.voteResults.length} 轮</span></h3><div className="voting-history-scroll" tabIndex={0} aria-label="投票记录列表">{!snapshot.voteResults.length ? <p className="voting-history-empty">投票完成后，结果会记录在这里。</p> : <ol>{[...snapshot.voteResults].reverse().map(item => <li key={item.targetId}><span className="voting-history-name" title={names(item.targetId)}>{names(item.targetId)}</span><strong>{item.tallyConcealed || concealTally || item.votes === undefined ? '盲投隐藏' : `${item.votes} 票`}</strong><small className={!item.tallyConcealed && !concealTally && item.targetId === snapshot.candidateId ? 'voting-history-leader' : ''}>{resultLabel(item.targetId, item.votes, item.tallyConcealed || concealTally)}</small></li>)}</ol>}</div></section>
    {phone && <Disclosure className="voting-rules" title="提名与投票规则">{rules}</Disclosure>}
  </div>;
}
