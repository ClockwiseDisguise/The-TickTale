import { Fragment, useId, useState } from 'react';
import { BookOpen, Bot, ChevronDown, Ellipsis, UserPlus, UserRound } from 'lucide-react';
import { FramedAvatar } from '../../account/FramedAvatar';
import type { RoomMember, RoomSnapshot } from '../model';
import './room-members.css';

export function RoomMembersPanel({ snapshot, aiSeats, canArrange, canKick, canDisband, canLeave, busy, onArrange, onUnseat, onKick, onDisband, onLeaveRoom, onViewProfile, onInvite, onTransferHost, canTransferStoryteller = false, canTakeStoryteller = false, canUseAiStoryteller = false, onTransferStoryteller, onTakeStoryteller, onUseAiStoryteller, onSetPersona }: {
  aiSeats?: { pick(): void; fill(): void; clear(): void };
  snapshot: RoomSnapshot; canArrange: boolean; canKick: boolean; canDisband: boolean; canLeave: boolean; busy: boolean;
  onArrange(member: RoomMember): void; onUnseat(member: RoomMember): void; onKick(member: RoomMember): void; onDisband(): void; onLeaveRoom(): void;
  onViewProfile?(member: RoomMember): void; onInvite?(): void; onTransferHost?(member: RoomMember): void;
  canTransferStoryteller?: boolean; canTakeStoryteller?: boolean; canUseAiStoryteller?: boolean;
  onTransferStoryteller?(member: RoomMember): void; onTakeStoryteller?(): void; onUseAiStoryteller?(): void;
  onSetPersona?(member: RoomMember, personaId: string): void;
}) {
  const panelId = useId();
  const [expandedMember, setExpandedMember] = useState<string>();
  const members = [...snapshot.roomMembers].sort((a, b) => a.seat === null ? b.seat === null ? 0 : -1 : b.seat === null ? 1 : a.seat - b.seat);
  const seated = members.filter(member => member.seat !== null);
  const standing = members.filter(member => member.seat === null);
  const emptySeats = snapshot.seats.filter(seat => !seat.playerId).length;
  const available = snapshot.memberLimit === undefined ? emptySeats : Math.max(0, snapshot.memberLimit - members.length);
  const aiCount = members.filter(member => member.aiControlled).length;
  const storytellerActions = canTransferStoryteller || canTakeStoryteller || canUseAiStoryteller;
  const storytellerHostControls = canTakeStoryteller || canUseAiStoryteller;
  function renderMember(member: RoomMember) {
        const canSeat = canArrange && !member.storyteller && !member.aiControlled;
        const canRemove = member.aiControlled ? !!aiSeats : canKick && !member.self && !member.host && !member.storyteller;
        const canTransfer = canTransferStoryteller && !member.self && !member.storyteller && !member.aiControlled;
        const transferHost = !member.self && !member.aiControlled ? onTransferHost : undefined;
        const canSetPersona = !!onSetPersona && member.aiControlled && snapshot.personas.length > 0;
        const more = canRemove || canTransfer || transferHost || canSetPersona;
        const expanded = expandedMember === member.id;
        const actionsId = `${panelId}-member-${member.id}`;
        const persona = snapshot.personas.find(item => item.id === member.personaId);
        const name = <>{member.name}{member.self && <em>（我）</em>}</>;
        return <li key={member.id} className={`member-list__row${member.self ? ' member-list__row--self' : ''}`}>
          <div className="member-list__main">
            <div className="member-list__identity">
              <FramedAvatar profile={{ displayName: member.name, avatar: member.avatar }} size={32} />
              <div className="member-list__copy">
                <div className="member-list__name-line">
                  {!member.self && !member.aiControlled && onViewProfile
                    ? <button type="button" className="member-list__name member-list__profile" aria-label={`查看${member.name}的个人主页`} title="查看个人主页" onClick={() => onViewProfile(member)}>{name}</button>
                    : <span className="member-list__name">{name}</span>}
                  {member.host && <span className="member-list__badge">房主</span>}
                  {member.storyteller && <span className="member-list__badge">说书人</span>}
                  {member.aiControlled && <span className="member-list__badge member-list__badge--ai">AI</span>}
                </div>
                <div className="member-list__meta"><span className={member.seat !== null ? 'member-list__seat' : undefined}>{member.storyteller ? '主持本局' : member.seat === null ? '未落座' : `${member.seat} 号座位`}</span>
                  {persona && persona.nickname !== member.name && <span>{persona.nickname}</span>}
                </div>
              </div>
            </div>
            {(canSeat || more) && <div className="member-list__quick-actions">
              {canSeat && (member.seat === null
                ? <button type="button" className="button button--secondary" aria-label={`安排${member.name}入座`} disabled={busy} onClick={() => onArrange(member)}>安排入座</button>
                : <button type="button" className="button button--secondary" aria-label={`将${member.name}移出座位`} disabled={busy} onClick={() => onUnseat(member)}>移出座位</button>)}
              {more && <button type="button" className="icon-button member-list__more" aria-label={`${member.name}的更多操作`} aria-expanded={expanded} aria-controls={actionsId} onClick={() => setExpandedMember(expanded ? undefined : member.id)}><Ellipsis size={18} /></button>}
            </div>}
          </div>
          {more && <div className="member-list__expanded" id={actionsId} hidden={!expanded}>
            {canSetPersona && <label className="member-list__persona"><span>AI 人设</span><select aria-label={`${member.name}的人设`} value={member.personaId ?? ''} disabled={busy} onChange={event => onSetPersona?.(member, event.target.value)}>
              {snapshot.personas.map(item => <option key={item.id} value={item.id}>{item.nickname}</option>)}
            </select></label>}
            <div className="member-list__secondary-actions">
            {transferHost && <button type="button" className="button button--secondary" disabled={busy} onClick={() => transferHost(member)}>转让房主</button>}
            {canTransfer && <button type="button" className="button button--secondary" disabled={busy} onClick={() => onTransferStoryteller?.(member)}>转让说书人</button>}
            {canRemove && <button type="button" className="button button--danger" aria-label={member.aiControlled ? `移除 AI 玩家 ${member.name}` : `将${member.name}移出房间`} disabled={busy} onClick={() => onKick(member)}>{member.aiControlled ? '移除 AI' : '移出房间'}</button>}
            </div>
          </div>}
        </li>;
  }
  return <div className="game-panel-body room-members-panel">
    <header className="member-overview">
      <div><h3>房间成员 <span className="member-overview__count">{members.length}{snapshot.memberLimit !== undefined && ` / ${snapshot.memberLimit}`}</span></h3>
        <p>已落座 <strong>{seated.length} / {snapshot.seats.length}</strong><span>真人 {members.length - aiCount} · AI {aiCount}</span></p>
      </div>
      <div className="member-overview__actions">
        {aiSeats && <button type="button" className="button button--secondary" aria-label="选择空座位添加 AI" disabled={busy || !emptySeats || !available} onClick={aiSeats.pick}><Bot size={16} />添加 AI</button>}
        {onInvite && <button type="button" className="button button--secondary" onClick={onInvite}><UserPlus size={16} />邀请好友</button>}
      </div>
    </header>
    {(members.length > 0 || snapshot.storytellerKind === 'ai') && <section className="member-group">
      <ul className="member-list" aria-label="房间成员列表">
        {snapshot.storytellerKind === 'ai' && <Fragment key="ai-storyteller">
          <li className="member-list__group-heading" role="presentation"><h4>主持与观众 <span>{standing.length + 1}</span></h4></li>
          <li className="member-list__ai-host"><BookOpen size={20} /><div><strong>AI 说书人</strong><p>主持本局，不占玩家座位，使用选择 AI 时的账号模型配置</p></div></li>
        </Fragment>}
        {members.map((member, index) => <Fragment key={member.id}>
          {member.seat === null && index === 0 && snapshot.storytellerKind !== 'ai' && <li className="member-list__group-heading" role="presentation"><h4>主持与观众 <span>{standing.length}</span></h4></li>}
          {member.seat !== null && (index === 0 || members[index - 1]?.seat === null) && <li className="member-list__group-heading" role="presentation"><h4>已落座 <span>{seated.length}</span></h4></li>}
          {renderMember(member)}
        </Fragment>)}
      </ul>
    </section>}
    {!members.length && <div className="game-empty"><UserRound size={36} /><h3>房间里还没有成员</h3><p>成员加入后会显示在这里。</p></div>}
    {(aiSeats || storytellerActions) && <div className="member-management">
      {aiSeats && <details className="member-management__section"><summary><Bot size={16} /><span>AI 玩家管理</span><small>{aiCount} 位</small><ChevronDown size={16} /></summary>
        <div className="member-management__body">
          <p className="muted">AI 玩家将使用开局时房主的模型配置；含 AI 玩家的对局会保留记录，不计入胜率。</p>
          {available < emptySeats && <p role="status">当前还有 {emptySeats} 个空座位，成员名额剩余 {available} 个。</p>}
          <div className="button-row"><button type="button" className="button button--secondary" disabled={busy || !emptySeats || available < emptySeats} onClick={aiSeats.fill}>用 AI 填满空座位</button>
            <button type="button" className="button button--danger" disabled={busy || !aiCount} onClick={aiSeats.clear}>清除全部 AI</button></div>
        </div>
      </details>}
      {storytellerActions && <details className="member-management__section"><summary><BookOpen size={16} /><span>说书人身份</span><small>{snapshot.storytellerKind === 'ai' ? 'AI 主持' : '成员主持'}</small><ChevronDown size={16} /></summary><div className="member-management__body">
      <p className="muted">{snapshot.storytellerKind === 'ai' ? '准备阶段可以收回说书人由你主持，或交给其他成员；对局开始后锁定。' : `准备阶段可以把说书人交给其他成员${storytellerHostControls ? '或 AI' : ''}；对局开始后锁定。`}</p>
      {storytellerHostControls && <div className="button-row">
        {canTakeStoryteller && <button type="button" className="button button--secondary" disabled={busy} onClick={onTakeStoryteller}>由我主持</button>}
        {canUseAiStoryteller && <button type="button" className="button button--secondary" disabled={busy} onClick={onUseAiStoryteller}>交给 AI 说书人</button>}
      </div>}
      </div></details>}
    </div>}
    {(canLeave || canDisband) && <footer className="member-room-actions">
    {canLeave && <div className="member-room-actions__row">
      <p>离开后将退出本房间，不影响其他成员继续游戏。</p>
      <button type="button" className="button button--secondary" disabled={busy} onClick={onLeaveRoom}>离开房间</button>
    </div>}
    {canDisband && <div className="member-room-actions__row">
      <p>解散后所有成员将回到大厅，房间不再可用。</p>
      <button type="button" className="button button--danger" disabled={busy} onClick={onDisband}>解散房间</button>
    </div>}
    </footer>}
  </div>;
}
