import { useCopy } from '../../../shared/i18n';
import { useState, type ReactNode } from 'react';
import { useLive } from '../../single-player/live-storytelling/context';
import type { ConfirmationPresentation } from '../actions/actionReferenceCopy';
import { journalRoleId, journalRoleName } from '../journal/journalRendering';
import { Modal } from '../../../shared/ui/Modal';
import { roomRoleById } from '../../../shared/roles/roomCatalog';
import { RoleIcon } from '../../../shared/roles/RoleIcon';
import { AlignmentIcon } from './ActionIcon';
import type { Seat } from '../model';
import type { NightInformation } from './types';
import { AlignmentToken, CharacterToken, PlayerToken } from '../selection/SelectionTokens';
import { SeatLabels } from '../seats/SeatLabels';
import { RoleName } from '../text/GameText';

function ValueToken({ value, messageType }: { value?: NightInformation['value']; messageType?: NightInformation['messageType'] }) {
  const { t, english, label } = useCopy();
  const labels = { clockwise: '顺时针', counterclockwise: '逆时针', equal: '两侧等距', good: '善良方占优', evil: '邪恶方占优', neither: '双方均不占优' };
  if (value === 'good' || value === 'evil') return <><AlignmentToken alignment={value} /><span className="information-card__label">{label(labels[value])}</span></>;
  const booleanLabel = messageType === 'sameAlignment' ? value ? t('相同') : t('不同') : !english && messageType === 'demonAmongTwo' ? value ? '有' : t('无') : value ? t('是') : t('否');
  return <span className={`information-token information-token--value game-seat${typeof value === 'string' ? ' action-shell__value-text' : ''}`}>{typeof value === 'boolean' ? booleanLabel : typeof value === 'string' ? label(labels[value]) : value}</span>;
}

export function OptionResult({ text }: { text: string }) {
  return <span className={`information-token information-token--value game-seat round-option${text.length > 2 ? ' round-option--labelled' : ''}`}>{text}</span>;
}

export function EmptySelectionResult({ text, optionLabel }: { text: string; optionLabel?: string }) {
  const { t } = useCopy();
  return optionLabel ? <InformationCard label={t('已选答案')}><OptionResult text={optionLabel} /></InformationCard>
    : <div className="action-shell__waiting"><p>{text}</p></div>;
}

export function InformationCard({ label, children, description, className = '' }: { label: string; children?: ReactNode; description?: string; className?: string }) {
  return <section className={`information-card ${className}`} aria-label={label}>
    {children && <div className="information-card__items" role="list">{children}</div>}
    {description && <p className="information-card__description">{description}</p>}
  </section>;
}

export function ChoiceResultCard({ playerIds, roleIds, playerLabels, seats, label, value, awaitingValue = false, messageType }: {
  playerIds: readonly string[]; roleIds: readonly string[]; playerLabels?: readonly string[]; seats: Seat[]; label?: string; value?: number | boolean; awaitingValue?: boolean; messageType?: NightInformation['messageType'];
}) {
  const live = useLive();
  if (!playerIds.length && !roleIds.length && value === undefined && !awaitingValue) return null;
  return <InformationCard label={label ?? (live ? '已记录选择' : '已提交选择')}>
    {playerIds.map((id, index) => <InformationPlayer key={id} id={id} seats={seats} roleLabel={playerLabels?.[index]} />)}
    {roleIds.map(id => <div key={id} className="information-card__item" role="listitem">
      <CharacterToken roleId={id} /><span className="information-card__label"><RoleName id={id} fallback={id} /></span>
    </div>)}
    {value !== undefined ? <div className="information-card__item" role="listitem"><ValueToken value={value} messageType={messageType} /></div>
      : awaitingValue && <div className="information-card__item" aria-hidden="true">
        {messageType === 'demonAmongTwo' && <span className="information-token game-seat game-seat--empty" />}
      </div>}
  </InformationCard>;
}

/** Live and past confirmations must present the same authorized targets, in selection order. */
export function ConfirmationChoice({ presentation, seats }: { presentation: ConfirmationPresentation; seats: Seat[] }) {
  const { t } = useCopy();
  if (presentation.emptyChoiceText) return <EmptySelectionResult text={presentation.emptyChoiceText} optionLabel={presentation.optionLabel} />;
  const { targetSeats, roleIds, pairedRoles, playerLabels } = presentation;
  return <ChoiceResultCard label={t('行动目标')} value={presentation.decisionAnswer} seats={seats}
    playerIds={targetSeats.map(number => seats.find(seat => seat.number === number)?.id ?? String(number))}
    playerLabels={pairedRoles ? roleIds.map(id => journalRoleName(id)) : playerLabels}
    roleIds={pairedRoles ? [] : roleIds.map(journalRoleId)} />;
}

function InformationPlayer({ id, seats, roleLabel }: { id: string; seats: Seat[]; roleLabel?: string }) {
  const seat = seats.find(item => item.id === id || String(item.number) === id);
  return <div className="information-card__item" role="listitem">
    <PlayerToken seat={seat} showRevealedRole={false} />
    {seat ? <SeatLabels seat={seat} roleLabel={roleLabel} /> : <div className="seat-labels">
      <span className="seat-name">{id}号</span>{roleLabel && <span className="seat-role">{roleLabel}</span>}
    </div>}
  </div>;
}

export function DemonBluffsCard({ roleIds }: { roleIds: readonly string[] }) {
  const { t } = useCopy();
  if (!roleIds.length) return null;
  return <InformationCard label={t('恶魔伪装')}>{roleIds.map(roleId => <div className="information-card__item" role="listitem" key={roleId}>
    <CharacterToken roleId={roleId} />
    <span className="information-card__label"><RoleName id={roleId} fallback={roleId} /></span>
  </div>)}</InformationCard>;
}

export function ReceivedNightInformation({ information, seats, embedded = false }: { information: NightInformation[]; seats: Seat[]; embedded?: boolean }) {
  const { t } = useCopy();
  const receipts = information.filter(info => info.messageType !== 'identity');
  if (!receipts.length) return null;
  return <section className={`${embedded ? '' : 'game-section '}night-information`} aria-label={t('收到的信息')} tabIndex={-1}>{!embedded && <h3>{t('收到的信息')}</h3>}{receipts.reverse().map(info => <article className="night-information__receipt" key={info.id}>
    <p className="muted">{info.phaseLabel ?? `第 ${info.round} 夜`} · {info.sourceLabel ?? <RoleName id={info.sourceRoleId} fallback={info.sourceRoleId} />}</p>
    <InformationContent info={info} seats={seats} showDescription={info.sourceRoleId !== 'Empath' && info.sourceRoleId !== 'Fortuneteller'} />
  </article>)}</section>;
}

/** 决策预览与玩家回执共用同一份分组信息，避免头像、阵营和伪装混排。 */
export function InformationContent({ info, seats, showDescription = true }: { info: NightInformation; seats: Seat[]; showDescription?: boolean }) {
  const { t } = useCopy();
  const showAlignmentToken = !!info.alignment && !info.roleId;
  const hasTokens = !info.empty && (info.playerIds.length > 0 || !!info.roleId || showAlignmentToken || info.value !== undefined);
  const label = info.sourceLabel ?? `${roomRoleById(info.sourceRoleId)?.name ?? t('夜晚')}信息`;
  const description = showDescription ? info.text : undefined;
  return <>
    {info.recognition && <InformationCard label={info.sourceLabel ?? t('邪恶互认')}>{[
      { label: (info.recognition.demonIds?.length ?? 0) > 1 ? '恶魔候选' : t('恶魔'), ids: info.recognition.audience === 'demon' ? [] : info.recognition.demonIds ?? (info.recognition.demonId ? [info.recognition.demonId] : []) },
      { label: t('爪牙'), ids: info.recognition.minionIds },
    ].flatMap(group => group.ids.map(id => <InformationPlayer key={`${group.label}:${id}`} id={id} seats={seats} roleLabel={info.recognition?.audience === 'demon' && info.recognition.marionetteIds?.includes(id) ? '提线木偶' : group.label} />))}{info.recognition.audience === 'minions' && !(info.recognition.demonIds ?? (info.recognition.demonId ? [info.recognition.demonId] : [])).length && <p>{t('本次未展示恶魔')}</p>}</InformationCard>}
    {!info.recognition && !(info.messageType === 'demonBluffs' && info.roleIds?.length) && (hasTokens || description) &&
      <InformationCard label={label} description={description}>
        {hasTokens && <>
          {info.playerIds.map(id => <InformationPlayer key={id} id={id} seats={seats} />)}
          {info.roleId && <div className="information-card__item" role="listitem"><CharacterToken roleId={info.roleId} /><span className="information-card__label"><RoleName id={info.roleId} fallback={info.roleId} />{info.alignment && <span className={`game-text--${info.alignment}`}> · {info.alignment === 'good' ? t('善良阵营') : t('邪恶阵营')}</span>}</span></div>}
          {showAlignmentToken && info.alignment && <div className="information-card__item" role="listitem"><AlignmentToken alignment={info.alignment} /><span className="information-card__label"><span className={`game-text game-text--${info.alignment}`}>{info.alignment === 'good' ? t('善良阵营') : t('邪恶阵营')}</span></span></div>}
          {info.value !== undefined && <div className="information-card__item" role="listitem"><ValueToken value={info.value} messageType={info.messageType} /></div>}
        </>}
      </InformationCard>}
    {!info.empty && !!info.roleIds?.length && (info.messageType === 'demonBluffs' ? <DemonBluffsCard roleIds={info.roleIds} /> : <ChoiceResultCard playerIds={[]} roleIds={info.roleIds} seats={seats} label={t('告知角色')} />)}
  </>;
}

export function NightInformationNotice({ information, storageKey, blocked, onView, phaseKey }: { information: NightInformation[]; phaseKey?: string; storageKey: string; blocked: boolean; onView(): void }) {
  const { t } = useCopy();
  const [seen, setSeen] = useState<string[]>(() => {
    try { const stored: unknown = JSON.parse(sessionStorage.getItem(storageKey) ?? '[]'); return Array.isArray(stored) ? stored.filter((id): id is string => typeof id === 'string') : []; } catch { return []; }
  });
  // 发牌时送达的身份由发牌动画呈现；能力行动中的换角身份仍用通知提示。
  const unread = information.filter(info => (!phaseKey || !info.phaseKey || info.phaseKey === phaseKey)
    && !seen.includes(info.id) && !info.initialIdentity && !(info.messageType === 'identity' && !info.actionId));
  const pending = unread.at(-1);
  if (!pending || blocked) return null;
  function dismiss() {
    const next = [...seen, ...unread.map(info => info.id)]; setSeen(next);
    try { sessionStorage.setItem(storageKey, JSON.stringify(next)); } catch { /* In-memory acknowledgement remains available. */ }
  }
  const identity = pending.messageType === 'identity';
  const alignmentChange = pending.messageType === 'alignment' ? pending.alignment : undefined;
  const abilityChange = pending.messageType === 'abilityState' || pending.messageType === 'preacherChosen';
  const role = roomRoleById(pending.roleId);
  const day = (pending.phaseKey ?? phaseKey)?.startsWith('D');
  const received = day ? pending.messageType === 'fishermanAdvice' ? '收到渔夫的建议' : '收到白天信息' : '收到夜晚信息';
  const title = identity ? '你的身份变更为：' : alignmentChange ? '你的阵营变更为：' : abilityChange ? '能力状态变更' : received;
  return <Modal title={title} onClose={dismiss} footer={<button className="button button--primary" onClick={() => { dismiss(); onView(); }}>{t('去查看')}</button>}>
    {identity ? <div className="identity-notice"><RoleIcon role={role} size={96} /><strong><RoleName id={pending.roleId} fallback={pending.roleId} /></strong></div>
      : alignmentChange ? <div className="identity-notice"><AlignmentIcon alignment={alignmentChange} size={96} /><strong className={`game-text game-text--${alignmentChange}`}>{alignmentChange === 'good' ? t('善良阵营') : t('邪恶阵营')}</strong></div>
      : abilityChange ? <p>{pending.text}</p>
      : <p>说书人已向你发送{day ? t('白天') : t('夜晚')}信息，请前往「我的角色」查看。</p>}
  </Modal>;
}
