import { useEffect, useMemo, useRef, useState } from 'react';
import type { LiveAccountProfileDto, GameActionDto, LiveRoomMemberDto, LiveSnapshotDto } from '@ticktale/protocol';
import { BookOpen, Users } from 'lucide-react';
import { SeatRing, RoleIcon } from '../game/StaticPanels';
import type { Selection } from '../game/StaticPanels';
import { GameSky } from '../game/GameSky';
import { CharacterToken } from '../game/night/InformationTokens';
import { LiveConnection } from './client';
import type { LiveRequest } from './client';
import { assetRole, logText, memberRoleLabels, ringSnapshot, roleName } from './liveView';
import { LiveDecisionCard } from './LiveDecisionCard';
import { Modal } from '../../shared/ui';

export function LiveRoom({ roomId, profile, onLobby }: { roomId: string; profile: LiveAccountProfileDto; onLobby(): void }) {
  const [snapshot, setSnapshot] = useState<LiveSnapshotDto | null>(null);
  const [status, setStatus] = useState<'connecting' | 'connected' | 'disconnected'>('connecting');
  const [error, setError] = useState('');
  const [pending, setPending] = useState('');
  const [selection, setSelection] = useState<Selection | null>(null);
  const [staticTab, setStaticTab] = useState<'status' | 'script'>('status');
  const [now, setNow] = useState(Date.now());
  const [offset, setOffset] = useState(0);
  const [presets, setPresets] = useState<Record<number, string>>({});
  const [nominee, setNominee] = useState('');
  const [useDeadVote, setUseDeadVote] = useState(false);
  const [endReason, setEndReason] = useState('说书人结束演示');
  const [endWinner, setEndWinner] = useState<'good' | 'evil'>('good');
  const [kickTarget, setKickTarget] = useState<LiveRoomMemberDto | null>(null);
  const [confirmClose, setConfirmClose] = useState(false);
  const connection = useRef<LiveConnection | null>(null);
  const pendingRef = useRef(false);
  useEffect(() => {
    setSnapshot(null); setError(''); setSelection(null);
    const live = new LiveConnection(roomId, next => {
      setSnapshot(next); setOffset(next.serverTime - Date.now());
      if (next.game?.error) setError(next.game.error);
    }, setStatus, setError, onLobby);
    connection.current = live;
    return () => { connection.current = null; live.dispose(); };
  }, [roomId, profile.id]);
  useEffect(() => { const timer = setInterval(() => setNow(Date.now()), 250); return () => clearInterval(timer); }, []);
  useEffect(() => { setUseDeadVote(false); }, [snapshot?.game?.voting?.id]);
  const ring = useMemo(() => snapshot ? ringSnapshot(snapshot, profile) : null, [snapshot, profile]);
  async function request(request: LiveRequest, label: string) {
    if (pendingRef.current) throw new Error('上一项操作正在等待服务器回应。');
    pendingRef.current = true; setPending(label); setError('');
    try { return await connection.current!.request(request); }
    catch (error) { setError(error instanceof Error ? error.message : '操作失败，请重试。'); throw error; }
    finally { pendingRef.current = false; setPending(''); }
  }
  const act = (requestValue: LiveRequest, label: string) => { void request(requestValue, label).catch(() => {}); };
  const command = (command: GameActionDto, label: string) => act({ type: 'game.command', payload: { roomId, command } }, label);
  async function kickMember() {
    if (!kickTarget) return;
    try {
      await request({ type: 'room.kick', payload: { roomId, targetId: kickTarget.accountId } }, '正在移出成员');
      setKickTarget(null);
    } catch { /* request already surfaced the server error */ }
  }
  async function closeRoom() {
    try {
      await request({ type: 'room.close', payload: { roomId } }, '正在解散房间');
      setConfirmClose(false);
      onLobby();
    } catch { setConfirmClose(false); }
  }
  function begin(next: Selection) { setSelection(next); setStaticTab(next.kind === 'players' ? 'status' : 'script'); }
  function choose(id: string) {
    if (!selection) return;
    const selected = selection.selected.includes(id) ? selection.selected.filter(item => item !== id) : [...selection.selected, id];
    if (selection.count === 1) { selection.complete([id]); setSelection(null); }
    else setSelection({ ...selection, selected: selected.slice(-selection.count) });
  }
  if (!snapshot || !ring) return <main className="account-main live-loading"><p role="status">{status === 'disconnected' ? '连接中断，正在重连并恢复房间…' : '正在恢复房间与待处理决策…'}</p>{error && <p className="inline-error" role="alert">{error}</p>}<button className="button button--secondary" onClick={onLobby}>返回在线大厅</button></main>;
  const { room, game, roles } = snapshot;
  const isHost = room.hostId === profile.id;
  const isStoryteller = room.storytellerId === profile.id;
  const selfRole = memberRoleLabels(room, profile.id).join(' · ');
  const member = room.members.find(member => member.accountId === profile.id);
  const me = game?.players.find(player => player.seat === member?.seat);
  const voting = game?.voting;
  const ballot = voting?.ballots.find(ballot => ballot.seat === member?.seat);
  const busy = status !== 'connected' || !!pending;
  const gameIdle = !!game && !game.busy && !game.decisions.length && !voting && game.lifecycle === 'running';
  const enabledRoles = roles.filter(role => role.enabled);
  const configured = Array.from({ length: 5 }, (_, index) => ({ seat: index + 1, role: presets[index + 1] ?? enabledRoles[index]?.id ?? '' }));
  const validConfig = configured.every(seat => !!seat.role) && new Set(configured.map(seat => seat.role)).size === 5;
  const ownDecisions = game?.decisions ?? [];
  const phase = game ? game.lifecycle === 'ended' ? '对局结算' : `第 ${game.dayNumber} ${game.phase === 'night' ? '夜' : '天'}` : '准备阶段';
  return <div className="game-app live-room" data-sky={game?.phase ?? 'day'} data-phase={game ? game.lifecycle === 'ended' ? 'finished' : game.phase : 'setup'}>
    <GameSky />
    <main className="game-workspace">
      <div className="room-heading"><div><h1>{room.title}</h1><p className="muted">房间 {room.id} · {selfRole} · {phase}</p></div><button className="button button--secondary" onClick={onLobby}>在线大厅</button></div>
      <div className="live-connection" role="status"><span className={`room-status${status !== 'connected' ? ' room-status--offline' : ''}`}><i />{status === 'connected' ? '已连接服务器' : status === 'connecting' ? '正在连接…' : '连接中断，正在重连…'}</span><span>{pending ? `${pending}，等待服务器回应…` : game?.busy ? `服务器正在${game.operation ?? '处理对局'}，等待行动或决策` : '状态已同步'}</span></div>
      {error && <div className="live-error" role="alert"><span>{error}</span><button className="text-button" onClick={() => setError('')}>关闭</button></div>}
      <div className="game-panels live-panels">
        <section className="game-box game-box--static" aria-label="对局展示"><div className="game-box__heading"><div className="game-tabs" role="tablist" aria-label="对局展示"><button role="tab" aria-selected={staticTab === 'status'} className={staticTab === 'status' ? 'is-active' : ''} onClick={() => setStaticTab('status')}><Users size={16} />对局状态</button><button role="tab" aria-selected={staticTab === 'script'} className={staticTab === 'script' ? 'is-active' : ''} onClick={() => setStaticTab('script')}><BookOpen size={16} />角色信息</button></div></div>
          {selection && <div className="live-selection" role="status"><strong>{selection.title}</strong><span>已选 {selection.selected.length} / {selection.count}</span>{selection.count > 1 && <button className="button button--primary" disabled={selection.selected.length !== selection.count} onClick={() => { selection.complete(selection.selected); setSelection(null); }}>确认选择</button>}<button className="text-button" onClick={() => setSelection(null)}>取消选择</button></div>}
          <div className="game-box__content">{staticTab === 'status' ? <SeatRing snapshot={ring} selection={selection} onChoose={choose} onSeat={seat => { if (!game && !isStoryteller && !seat.playerId) act({ type: 'room.sit', payload: { roomId, seat: seat.number } }, '正在落座'); }} onManage={() => {}} now={now + offset} /> : <div className="live-role-list">{roles.map(role => {
            const eligible = !selection || selection.kind !== 'roles' || selection.eligible.includes(role.icon) || selection.eligible.includes(role.id);
            return <button type="button" key={role.id} className={`script-role${selection?.selected.includes(role.icon) ? ' script-role--selected' : ''}`} disabled={!eligible || !selection || selection.kind !== 'roles'} onClick={() => choose(role.icon)}><RoleIcon role={assetRole(roles, role.id)} /><span><strong>{role.name}</strong><small>{assetRole(roles, role.id)?.text}</small></span></button>;
          })}</div>}</div>
        </section>
        <section className="game-box game-box--dynamic" aria-label="角色与对局操作"><div className="game-tabs"><h2 className="live-panel-title">{isStoryteller ? '说书人工作台' : '我的对局'}</h2></div><div className="game-box__content live-controls">
          {!game ? <>
            <section><h3>房间准备</h3><p className="muted">一个说书人、五名玩家。每位同伴使用自己的账号登录并落座。</p><p>已落座 {room.members.filter(member => member.seat !== null).length} / 5</p>
              {!isStoryteller && <div className="live-targets">{Array.from({ length: 5 }, (_, index) => index + 1).map(seat => <button type="button" className="button button--secondary" key={seat} disabled={busy || room.members.some(member => member.seat === seat)} onClick={() => act({ type: 'room.sit', payload: { roomId, seat } }, '正在落座')}>{seat}号座</button>)}{member?.seat && <button className="button button--ghost" disabled={busy} onClick={() => act({ type: 'room.stand', payload: { roomId } }, '正在离座')}>离开座位</button>}</div>}
            </section>
            {isStoryteller && <section><h3>五人角色配置</h3><p className="muted">每个角色分配一次；开始后仅本人和说书人可见身份。</p><div className="form-grid">{configured.map(seat => <label className="field" key={seat.seat}><span className="field__label">{seat.seat}号 · {room.members.find(member => member.seat === seat.seat)?.displayName ?? '等待玩家'}</span><select value={seat.role} disabled={busy} onChange={event => setPresets(current => ({ ...current, [seat.seat]: event.target.value }))}>{enabledRoles.map(role => <option value={role.id} key={role.id}>{role.name}</option>)}</select></label>)}</div><button className="button button--primary button--wide" disabled={busy || !validConfig || room.members.filter(member => member.seat !== null).length !== 5} onClick={() => act({ type: 'game.start', payload: { roomId, seats: configured } }, '正在开始对局')}>分发角色并开始首夜</button></section>}
          </> : <>
            {member?.seat === null && !isStoryteller && <p className="muted">你正在旁观本局，不占座位，也不参与对局行动。</p>}
            {game.self && <section className="live-identity"><CharacterToken roleId={assetRole(roles, game.self.role)?.id} /><div><h3>我的身份 · {roleName(roles, game.self.role)}</h3><p>{game.self.seat}号 · {game.self.alignment === 'evil' ? '邪恶' : game.self.alignment === 'good' ? '善良' : '尚未获知'}阵营</p><p className="muted">{assetRole(roles, game.self.role)?.text}</p></div></section>}
            {game.verdict && <section className="live-settlement"><h2>{game.verdict.winner === 'good' ? '善良' : '邪恶'}阵营获胜</h2><p>{game.verdict.reason}</p></section>}
            {ownDecisions.map(decision => <LiveDecisionCard key={decision.id} decision={decision} snapshot={snapshot} disabled={busy} begin={begin} answer={async answer => { await request({ type: 'decision.answer', payload: { roomId, decisionId: decision.id, answer: answer as never } }, '正在提交决策'); setSelection(null); }} />)}
            {!ownDecisions.length && game.phase === 'night' && game.lifecycle === 'running' && <p className="muted">{game.busy ? '等待其他玩家行动或说书人决策。' : '本夜行动已完成，等待说书人宣布黎明。'}</p>}
            {game.phase === 'day' && game.lifecycle === 'running' && <section className="live-voting"><h3>提名投票</h3>{voting ? <>
              <p>{voting.nominator}号提名 {voting.nominee}号</p><p>从被提名者下一座开始，被提名者最后计票。</p><p className="live-vote-clock">当前：{voting.order[voting.cursor] ?? '结束'}号 · {Math.max(0, Math.ceil((voting.deadline - now - offset) / 1000))} 秒</p><p>已定票 {voting.ballots.filter(ballot => ballot.counted !== undefined).length} / {voting.order.length} · 赞成 {voting.ballots.filter(ballot => ballot.counted === true).length} 票</p>
              {!isStoryteller && member?.seat && <><p className="muted">{ballot?.counted !== undefined ? `本票已确定：${ballot.counted ? '赞成' : '未投票'}` : '尚未定票时可反复举手或放下。'}</p>{me && !me.alive && <label className="live-check"><input type="checkbox" checked={useDeadVote} disabled={busy || ballot?.counted !== undefined || !me.deadVoteAvailable} onChange={event => setUseDeadVote(event.target.checked)} />确认使用死亡票{!me.deadVoteAvailable && '（已用完）'}</label>}<div className="button-row"><button className="button button--primary" disabled={busy || ballot?.counted !== undefined || (!!me && !me.alive && (!useDeadVote || !me.deadVoteAvailable))} onClick={() => act({ type: 'vote.set', payload: { roomId, voteId: voting.id, raised: true, useDeadVote } }, '正在举手')}>举手{ballot?.raised ? '（已举手）' : ''}</button><button className="button button--secondary" disabled={busy || ballot?.counted !== undefined} onClick={() => act({ type: 'vote.set', payload: { roomId, voteId: voting.id, raised: false, useDeadVote: false } }, '正在放下')}>放下</button></div></>}
              {isStoryteller && <button className="button button--primary" disabled={busy} onClick={() => act({ type: 'vote.advance', payload: { roomId, voteId: voting.id } }, '正在确定本座投票')}>确定本座并推进</button>}
            </> : <>{!isStoryteller && me?.alive && <div className="form-grid"><label className="field"><span className="field__label">被提名玩家</span><select value={nominee} disabled={busy || !gameIdle || game.executionResolved} onChange={event => setNominee(event.target.value)}><option value="">选择玩家</option>{game.players.map(player => <option key={player.seat} value={player.seat}>{player.seat}号 · {room.members.find(member => member.seat === player.seat)?.displayName}</option>)}</select></label><button className="button button--primary" disabled={busy || !gameIdle || !nominee || game.executionResolved} onClick={() => command({ type: 'nominate', nominee: Number(nominee) }, '正在提名')}>发起提名</button></div>}<p className="muted">等待玩家发起提名</p></>}
              <p className="live-candidate">当前处决候选：{game.pendingExecution ? `${game.pendingExecution}号` : '无'}{game.executionResolved && ' · 今日处决已结算'}</p>
              {game.nominations.length > 0 && <ul>{game.nominations.map((nomination, index) => <li key={index}>{nomination.nominator}号 → {nomination.nominee}号：{nomination.votes}票，{nomination.result === 'passed' ? '通过' : '未通过'}</li>)}</ul>}
            </section>}
            {isStoryteller && game.lifecycle === 'running' && <section><h3>阶段推进</h3><div className="button-row">
              {game.phase === 'night' && <button className="button button--primary" disabled={busy || !gameIdle} onClick={() => command({ type: 'enterDay' }, '正在进入白天')}>宣布黎明，进入白天</button>}
              {game.phase === 'day' && <><button className="button button--danger" disabled={busy || !gameIdle || game.executionResolved} onClick={() => command({ type: 'execute' }, '正在结算今日处决')}>结算今日处决{game.pendingExecution ? `（${game.pendingExecution}号）` : '（无人）'}</button><button className="button button--primary" disabled={busy || !gameIdle || !game.executionResolved} onClick={() => command({ type: 'enterNight' }, '正在进入下一夜')}>进入下一夜</button></>}
            </div>{game.phase === 'day' && !game.executionResolved && <p className="muted">先结算今日处决，再单独进入下一夜。</p>}
              <details className="live-end"><summary>手动结束对局</summary><label className="field"><span className="field__label">获胜阵营</span><select value={endWinner} onChange={event => setEndWinner(event.target.value as 'good' | 'evil')}><option value="good">善良</option><option value="evil">邪恶</option></select></label><label className="field"><span className="field__label">结束原因</span><input value={endReason} maxLength={200} onChange={event => setEndReason(event.target.value)} /></label><button className="button button--danger" disabled={busy || !endReason.trim()} onClick={() => command({ type: 'forceEnd', winner: endWinner, reason: endReason }, '正在结束对局')}>结束对局并结算</button></details>
            </section>}
            <section><h3>{isStoryteller ? '说书人日志' : '公开与我的信息'}</h3>{game.log.length ? <ol className="live-logs">{game.log.map(log => <li key={log.seq}><small>第{log.day}{log.phase === 'night' ? '夜' : '天'}</small><p>{logText(log, roles)}</p></li>)}</ol> : <p className="muted">尚无信息；服务器会在行动完成后同步。</p>}</section>
          </>}
          <section className="live-roster"><div className="live-roster__heading"><h3>房间成员</h3><span className="muted">{room.members.length} / {room.memberLimit}</span></div><ul className="live-members">
            {room.members.map(member => {
              const labels = memberRoleLabels(room, member.accountId);
              const self = member.accountId === profile.id;
              const canKick = isHost && !self && member.accountId !== room.hostId && member.accountId !== room.storytellerId;
              const canPromote = isStoryteller && !self;
              return <li key={member.accountId}>
                <div className="live-member"><strong>{member.displayName}{self && <span className="live-member__self">（我）</span>}</strong><span className="live-member__roles">{labels.map(label => <span className="live-badge" key={label}>{label}</span>)}</span></div>
                {!game && (canKick || canPromote) && <div className="live-member__actions">
                  {canKick && <button type="button" className="text-button live-member__kick" disabled={busy} aria-label={`将${member.displayName}移出房间`} onClick={() => setKickTarget(member)}>移出</button>}
                  {canPromote && (member.seat === null
                    ? <button type="button" className="text-button" disabled={busy} aria-label={`将${member.displayName}设为说书人`} onClick={() => act({ type: 'room.transferStoryteller', payload: { roomId, targetId: member.accountId } }, '正在转让说书人')}>设为说书人</button>
                    : <span className="live-member__hint" title="受让者须先离开玩家座位">须先离座</span>)}
                </div>}
              </li>;
            })}
          </ul>
          {isHost && (room.status === 'lobby' || room.status === 'finished') && <button type="button" className="button button--danger button--wide live-roster__close" disabled={busy} onClick={() => setConfirmClose(true)}>解散房间</button>}
          {isHost && (room.status === 'starting' || room.status === 'in-game') && <p className="muted">对局结束后可解散房间。</p>}
          </section>
        </div></section>
      </div>
    </main>
    {kickTarget && <Modal title="移出成员" onClose={() => setKickTarget(null)} footer={<><button type="button" className="button button--secondary" onClick={() => setKickTarget(null)}>取消</button><button type="button" className="button button--danger" disabled={busy} onClick={() => void kickMember()}>确认移出</button></>}>
      <p>确定将「{kickTarget.displayName}」移出房间？对方将回到在线大厅。</p>
    </Modal>}
    {confirmClose && <Modal title="解散房间" onClose={() => setConfirmClose(false)} footer={<><button type="button" className="button button--secondary" onClick={() => setConfirmClose(false)}>取消</button><button type="button" className="button button--danger" disabled={busy} onClick={() => void closeRoom()}>确认解散</button></>}>
      <p>解散后所有成员将回到在线大厅，房间不再可用。</p>
    </Modal>}
  </div>;
}
