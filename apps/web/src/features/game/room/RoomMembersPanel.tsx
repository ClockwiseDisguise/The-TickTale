import { UserPlus, UserRound } from 'lucide-react';
import { FramedAvatar } from '../../account/FramedAvatar';
import type { RoomMember, RoomSnapshot } from '../model';

export function RoomMembersPanel({ snapshot, aiSeats, canArrange, canKick, canDisband, canLeave, busy, onArrange, onUnseat, onKick, onDisband, onLeaveRoom, onViewProfile, onInvite, onTransferHost, canTransferStoryteller = false, canTakeStoryteller = false, canUseAiStoryteller = false, onTransferStoryteller, onTakeStoryteller, onUseAiStoryteller, onSetPersona }: {
  aiSeats?: { pick(): void; fill(): void; clear(): void };
  snapshot: RoomSnapshot; canArrange: boolean; canKick: boolean; canDisband: boolean; canLeave: boolean; busy: boolean;
  onArrange(member: RoomMember): void; onUnseat(member: RoomMember): void; onKick(member: RoomMember): void; onDisband(): void; onLeaveRoom(): void;
  onViewProfile?(member: RoomMember): void; onInvite?(): void; onTransferHost?(member: RoomMember): void;
  canTransferStoryteller?: boolean; canTakeStoryteller?: boolean; canUseAiStoryteller?: boolean;
  onTransferStoryteller?(member: RoomMember): void; onTakeStoryteller?(): void; onUseAiStoryteller?(): void;
  onSetPersona?(member: RoomMember, personaId: string): void;
}) {
  const members = [...snapshot.roomMembers].sort((a, b) => a.seat === null ? b.seat === null ? 0 : -1 : b.seat === null ? 1 : a.seat - b.seat);
  const emptySeats = snapshot.seats.filter(seat => !seat.playerId).length;
  const available = snapshot.memberLimit === undefined ? emptySeats : Math.max(0, snapshot.memberLimit - members.length);
  const aiCount = members.filter(member => member.aiControlled).length;
  const storytellerActions = canTransferStoryteller || canTakeStoryteller || canUseAiStoryteller;
  const storytellerHostControls = canTakeStoryteller || canUseAiStoryteller;
  const inviteMember = onInvite ? members.find(member => member.self) : undefined;
  const inviteButton = onInvite && <button type="button" className="button button--secondary" onClick={onInvite}><UserPlus size={16} />邀请好友</button>;
  const heading = onInvite && !inviteMember ? <div className="section-heading member-roster__heading">{inviteButton}</div> : null;
  if (!members.length) return <div className="game-panel-body"><div className="game-stack">{heading}<div className="game-empty"><UserRound size={36} /><h3>房间里还没有成员</h3><p>成员加入后会显示在这里。</p></div></div></div>;
  return <div className="game-panel-body room-members-panel"><div className="game-stack">
    {heading}
    {aiSeats && <section className="game-section">
      <h3>AI 玩家</h3>
      <p className="muted">AI 玩家使用开局时房主的模型配置。含 AI 玩家的对局会保存在参与者的「我的对局」中，不计入胜率。</p>
      {available < emptySeats && <p role="status">当前还有 {emptySeats} 个空座位，成员名额剩余 {available} 个。</p>}
      <div className="button-row">
        <button type="button" className="button button--primary" disabled={busy || !emptySeats || available < emptySeats} onClick={aiSeats.fill}>用 AI 填满空座位</button>
        <button type="button" className="button button--secondary" disabled={busy || !emptySeats || !available} onClick={aiSeats.pick}>选择空座位添加 AI</button>
        <button type="button" className="button button--ghost" disabled={busy || !aiCount} onClick={aiSeats.clear}>清除全部 AI</button>
      </div>
    </section>}
    <ul className="member-roster">
      {snapshot.storytellerKind === 'ai' && <li><div className="member-roster__identity"><span className="member-roster__name">AI 说书人</span><span className="muted">主持本局，不占玩家座位，使用选择 AI 时的账号模型配置</span></div></li>}
      {members.map(member => {
        const canSeat = canArrange && !member.storyteller && !member.aiControlled;
        const canRemove = member.aiControlled ? !!aiSeats : canKick && !member.self && !member.host && !member.storyteller;
        const canTransfer = canTransferStoryteller && !member.self && !member.storyteller && !member.aiControlled;
        const transferHost = !member.self && !member.aiControlled ? onTransferHost : undefined;
        const showInvite = onInvite && inviteMember?.id === member.id;
        return <li key={member.id} className={member.self ? 'member-roster__row--self' : undefined}>
          <div className="member-roster__identity">
            <div className="member-roster__head">
              {member.aiControlled && member.avatar && <FramedAvatar profile={{ displayName: member.name, avatar: member.avatar }} size={24} />}
              <span className="member-roster__name">{member.name}{member.self && <em>（我）</em>}</span>
            </div>
            <span className="member-roster__badges">
              {member.aiControlled && <span className="pill">AI</span>}
              {onSetPersona && member.aiControlled && snapshot.personas.length > 0 && <select className="member-roster__persona" aria-label={`${member.name}的人设`} value={member.personaId ?? ''} disabled={busy} onChange={event => onSetPersona(member, event.target.value)}>
                {snapshot.personas.map(persona => <option key={persona.id} value={persona.id}>{persona.nickname}</option>)}
              </select>}
              {member.host && <span className="pill">房主</span>}
              {member.storyteller && <span className="pill">说书人</span>}
              <span className="muted">{member.seat === null ? '未落座' : `${member.seat} 号座位`}</span>
              {!member.self && !member.aiControlled && onViewProfile && <button type="button" className="text-button member-roster__profile" onClick={() => onViewProfile(member)}>个人主页</button>}
            </span>
          </div>
          {(canSeat || canRemove || showInvite || canTransfer || transferHost) && <div className="member-roster__actions">
            {transferHost && <button type="button" className="button button--secondary" disabled={busy} onClick={() => transferHost(member)}>转让房主</button>}
            {showInvite && inviteButton}
            {canTransfer && <button type="button" className="button button--secondary" disabled={busy} onClick={() => onTransferStoryteller?.(member)}>转让说书人</button>}
            {canSeat && (member.seat === null
              ? <button type="button" className="button button--secondary" aria-label={`安排${member.name}入座`} disabled={busy} onClick={() => onArrange(member)}>安排入座</button>
              : <button type="button" className="button button--secondary" aria-label={`将${member.name}移出座位`} disabled={busy} onClick={() => onUnseat(member)}>移出座位</button>)}
            {canRemove && <button type="button" className="button button--danger" aria-label={member.aiControlled ? `移除 AI 玩家 ${member.name}` : `将${member.name}移出房间`} disabled={busy} onClick={() => onKick(member)}>{member.aiControlled ? '移除 AI' : '移出房间'}</button>}
          </div>}
        </li>;
      })}
    </ul>
    {storytellerActions && <section className="game-section">
      <h3>说书人身份</h3>
      <p className="muted">{snapshot.storytellerKind === 'ai' ? '准备阶段可以收回说书人由你主持，或交给其他成员；对局开始后锁定。' : `准备阶段可以把说书人交给其他成员${storytellerHostControls ? '或 AI' : ''}；对局开始后锁定。`}</p>
      {storytellerHostControls && <div className="button-row">
        {canTakeStoryteller && <button type="button" className="button button--secondary" disabled={busy} onClick={onTakeStoryteller}>由我主持</button>}
        {canUseAiStoryteller && <button type="button" className="button button--secondary" disabled={busy} onClick={onUseAiStoryteller}>交给 AI 说书人</button>}
      </div>}
    </section>}
    {canLeave && <section className="game-section">
      <h3>离开房间</h3>
      <p className="muted">离开后你不再是房间成员，房间内其他成员会继续留在房间。</p>
      <button type="button" className="button button--secondary" disabled={busy} onClick={onLeaveRoom}>离开房间</button>
    </section>}
    {canDisband && <section className="game-section">
      <h3>解散房间</h3>
      <p className="muted">解散后所有成员将回到大厅，房间不再可用。</p>
      <button type="button" className="button button--danger" disabled={busy} onClick={onDisband}>解散房间</button>
    </section>}
  </div></div>;
}
