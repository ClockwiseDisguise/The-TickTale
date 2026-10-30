import { useEffect, useState } from 'react';
import type { ReactNode } from 'react';
import { ChevronRight, Hand, Moon, Target } from 'lucide-react';
import type { AskConfirm, PanelProps } from './GamePanels';
import { isStoryteller, remoteWriteBlocked } from './model';
import { Clock } from './StaticPanels';

export function VotingPanel({ snapshot, send, begin, now, room, confirm }: PanelProps & { confirm?: AskConfirm }) {
  const [deadVote, setDeadVote] = useState(false);
  const host = isStoryteller(snapshot);
  const writeBlocked = snapshot.paused || remoteWriteBlocked(snapshot);
  const player = snapshot.viewer === 'player';
  const stage = snapshot.phase === 'day' ? snapshot.dayStage : null;
  const me = snapshot.seats.find(seat => seat.id === snapshot.selfSeatId);
  const limit = Math.ceil(snapshot.seats.filter(seat => seat.alive && seat.playerId).length / 2);
  const nomination = stage === 'debate' || stage === 'vote' ? snapshot.nomination : undefined;
  const result = stage && stage !== 'chat' ? snapshot.voteResults.at(-1) : undefined;
  const voter = snapshot.seats.find(seat => seat.id === nomination?.order[nomination.cursor]);
  const myTurn = player && !!me && voter?.id === me.id && stage === 'vote';
  const confirmed = !!me && !!nomination && Object.hasOwn(nomination.votes, me.id);
  const hand = me ? nomination?.hands?.[me.id] : undefined;
  const raised = confirmed ? !!nomination?.votes[me!.id] : !!hand?.raised;
  const canVote = player && !!me && stage === 'vote' && !!nomination?.order.includes(me.id) && !confirmed && !writeBlocked && (!myTurn || !snapshot.deadline || snapshot.deadline > now);
  const deathConsent = deadVote || !!hand?.useDeadVote;
  const candidate = snapshot.seats.find(seat => seat.id === snapshot.candidateId);
  const enabled = player && !writeBlocked && stage === 'nominations' && me?.alive && !snapshot.nominators.includes(me.id) && snapshot.voteResults.length < limit;
  const names = (id?: string) => { const seat = snapshot.seats.find(item => item.id === id); return seat ? `${seat.number}号 ${seat.name ?? ''}` : '—'; };
  const votes = nomination ? Object.values(nomination.votes).filter(Boolean).length : result?.votes;
  const voters = nomination?.order.length || snapshot.seats.filter(seat => seat.playerId).length;
  const counted = nomination ? nomination.cursor : result ? voters : 0;
  const stageLabel = !stage ? '暂未开放' : { chat: '公聊', nominations: '等待提名', debate: '提名对话', vote: '逐座投票', execution: '处决裁定', complete: '今日已结束' }[stage];
  const resultLabel = (id: string, total: number) => id === snapshot.candidateId ? '暂列处决候选' : total < limit ? '票数不足' : '非唯一最高票';
  const notice = snapshot.remote && snapshot.remote.connection !== 'connected' ? '连接尚未恢复，等待服务器同步' : snapshot.remote?.busy ? '操作已发送，等待服务器回应' : snapshot.paused ? '对局已暂停' : !stage ? '白天开放提名与投票' : stage === 'vote' ? myTurn ? '正在确认你的投票' : `正在确认 ${names(voter?.id)} 的投票` : stage === 'debate' ? '提名双方正在对话' : stage === 'nominations' ? result ? '本轮投票结束，等待新提名' : '等待玩家发起提名' : stage === 'execution' ? '投票已结束，等待处决裁定' : stage === 'complete' ? '今日裁定已完成' : '公聊进行中';
  const detail = snapshot.remote && snapshot.remote.connection !== 'connected' ? '服务器继续保留对局；重连后恢复最新票数与计票位置。' : snapshot.paused ? '恢复后继续当前阶段，举手状态与已确认票数保留。' : stage === 'vote' ? '顺时针逐座确认；倒计时结束时，举手计一票，未举手不计票。' : stage === 'debate' ? '对话结束后开放举手，再按座位顺时针确认。' : result && stage !== 'complete' ? `${names(result.targetId)} · ${resultLabel(result.targetId, result.votes)}` : stage === 'complete' ? '等待说书人开启夜晚。' : '达到最低票数且为唯一最高票，才会成为处决候选。';
  useEffect(() => { setDeadVote(false); }, [nomination?.actorId, nomination?.targetId, snapshot.round, snapshot.selfSeatId]);
  const request: AskConfirm = (title, body, action) => confirm ? confirm(title, body, action) : action();
  const nominate = () => begin({ kind: 'players', count: 1, eligible: snapshot.seats.filter(seat => seat.playerId && !snapshot.nominated.includes(seat.id)).map(seat => seat.id), title: '选择要提名的玩家', complete: ids => send({ type: 'nominate', id: ids[0] }) });

  let note: ReactNode = !stage ? '当前阶段无需投票。' : host ? '阶段控制仅说书人可用；玩家在各自面板投票。' : '等待说书人推进阶段。';
  let controls: ReactNode = <span className="voting-action-placeholder">{stage === 'vote' ? '倒计时结束后自动确认，指针移至下一位' : '暂无需要你执行的操作'}</span>;
  if (player && stage === 'nominations') {
    note = !me ? '请先入座。' : !me.alive ? '死亡玩家不能发起提名，仍可使用剩余死亡票。' : snapshot.nominators.includes(me.id) ? '你今天已发起过提名，请等待其他玩家。' : snapshot.voteResults.length >= limit ? '今日提名次数已用完，等待说书人裁定。' : '每人每天只能发起一次提名，同一玩家只能被提名一次。';
    controls = <button className="button button--primary voting-action-wide" disabled={!enabled} onClick={nominate}><Target size={16} />发起提名</button>;
  } else if (player && stage === 'vote') {
    note = confirmed ? `你的结果已确认：${raised ? '举手，计 1 票' : '未举手，不计票'}，本轮不可再修改。` : !me ? '请先入座。' : !me.alive ? <label className="checkbox-row"><input type="checkbox" checked={deathConsent} disabled={!canVote || me.deadVoteUsed} onChange={event => { const checked = event.target.checked; if (!checked && raised && !send({ type: 'vote', yes: false })) return; setDeadVote(checked); }} />{me.deadVoteUsed ? '死亡票已使用，本轮无法举手' : '使用死亡票（确认举手时消耗）'}</label> : `${raised ? '已举手' : '未举手'} · ${myTurn ? '倒计时结束前仍可调整。' : '可提前举手，确认前可随时放下。'}`;
    controls = <><button className="button button--primary" aria-pressed={raised} disabled={!canVote || (!me?.alive && (me?.deadVoteUsed || !deathConsent))} onClick={() => send({ type: 'vote', yes: true, useDeadVote: deathConsent })}><Hand size={17} />举手</button><button className="button button--secondary" aria-pressed={!raised} disabled={!canVote} onClick={() => send({ type: 'vote', yes: false })}>放下</button></>;
  } else if (host && stage === 'chat') {
    controls = <><button className="button button--primary" disabled={writeBlocked} onClick={() => request('结束公聊', '确认结束公聊，进入提名阶段？', () => send({ type: 'nominations' }))}>进入提名</button><button className="button button--secondary" disabled={writeBlocked} onClick={() => send({ type: 'extend' })}>延长 60 秒</button></>;
  } else if (host && stage === 'nominations') {
    controls = <><button className="button button--secondary" disabled={writeBlocked} onClick={() => send({ type: 'lastCall' })}>最后提名（3 秒）</button><button className="button button--primary" disabled={writeBlocked} onClick={() => request('结束提名', '确认结束今日全部提名并进入处决裁定？', () => send({ type: 'endNominations' }))}>结束提名阶段</button></>;
  } else if (host && stage === 'debate') {
    controls = <button className="button button--primary voting-action-wide" disabled={writeBlocked} onClick={() => send({ type: 'startVote' })}>结束对话，进入投票</button>;
  } else if (host && stage === 'vote' && snapshot.remote) {
    note = '尚未定票时玩家可调整举手；倒计时到期自动定票，也可手动提前确定当前座位。';
    controls = <button className="button button--primary voting-action-wide" disabled={writeBlocked} onClick={() => send({ type: 'advanceVote' })}>确定本座并推进</button>;
  } else if (host && stage === 'execution') {
    note = snapshot.remote ? '由服务器结算处决、死亡与胜负；结算完成后，再单独进入夜晚。' : '处决与死亡分别记录；请核对保护、特殊角色和胜负条件。';
    controls = snapshot.remote ? <button className="button button--danger voting-action-wide" disabled={writeBlocked} onClick={() => request('结算今日处决', candidate ? `确认结算 ${names(candidate.id)} 的处决？死亡与胜负由服务器裁定。` : '确认今日无人处决并结算今日结果？', () => send({ type: 'execute' }))}>结算处决</button> : <>{candidate && <button className="button button--danger" disabled={writeBlocked} onClick={() => request('确认处决并死亡', `确认处决 ${candidate.name}，并裁定死亡？`, () => send({ type: 'execute', yes: true }))}>处决，死亡</button>}<button className={`button button--secondary${candidate ? '' : ' voting-action-wide'}`} disabled={writeBlocked} onClick={() => send({ type: 'execute', yes: false })}>{candidate ? '处决，但未死亡' : '确认今日无人处决'}</button></>;
  } else if (host && stage === 'complete') {
    controls = <button className="button button--primary voting-action-wide" disabled={writeBlocked} onClick={() => send({ type: 'night' })}><Moon size={16} />进入夜晚</button>;
  }

  return <div className="game-panel-body voting-panel" data-stage={stage ?? 'closed'}>
    <header className="voting-heading"><h2>提名与投票</h2><span className={`voting-stage${snapshot.paused ? ' voting-stage--paused' : ''}`}>{snapshot.remote && snapshot.remote.connection !== 'connected' ? '连接中断' : snapshot.paused ? '已暂停' : stageLabel}</span></header>
    <section className="voting-session" aria-label="提名投票进程">
      <div className="voting-pair"><div><span>提名者</span><strong className="nomination-actor" title={names(nomination?.actorId)}>{nomination ? names(nomination.actorId) : '—'}</strong></div><ChevronRight size={18} aria-hidden="true" /><div><span>{nomination || !result ? '被提名者' : '上轮被提名者'}</span><strong className="nomination-target" title={names(nomination?.targetId ?? result?.targetId)}>{names(nomination?.targetId ?? result?.targetId)}</strong></div></div>
      <div className="voting-metrics"><div><span>{nomination || !result ? '本轮票数' : '上轮票数'}</span><output aria-label={nomination || !result ? '本轮票数' : '上轮票数'} aria-live="off">{votes === undefined ? '—' : `${votes} 票`}</output></div><div><span>最低票数</span><strong>{limit} <small>票</small></strong></div><Clock deadline={stage ? snapshot.deadline : undefined} now={now} paused={snapshot.paused && !snapshot.remote} label={stage === 'debate' ? '对话剩余' : stage === 'vote' ? '本座结算'  : stage === 'chat' ? '公聊剩余' : '提名窗口'} /></div>
      <div className="voting-progress"><div><span>{stage === 'vote' ? `已计票 ${counted} / ${voters} 人` : nomination ? `待投票 ${voters} 人` : result ? '本轮计票完成' : '等待开始计票'}</span><span>今日提名 {snapshot.voteResults.length + (nomination ? 1 : 0)} / {limit}</span></div><progress aria-label="本轮计票进度" value={counted} max={Math.max(1, voters)} /></div>
      <div className={`voting-notice${myTurn ? ' voting-notice--mine' : ''}`} role="status" aria-label="投票阶段提示" aria-atomic="true"><strong title={notice}>{notice}</strong><span title={detail}>{detail}</span></div>
      <div className="voting-actions"><div className="voting-action-note">{note}</div><div className="voting-action-controls">{controls}</div></div>
    </section>
    <div className={`voting-candidate${candidate ? ' voting-candidate--active' : ''}`} role="status" aria-label="当前处决候选"><strong>{stage === 'complete' ? '今日裁定已完成' : candidate ? `${names(candidate.id)} · 暂列处决候选` : '暂无处决候选'}</strong><span>{stage === 'complete' ? '等待下一阶段。' : candidate ? '全部提名结束后，由说书人裁定。' : '需达到最低票数，且为唯一最高票；平票不处决。'}</span></div>
    <section className="voting-history" aria-label="今日投票记录"><h3>今日投票记录 <span>{snapshot.voteResults.length} 轮</span></h3><div className="voting-history-scroll" tabIndex={0} aria-label="投票记录列表">{!snapshot.voteResults.length ? <p className="voting-history-empty">投票完成后，结果会记录在这里。</p> : <ol>{[...snapshot.voteResults].reverse().map(result => <li key={result.targetId}><span className="voting-history-name" title={names(result.targetId)}>{names(result.targetId)}</span><strong>{result.votes} 票</strong><small className={result.targetId === snapshot.candidateId ? 'voting-history-leader' : ''}>{resultLabel(result.targetId, result.votes)}</small></li>)}</ol>}</div></section>
    {room.demo && !!stage && <details className="demo-box voting-demo"><summary>本地演示推进</summary><p>仅模拟其他参与者，不发送到真实房间。</p><div className="voting-demo-controls">
      {stage === 'chat' && <button className="button button--secondary" disabled={writeBlocked} onClick={() => send({ type: host ? 'nominations' : 'demoNominations' })}>演示：进入提名</button>}
      {stage === 'nominations' && <button className="button button--secondary" disabled={writeBlocked} onClick={() => begin({ kind: 'players', count: 1, eligible: snapshot.seats.filter(seat => seat.playerId && !snapshot.nominated.includes(seat.id)).map(seat => seat.id), title: '演示：选择被提名者', complete: ids => send({ type: 'demoNominate', id: ids[0] }) })}>演示：其他玩家提名</button>}
      {stage === 'debate' && !host && <button className="button button--secondary" disabled={writeBlocked} onClick={() => send({ type: 'demoStartVote' })}>演示：开始逐座投票</button>}
      {stage === 'vote' && !myTurn && <><button className="button button--secondary" disabled={snapshot.paused || !!snapshot.deadline && snapshot.deadline <= now || !!voter && !voter.alive && voter.deadVoteUsed} onClick={() => send({ type: 'demoVote', yes: true, useDeadVote: true })}>演示：{voter?.name}举手</button><button className="button button--ghost" disabled={snapshot.paused || !!snapshot.deadline && snapshot.deadline <= now} onClick={() => send({ type: 'demoVote', yes: false })}>演示：{voter?.name}放下</button></>}
      {(stage === 'execution' || stage === 'complete' || stage === 'debate' && host || myTurn) && <span>请使用上方操作区完成当前步骤。</span>}
    </div></details>}
  </div>;
}
