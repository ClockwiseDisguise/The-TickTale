import { actionText } from '../actions/actionText';
import { useCopy } from '../../../shared/i18n';
import { useLive } from '../../single-player/live-storytelling/context';
import type { RoomTime } from '../roomTime';
import { useContext, type ReactNode } from 'react';
import { Moon } from 'lucide-react';
import type { NightAction, RoomSnapshot } from '../model';
import { Clock } from '../panels/Clock';
import { playerName } from '../text/playerName';
import { nightActionName } from './actionNames';
import { ActionCardShell, HostWakeReminder } from '../actions/ActionCardShell';
import { formatActionCopy } from '../actions/actionCopy';
import { ActionIcon } from './ActionIcon';
import { roomRoleById } from '../../../shared/roles/roomCatalog';
import { presentationForRole, roleActionPrompt, roleSubmittedPrompt, roleUsesContentReceipt, roleWaitingText, stripRolePrefix, toLiveChoosingPrompt } from '../actions/rolePresentation';
import { resolveAbilityOwnership } from '../actions/abilityOwnership';
import { Avatar } from '../../../shared/ui/Avatar';
import { GameText, RoleName } from '../text/GameText';

export function DeliveryLabel() {
  const { t } = useCopy();
  return useLive() ? t('确认信息') : t('确认发送');
}

/** Shared ownership, timing and feedback for role interaction cards. */
export function ActionFrame({ action, snapshot, now, title, eventTitle, description, submitted = false, waiting, className = '', children, footer, contentMode, specialEffects, allowHostInspect = false }: {
  action: NightAction; snapshot: RoomSnapshot; now?: RoomTime; title?: string; eventTitle?: string; description?: string | null;
  submitted?: boolean; waiting?: string; className?: string; children: ReactNode; footer?: ReactNode; contentMode?: 'standard' | 'editor';
  specialEffects?: ReactNode; allowHostInspect?: boolean;
}) {
  const { t, english } = useCopy();
  const localize = (text: string) => actionText(text, snapshot.seats);
  const actor = snapshot.seats.find(seat => seat.id === action.actorId);
  const storytellerActor = action.actorId === '0';
  const actorName = storytellerActor ? t('说书人') : actor ? playerName(actor.number, actor.name) : '对应玩家';
  const chooser = action.decision?.kind === 'choose' && action.decision.ownerSeat !== undefined ? snapshot.seats.find(seat => seat.number === action.decision!.ownerSeat) : actor;
  const chooserName = chooser ? playerName(chooser.number, chooser.name) : actorName;
  const live = useLive();
  const copyViewer = snapshot.viewer === 'storyteller' ? 'storyteller' : 'player';
  const storyteller = action.decision?.kind === 'storyteller';
  const delegated = action.status === 'delegated';
  const allowed = action.canAnswer !== false && action.decision?.canAnswer !== false;
  const accepted = action.cardStage === 'accepted' || action.cardStage === 'completed';
  const pending = submitted || action.cardStage === 'submitting' || (action.canAnswer === false && action.decision?.canAnswer === true);
  const contentReceipt = roleUsesContentReceipt(action);
  const nightCompleted = action.cardStage === 'completed' && action.phaseKey?.startsWith('N');
  const informationStep = action.decision?.kind === 'storyteller' && ['information', 'pairInformation', 'dreamerInformation', 'savantInformation', 'artistInformation', 'subjectiveInformation', 'fishermanAdvice', 'informationPlan', 'roleListInformation', 'recognition', 'bluffs'].includes(action.decision.type);
  const submittedText = snapshot.viewer === 'storyteller'
    ? live
      ? accepted ? (informationStep ? t('已确认信息') : storyteller ? t('已确认') : t('已记录')) : (storyteller ? t('正在确认…') : t('正在记录…'))
      : accepted ? (informationStep ? t('已发送') : t('已确认')) : (informationStep ? t('正在发送…') : t('正在提交…'))
    : accepted ? formatActionCopy(nightCompleted ? 'player.night.complete' : contentReceipt ? 'player.content.accepted' : 'player.accepted', {}, !!live) : formatActionCopy('player.sending', {}, !!live);
  const ownership = storyteller ? `由说书人处理${actor ? ` · 对应玩家：${actorName}` : ''}`
    : delegated ? (live ? '当前由说书人代录选择。' : '行动已超时，当前由说书人托管选择。')
    : live ? `代录 ${chooserName} 的选择`
    : `由${snapshot.selfSeatId === chooser?.id ? t('你') : chooserName}选择`;
  const abilityOwnership = resolveAbilityOwnership(action, snapshot);
  const headerRoleId = abilityOwnership.headerRoleId;
  const evilSetup = ['__recognition', '__minions', '__demon', '__bluffs'].includes(headerRoleId);
  const headerTitle = eventTitle ?? (roomRoleById(headerRoleId) ? <RoleName id={headerRoleId} />
    : evilSetup ? <span className="game-text game-text--evil">{title ?? nightActionName(action)}</span>
    : title ?? nightActionName(action));
  const choosing = live && action.decision?.kind === 'choose' && !action.decision.group && allowed;
  const jointWake = useContext(HostWakeReminder);
  const wake = !jointWake && choosing && snapshot.phase === 'night' && chooser && (action.choiceIndex ?? 1) === 1
    && 'queue' in snapshot && !snapshot.queue.some(previous => previous !== action && action.actionId && previous.actionId === action.actionId
      && previous.decisionKind === 'choose' && previous.status === 'done' && previous.actorId === action.actorId);
  const hostLabel = choosing && chooser && chooser.id !== actor?.id
    ? actorName + ' · ' + (wake ? '唤醒' : '由') + chooserName + (wake ? '' : t('选择'))
    : wake ? '唤醒' + chooserName : actorName;
  const header = <><div className="action-shell__role">{snapshot.viewer === 'storyteller' && actor && <Avatar profile={{ displayName: actor.name ?? actorName, avatar: actor.avatar }} size={56} />}{headerRoleId && <ActionIcon roleId={headerRoleId} size={56} />}<div className="action-shell__identity"><h3>{headerTitle}</h3>{snapshot.viewer === 'storyteller' && <span className="action-shell__source" title={hostLabel}>{hostLabel}</span>}</div></div>{!live && action.deadline !== undefined && now !== undefined && <Clock deadline={action.deadline} now={now} paused={snapshot.paused} disconnected={snapshot.network.connection !== 'connected'} label={t('本次行动剩余')} compact />}</>;
  const frozenPrompt = snapshot.viewer === 'player' && !storyteller && (pending || accepted) ? roleSubmittedPrompt(action) : undefined;
  const waitingPrompt = !allowed && !pending && !accepted && snapshot.viewer === 'storyteller' && !storyteller ? roleWaitingText(action, copyViewer, chooserName, !!live) : undefined;
  const grantedPlayerPrompt = snapshot.viewer === 'player' && abilityOwnership.usingAbilityRoleId && action.decision?.type === 'choosePlayer' && action.choiceOperation !== 'exchange'
    ? presentationForRole(abilityOwnership.usingAbilityRoleId)?.targetPrompt
    : undefined;
  const rawPromptText = frozenPrompt ?? waitingPrompt ?? description ?? grantedPlayerPrompt ?? roleActionPrompt(action, copyViewer, snapshot, !!live) ?? action.decision?.prompt ?? action.trigger ?? '';
  const perceived = roomRoleById(abilityOwnership.perceivedRoleId);
  const liveTarget = choosing && action.decision?.type === 'choosePlayer' && action.decision.min === action.decision.max
    && !action.grantedByOther && !action.decision.requiredSeats?.length && !action.decision.atLeastOneOf?.length
    && !action.choiceContext && !action.decision.choiceContext
    && !action.choiceOperation && !pending && !accepted
    ? presentationForRole(abilityOwnership.usingAbilityRoleId ?? action.roleId)?.liveTarget : undefined;
  const stripped = stripRolePrefix(rawPromptText);
  const body = liveTarget && action.decision?.type === 'choosePlayer' && liveTarget.count === action.decision.max
    ? liveTarget.prompt : choosing && !pending && !accepted ? toLiveChoosingPrompt(stripped) : stripped;
  const promptRole = perceived ?? (snapshot.viewer === 'storyteller' && informationStep ? roomRoleById(abilityOwnership.usingAbilityRoleId) : undefined);
  const localized = localize(body);
  const promptText = !promptRole || english && localized !== body ? localized : localize( body.replaceAll(`告诉${promptRole.name}`, '告诉他').replaceAll(`告知${promptRole.name}`, '告知他'));
  const abilityLead = !eventTitle && perceived
    ? <span className="action-shell__ability-lead">{english ? <>{actorName || 'This player'} thinks they are the <RoleName id={perceived.id} />.</> : <>{actor ? `${actor.number}号玩家` : '该玩家'}以为自己是<RoleName id={perceived.id} />。</>}</span>
    : !eventTitle && abilityOwnership.usingAbilityRoleId
    ? <span className="action-shell__ability-lead">{english ? <>{snapshot.viewer === 'storyteller' ? actorName + ' is' : 'You are'} using the <RoleName id={abilityOwnership.usingAbilityRoleId} /> ability. </> : <>{snapshot.viewer === 'storyteller' ? `${actorName}正在使用` : '你正在使用'}<RoleName id={abilityOwnership.usingAbilityRoleId} />的能力，</>}</span>
    : null;
  const reselect = (snapshot.viewer === 'player' || choosing) && action.decision?.reselect && !pending && !accepted;
  const prompt = <>{reselect && (live ? '请重新记录选择。' : '请重新进行选择。')}{abilityLead}<GameText text={reselect ? promptText.replace(/^请重新进行选择。/, '') : promptText} seats={snapshot.seats} /></>;
  const waitingOnly = !allowed && !pending && !accepted && !allowHostInspect;
  const waitingText = delegated ? (live ? t('已由说书人记录。') : t('已由说书人代选。'))
    : waitingPrompt ?? waiting ?? (copyViewer === 'player' ? t('请等待说书人。') : roleWaitingText(action, copyViewer, chooserName, !!live));
  const choice = !waitingOnly ? children : <div className="action-shell__waiting"><span className="action-shell__orb" aria-hidden="true"><Moon size={22} /></span><p role="status"><GameText text={localize(waitingText)} seats={snapshot.seats} /></p></div>;
  const bottom = pending || accepted ? <p role="status" className={action.cardStage === 'completed' ? undefined : 'action-shell__status--muted'}>{submittedText}</p> : waitingOnly ? null : footer ?? <span className="action-card__ownership">{ownership}</span>;
  const common = { header, abilityRoleId: action.roleId, prompt: waitingOnly || description === null ? null : prompt, choice, footer: bottom, contentMode: contentMode ?? presentationForRole(action.roleId)?.contentMode, className: `${delegated ? 'action-card--delegated ' : ''}${className}` };
  return snapshot.viewer === 'storyteller' ? <ActionCardShell {...common} viewer="storyteller" hasEffects={!!specialEffects || !!action.effects?.length} effects={specialEffects ?? (action.effects?.length ? <ul className="action-shell__effect-list">{action.effects.map((effect, index) => <li key={index}><GameText text={actionText(effect, snapshot.seats)} seats={snapshot.seats} /></li>)}</ul> : undefined)} /> : <ActionCardShell {...common} viewer="player" />;
}
