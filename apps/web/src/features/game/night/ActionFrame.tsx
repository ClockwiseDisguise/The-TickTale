import type { ReactNode } from 'react';
import { Moon } from 'lucide-react';
import type { NightAction, RoomSnapshot } from '../model';
import { Clock } from '../panels/Clock';
import { playerName } from '../text/playerName';
import { nightActionName } from './actionNames';
import { ActionCardShell } from '../actions/ActionCardShell';
import { formatActionCopy } from '../actions/actionCopy';
import { ActionIcon } from './ActionIcon';
import { roleById } from '../../../shared/roles/catalog';
import { presentationForRole, roleActionPrompt, roleSubmittedPrompt, roleUsesContentReceipt, roleWaitingText, stripRolePrefix } from '../actions/rolePresentation';
import { resolveAbilityOwnership } from '../actions/abilityOwnership';
import { Avatar } from '../../../shared/ui/Avatar';
import { GameText, RoleName } from '../text/GameText';

/** Shared ownership, timing and feedback for role interaction cards. */
export function ActionFrame({ action, snapshot, now, title, eventTitle, description, submitted = false, waiting, className = '', children, footer, contentMode, specialEffects, allowHostInspect = false }: {
  action: NightAction; snapshot: RoomSnapshot; now?: number; title?: string; eventTitle?: string; description?: string;
  submitted?: boolean; waiting?: string; className?: string; children: ReactNode; footer?: ReactNode; contentMode?: 'standard' | 'editor';
  specialEffects?: ReactNode; allowHostInspect?: boolean;
}) {
  const actor = snapshot.seats.find(seat => seat.id === action.actorId);
  const storytellerActor = action.actorId === '0';
  const actorName = storytellerActor ? '说书人' : actor ? playerName(actor.number, actor.name) : '对应玩家';
  const chooser = action.decision?.kind === 'choose' && action.decision.ownerSeat !== undefined ? snapshot.seats.find(seat => seat.number === action.decision!.ownerSeat) : actor;
  const chooserName = chooser ? playerName(chooser.number, chooser.name) : actorName;
  const copyViewer = snapshot.viewer === 'storyteller' ? 'storyteller' : 'player';
  const storyteller = action.decision?.kind === 'storyteller';
  const delegated = action.status === 'delegated';
  const allowed = action.canAnswer !== false && action.decision?.canAnswer !== false;
  const accepted = action.cardStage === 'accepted' || action.cardStage === 'completed';
  const pending = submitted || action.cardStage === 'submitting' || (action.canAnswer === false && action.decision?.canAnswer === true);
  const contentReceipt = roleUsesContentReceipt(action);
  const nightCompleted = action.cardStage === 'completed' && action.phaseKey?.startsWith('N');
  const informationStep = action.decision?.kind === 'storyteller' && ['information', 'pairInformation', 'dreamerInformation', 'savantInformation', 'artistInformation', 'subjectiveInformation', 'fishermanAdvice', 'informationPlan', 'roleListInformation', 'recognition', 'bluffs'].includes(action.decision.type);
  const submittedText = snapshot.viewer === 'storyteller' ? accepted ? informationStep ? '已发送' : '已确认' : informationStep ? '正在发送…' : '正在提交…'
    : accepted ? formatActionCopy(nightCompleted ? 'player.night.complete' : contentReceipt ? 'player.content.accepted' : 'player.accepted') : formatActionCopy('player.sending');
  const ownership = storyteller ? `由说书人处理${actor ? ` · 对应玩家：${actorName}` : ''}`
    : delegated ? '行动已超时，当前由说书人托管选择。'
    : `由${snapshot.selfSeatId === chooser?.id ? '你' : chooserName}选择`;
  const waitingText = pending ? submittedText : delegated ? '行动已超时，由说书人托管选择'
    : snapshot.viewer === 'storyteller' && !storyteller ? `等待 ${chooserName} 完成选择`
    : waiting ?? (snapshot.viewer === 'player' ? '等待夜晚推进…' : roleWaitingText(action, copyViewer, chooserName));
  const abilityOwnership = resolveAbilityOwnership(action, snapshot);
  const headerRoleId = abilityOwnership.headerRoleId;
  const evilSetup = ['__recognition', '__minions', '__demon', '__bluffs'].includes(headerRoleId);
  const headerTitle = eventTitle ?? (roleById(headerRoleId) ? <RoleName id={headerRoleId} />
    : evilSetup ? <span className="game-text game-text--evil">{title ?? nightActionName(action)}</span>
    : title ?? nightActionName(action));
  const header = <><div className="action-shell__role">{snapshot.viewer === 'storyteller' && actor && <Avatar profile={{ displayName: actor.name ?? actorName, avatar: actor.avatar }} size={56} />}{headerRoleId && <ActionIcon roleId={headerRoleId} size={56} />}<div className="action-shell__identity"><h3>{headerTitle}</h3>{snapshot.viewer === 'storyteller' && <span className="action-shell__source" title={actorName}>{actorName}</span>}</div></div>{action.deadline !== undefined && now !== undefined && <Clock deadline={action.deadline} now={now} paused={snapshot.paused} disconnected={snapshot.network.connection !== 'connected'} label="本次行动剩余" compact />}</>;
  const frozenPrompt = snapshot.viewer === 'player' && !storyteller && (pending || accepted) ? roleSubmittedPrompt(action) : undefined;
  const waitingPrompt = !allowed && !pending && !accepted && snapshot.viewer === 'storyteller' && !storyteller ? roleWaitingText(action, copyViewer, chooserName) : undefined;
  const grantedPlayerPrompt = snapshot.viewer === 'player' && abilityOwnership.usingAbilityRoleId && action.decision?.type === 'choosePlayer' && action.choiceOperation !== 'exchange'
    ? presentationForRole(abilityOwnership.usingAbilityRoleId)?.targetPrompt
    : undefined;
  const rawPromptText = frozenPrompt ?? waitingPrompt ?? description ?? grantedPlayerPrompt ?? roleActionPrompt(action, copyViewer, snapshot) ?? action.decision?.prompt ?? action.trigger ?? '';
  const promptText = stripRolePrefix(rawPromptText);
  const abilityLead = !eventTitle && abilityOwnership.usingAbilityRoleId
    ? <span className="action-shell__ability-lead">{snapshot.viewer === 'storyteller' ? `${actorName}正在使用` : '你正在使用'}<RoleName id={abilityOwnership.usingAbilityRoleId} />的能力，</span>
    : null;
  const reselect = snapshot.viewer === 'player' && action.decision?.reselect && !pending && !accepted;
  const prompt = <>{reselect && '请重新进行选择。'}{abilityLead}<GameText text={reselect ? promptText.replace(/^请重新进行选择。/, '') : promptText} seats={snapshot.seats} /></>;
  const choice = allowed || pending || accepted || allowHostInspect ? children : <div className="action-shell__waiting"><span className="action-shell__orb" aria-hidden="true"><Moon size={22} /></span><p role="status"><GameText text={waitingText ?? ''} seats={snapshot.seats} /></p></div>;
  const bottom = pending || accepted ? <p role="status" className={action.cardStage === 'completed' ? undefined : 'action-shell__status--muted'}>{submittedText}</p> : allowed || allowHostInspect ? footer ?? <span className="action-card__ownership">{ownership}</span> : <p role="status" className="action-shell__status--muted">{snapshot.viewer === 'storyteller' ? formatActionCopy('host.wait.submit') : formatActionCopy('player.idle')}</p>;
  const common = { header, prompt, choice, footer: bottom, contentMode: contentMode ?? presentationForRole(action.roleId)?.contentMode, className: `${delegated ? 'action-card--delegated ' : ''}${className}` };
  return snapshot.viewer === 'storyteller' ? <ActionCardShell {...common} viewer="storyteller" hasEffects={!!specialEffects || !!action.effects?.length} effects={<>{specialEffects}{action.effects?.length ? <ul className="action-shell__effect-list">{action.effects.map((effect, index) => <li key={index}><GameText text={effect} seats={snapshot.seats} /></li>)}</ul> : !specialEffects && <p>{formatActionCopy('host.no.effects')}</p>}</>} /> : <ActionCardShell {...common} viewer="player" />;
}
