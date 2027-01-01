import { useCopy } from '../../../shared/i18n';
import { compactViewportQuery, useViewportMatch } from '../../../shared/useViewportMatch';
import { CompactGroup, CompactMenu } from '../../../shared/ui/CompactControls';
import { Fragment, useState } from 'react';
import { BookOpen, Bot, Check, Pencil, UserPlus, UserRound, X } from 'lucide-react';
import { FramedAvatar } from '../../account/FramedAvatar';
import { AiConfigAlert, type AiConfigIssue } from '../preparation/SetupControls';
import type { RoomMember, RoomSnapshot } from '../model';
import './room-members.css';
import { HostVoiceControl, VoiceIndicator } from '../voice/VoiceRoom';
import { RoomEndControls, type RoomEndOptions } from './RoomEndControls';

type Rename = (memberId: string, name: string) => Promise<void>;

function MemberNickname({ member, busy, onRename }: { member: RoomMember; busy: boolean; onRename: Rename }) {
  const { t, english } = useCopy();
  const [draft, setDraft] = useState<string>();
  const [failed, setFailed] = useState(false);
  const [saving, setSaving] = useState(false);
  const label = english ? member.seat === null ? 'Display name' : `Display name for #${member.seat}` : member.seat === null ? '玩家昵称' : `${member.seat}号玩家昵称`;
  if (draft === undefined) return <button type="button" className="member-list__name member-list__profile" aria-label={english ? `Edit ${label} for ${member.name}` : `修改${label}，${member.name}`}
    onClick={() => { setDraft(member.name); setFailed(false); }}>{member.name} <Pencil size={12} /></button>;
  return <form className="member-list__nickname" onSubmit={async event => {
    event.preventDefault();
    if (busy || saving) return;
    setSaving(true); setFailed(false);
    try { await onRename(member.id, draft.trim()); setDraft(undefined); }
    catch { setFailed(true); }
    finally { setSaving(false); }
  }}>
    <div className="member-list__nickname-field">
      <span>{member.seat === null ? t('未落座') : english ? `#${member.seat}` : `${member.seat} 号`}</span>
      <input type="text" autoFocus aria-label={label} autoComplete="off" enterKeyHint="done" maxLength={24} value={draft}
        disabled={saving} onFocus={event => event.target.select()} onChange={event => setDraft(event.target.value)}
        onKeyDown={event => {
          if (event.key === 'Escape' && !event.nativeEvent.isComposing) setDraft(undefined);
        }} />
      <button type="button" aria-label={t('取消')} title={t('取消')} disabled={saving} onClick={() => setDraft(undefined)}>
        <X size={17} aria-hidden="true" />
      </button>
      <button type="submit" aria-label={t('保存')} title={t('保存')} disabled={busy || saving}>
        <Check size={18} strokeWidth={2.5} aria-hidden="true" />
      </button>
    </div>
    {failed && <span className="form-error" role="alert">{t('昵称未保存，请重试。')}</span>}
  </form>;
}

export function RoomMembersPanel({ snapshot, endOptions, aiSeats, aiConfigIssue, aiTrialMaxSeats, onConfigureAi, canArrange, canKick, canLeave, busy, onArrange, onUnseat, onKick, onLeaveRoom, onViewProfile, onInvite, onTransferHost, canTransferStoryteller = false, canTakeStoryteller = false, canUseAiStoryteller = false, onTransferStoryteller, onTakeStoryteller, onUseAiStoryteller, onRename }: {
  endOptions?: RoomEndOptions;
  onRename?: Rename;
  aiSeats?: { pick?(): void; fill?(): void; clear(): void };
  aiConfigIssue?: AiConfigIssue;
  aiTrialMaxSeats?: number;
  onConfigureAi?(): void;
  snapshot: RoomSnapshot; canArrange: boolean; canKick: boolean; canLeave: boolean; busy: boolean;
  onArrange(member: RoomMember): void; onUnseat(member: RoomMember): void; onKick(member: RoomMember): void; onLeaveRoom(): void;
  onViewProfile?(member: RoomMember): void; onInvite?(): void; onTransferHost?(member: RoomMember): void;
  canTransferStoryteller?: boolean; canTakeStoryteller?: boolean; canUseAiStoryteller?: boolean;
  onTransferStoryteller?(member: RoomMember): void; onTakeStoryteller?(): void; onUseAiStoryteller?(): void;
}) {
  const { t, english } = useCopy();
  const compact = useViewportMatch(compactViewportQuery);
  const members = [...snapshot.roomMembers].sort((a, b) => a.seat === null ? b.seat === null ? 0 : -1 : b.seat === null ? 1 : a.seat - b.seat);
  const seated = members.filter(member => member.seat !== null);
  const standing = members.filter(member => member.seat === null);
  const emptySeats = snapshot.seats.filter(seat => !seat.playerId).length;
  const available = snapshot.memberLimit === undefined ? emptySeats : Math.max(0, snapshot.memberLimit - members.length);
  const aiCount = members.filter(member => member.aiControlled).length;
  const currentStoryteller = members.find(member => member.storyteller);
  const storytellerHostControls = canTakeStoryteller || canUseAiStoryteller;
  const showStorytellerBar = snapshot.storytellerKind === 'ai' || storytellerHostControls || canTransferStoryteller;

  function renderMember(member: RoomMember) {
    const traveler = snapshot.extras?.travelers.some(person => person.seat === member.seat);
    const canSeat = canArrange && !member.storyteller && !member.aiControlled && !traveler;
    const canRemove = member.aiControlled ? !!aiSeats : canKick && !member.self && !member.host && !member.storyteller;
    const canTransfer = canTransferStoryteller && !member.self && !member.storyteller && !member.aiControlled && !traveler;
    const transferHost = !member.self && !member.aiControlled ? onTransferHost : undefined;
    const hasActions = canSeat || !!transferHost || canTransfer || canRemove;
    const name = <>{member.name}{member.self && <em>{t('（我）')}</em>}</>;

    const more = <>
      {canTransfer && <button type="button" className="button button--ghost member-list__subtle-action" aria-label={english ? `Make ${member.name} Storyteller` : `将说书人转让给${member.name}`} disabled={busy} onClick={() => onTransferStoryteller?.(member)}>{t('转让说书人')}</button>}
      {transferHost && <button type="button" className="button button--ghost member-list__subtle-action" aria-label={english ? `Make ${member.name} host` : `将房主转让给${member.name}`} disabled={busy} onClick={() => transferHost(member)}>{t('转让房主')}</button>}
      {canRemove && <button type="button" className="button button--ghost member-list__danger-action" aria-label={english ? `Remove ${member.name} from the room` : member.aiControlled ? `移除 AI 玩家 ${member.name}` : `将${member.name}移出房间`} disabled={busy} onClick={() => onKick(member)}>{member.aiControlled ? t('移除') : t('移出')}</button>}
    </>;

    return <li key={member.id} className={`member-list__row${member.self ? ' member-list__row--self' : ''}`}>
      <div className="member-list__main">
        <div className="member-list__identity">
          <FramedAvatar profile={{ displayName: member.name, avatar: member.avatar }} size={32} />
          <div className="member-list__copy">
            <div className="member-list__name-line">
              {onRename && !member.storyteller && !member.self && !traveler
                ? <MemberNickname member={member} busy={busy} onRename={onRename} />
                : !member.self && !member.aiControlled && !member.guest && onViewProfile
                ? <button type="button" className="member-list__name member-list__profile" aria-label={english ? `View ${member.name}’s profile` : `查看${member.name}的个人主页`} title={t('查看个人主页')} onClick={() => onViewProfile(member)}>{name}</button>
                : <span className="member-list__name">{name}</span>}
              {member.guest && <span className="member-list__badge">{t('游客')}</span>}
              {traveler && <span className="member-list__badge">{t('旅行者')}</span>}
              {member.host && <span className="member-list__badge">{t('房主')}</span>}
              {member.storyteller && <span className="member-list__badge">{t('说书人')}</span>}
              {member.aiControlled && <span className="member-list__badge member-list__badge--ai">AI</span>}
            </div>
            <div className="member-list__meta">
              <VoiceIndicator account={member.id} memberList />
              <span className={member.seat !== null ? 'member-list__seat' : undefined}>{member.storyteller ? t('主持本局') : member.seat === null ? t('未落座') : english ? `Seat ${member.seat}` : `${member.seat} 号座位`}</span>
            </div>
          </div>
        </div>
        {hasActions && <div className="member-list__actions">
          {canSeat && (onRename && member.seat !== null
            ? <button type="button" className={compact ? 'text-button member-seat-action' : 'button button--secondary'} aria-label={english ? `Change seat for ${member.name}` : `为${member.seat}号 ${member.name}换座`} disabled={busy} onClick={() => onArrange(member)}>{t('换座')}</button>
            : member.seat === null
            ? <button type="button" className={compact ? 'text-button member-seat-action' : 'button button--secondary'} aria-label={english ? `Seat ${member.name}` : `安排${member.name}入座`} disabled={busy} onClick={() => onArrange(member)}>{compact ? t('入座') : t('安排入座')}</button>
            : <button type="button" className={compact ? 'text-button member-seat-action' : 'button button--secondary'} aria-label={english ? `Unseat ${member.name}` : `将${member.name}移出座位`} disabled={busy} onClick={() => onUnseat(member)}>{compact ? t('离座') : t('移出座位')}</button>)}
          {compact ? (canTransfer || transferHost || canRemove) && <CompactMenu title={member.name + ' · ' + t('成员操作')} disabled={busy}>{more}</CompactMenu> : more}
        </div>}
      </div>
    </li>;
  }

  const toolbar = <section className="member-toolbar" aria-label={t('房间快捷管理')}>
      {aiConfigIssue && (aiSeats || snapshot.storytellerKind === 'ai' || canUseAiStoryteller) && <AiConfigAlert issue={aiConfigIssue} maxAiSeats={aiTrialMaxSeats} onConfigure={onConfigureAi} />}
      {showStorytellerBar && <div className="member-toolbar__row">
        <div className="member-toolbar__info">
          <BookOpen size={16} aria-hidden="true" />
          <div>
            <strong>{snapshot.storytellerKind === 'ai' ? t('AI 说书人主持') : currentStoryteller ? english ? `Storyteller: ${currentStoryteller.name}` : `说书人：${currentStoryteller.name}` : t('成员主持')}</strong>
            <p>{snapshot.storytellerKind === 'ai'
              ? t('不占玩家座位，使用选择 AI 时的账号模型配置。')
              : canUseAiStoryteller ? t('准备阶段可切换为 AI 主持，或在成员列表中转让说书人。') : t('准备阶段可在成员列表中转让说书人。')}</p>
          </div>
        </div>
        {storytellerHostControls && <div className="member-toolbar__actions">
          {canTakeStoryteller && <button type="button" className="button button--secondary" disabled={busy} onClick={onTakeStoryteller}>{t('由我主持')}</button>}
          {canUseAiStoryteller && <button type="button" className="button button--secondary" disabled={busy} onClick={onUseAiStoryteller}>{t('交给 AI 说书人')}</button>}
        </div>}
      </div>}

      {aiSeats && <div className="member-toolbar__row">
        <div className="member-toolbar__info">
          <Bot size={16} aria-hidden="true" />
          <div>
            <strong>{t('AI 玩家')} <span className="member-toolbar__count">{aiCount}{!english && ' 位'}</span></strong>
            <p>{!aiSeats.pick ? t('游客主持真人局，请在开始前清除 AI 玩家。') : available < emptySeats
              ? <span role="status">{english ? `Empty seats: ${emptySeats} · Places left: ${available}` : `还有 ${emptySeats} 个空座位，成员名额剩余 ${available} 个。`}</span>
              : t('使用开局时房主的模型配置；含 AI 对局不计入胜率。')}</p>
          </div>
        </div>
        <div className="member-toolbar__actions member-toolbar__actions--ai">
          {aiSeats.pick && <button type="button" className="button button--secondary" aria-label={t('选择空座位添加 AI')} disabled={busy || !emptySeats || !available} onClick={aiSeats.pick}>{compact ? t('选座添加') : t('添加 AI')}</button>}
          {aiSeats.fill && <button type="button" className="button button--secondary" aria-label={t('用 AI 填满空座位')} disabled={busy || !emptySeats || available < emptySeats} onClick={aiSeats.fill}>{compact ? t('补齐空位') : t('用 AI 填满空座位')}</button>}
          <button type="button" className="button button--ghost member-list__danger-action" aria-label={t('清除全部 AI')} disabled={busy || !aiCount} onClick={aiSeats.clear}>{compact ? t('清除全部') : t('清除全部 AI')}</button>
        </div>
      </div>}
    </section>;

  return <div className="game-panel-body room-members-panel">
    {endOptions && <RoomEndControls options={endOptions} />}
    <header className="member-overview">
      <div>
        <h3>{t('房间成员')} <span className="member-overview__count">{members.length}{!onRename && snapshot.memberLimit !== undefined && ` / ${snapshot.memberLimit}`}</span></h3>
        <p>{t('已落座')} <strong>{seated.length} / {snapshot.seats.length}</strong>{!onRename && <span>{t('真人')} {members.length - aiCount} · AI {aiCount}</span>}</p>
      </div>
      {onInvite && <div className="member-overview__actions">
        <button type="button" className="button button--secondary" onClick={onInvite}><UserPlus size={16} />{t('邀请好友')}</button>
      </div>}
    </header>

    <HostVoiceControl />
    {aiSeats ? toolbar : showStorytellerBar && <CompactGroup title={t('主持方式')}
      summary={snapshot.storytellerKind === 'ai' ? 'AI 主持' : currentStoryteller?.name}>
      {toolbar}
    </CompactGroup>}

    {members.length > 0 && <section className="member-group">
      <ul className="member-list" aria-label={t('房间成员列表')}>
        {members.map((member, index) => <Fragment key={member.id}>
          {member.seat === null && index === 0 && <li className="member-list__group-heading" role="presentation"><h4>{t('主持与观众')} <span>{standing.length}</span></h4></li>}
          {member.seat !== null && (index === 0 || members[index - 1]?.seat === null) && <li className="member-list__group-heading" role="presentation"><h4>{t('已落座')} <span>{seated.length}</span></h4></li>}
          {renderMember(member)}
        </Fragment>)}
      </ul>
    </section>}

    {!members.length && <div className="game-empty"><UserRound size={36} /><h3>{t('房间里还没有成员')}</h3><p>{t('成员加入后会显示在这里。')}</p></div>}

    {canLeave && <footer className="member-room-actions">
      <div className="member-room-actions__row">
        <p>{t('离开后将退出本房间，不影响其他成员继续游戏。')}</p>
        <button type="button" className="button button--secondary" disabled={busy} onClick={onLeaveRoom}>{t('离开房间')}</button>
      </div>
    </footer>}
  </div>;
}
