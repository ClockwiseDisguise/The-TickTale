import { actionText } from '../actions/actionText';
import { useCopy, getCopy } from '../../../shared/i18n';
import { OutsiderRoleAction, OutsiderRows } from './OutsiderChanges';
import { GuessResult, isGuessFeedback } from '../amnesiac/Feedback';
import { ShowInformation } from '../../single-player/live-storytelling/ShowInformation';
import { messageKey } from '../actions/storytellerTimeline';
import { useLive } from '../../single-player/live-storytelling/context';
import { useLiveDeliveryShown } from '../../single-player/live-storytelling/LiveActionDeck';
import { GroupRecording } from '../../single-player/live-storytelling/GroupRecording';
import { PresentationButton } from '../../single-player/live-storytelling/PresentationButton';
import { useDeadlinePassed, type RoomTime } from '../roomTime';
import { useActionSubmission } from './useActionDraft';
import { TypedDecisionAction } from './TypedDecisionAction';
import { TextInputAction } from './TextInputAction';
import { RoundOptions } from './RoundOptions';
import { useState, type ReactNode } from 'react';
import { BookOpen, Moon } from 'lucide-react';
import { PairInformationAction } from './PairInformationAction';
import { DirectTargetAction } from './DirectTargetAction';
import { FortuneTellerAction } from './FortuneTellerAction';
import { nightActionName } from './actionNames';
import { ChoiceResultCard, ConfirmationChoice, DemonBluffsCard, EmptySelectionResult, InformationCard, InformationContent, OptionResult } from './NightInformation';
import type { DecisionAnswer, NightAction, RoomSnapshot } from '../model';
import { isStoryteller, remoteWriteBlocked } from '../model';
import type { BeginSelection } from '../selection/types';
import { ActionFrame, DeliveryLabel } from './ActionFrame';
import { BluffBatchAction, RoleSetAction, RoleAssignmentAction, SelectionAction } from './SelectionAction';
import type { SendCommand } from '../panels/types';
import { ActionCardShell } from '../actions/ActionCardShell';
import { formatActionCopy } from '../actions/actionCopy';
import { roomRoleById } from '../../../shared/roles/roomCatalog';
import { RoleIcon } from '../../../shared/roles/RoleIcon';
import { playerName } from '../text/playerName';
import { SubjectiveInformationAction } from '../actions/SubjectiveInformationAction';
import { InformationPlanAction } from '../actions/InformationPlanAction';
import { Avatar } from '../../../shared/ui/Avatar';
import { RoleListInformationAction } from '../actions/RoleListInformationAction';
import { AbilitySetAction } from '../atheist/AbilitySetAction';
import { hasEmptySubmission, isPendingSlot, playerSelectionCopy, roleEmptyChoiceText, roleReadOnlyPrompt, roleUsesContentReceipt } from '../actions/rolePresentation';
import { resolveAbilityOwnership } from '../actions/abilityOwnership';
import { confirmationPresentation, storytellerInformationState } from '../actions/actionReferenceCopy';
import { ActionIcon } from './ActionIcon';
import { GameText, RoleName } from '../text/GameText';

type Props = { action: NightAction; snapshot: RoomSnapshot; begin: BeginSelection; send: SendCommand; host: boolean; now: RoomTime; stepControls?: ReactNode };
function ChoiceCard({ action, snapshot, send, now }: Props) {
  const { t } = useCopy();
  const decision = action.decision;
  const submission = useActionSubmission(action, snapshot);
  const [alignment, setAlignment] = useState('');
  const reference = decision?.reference && typeof decision.reference === 'object' && !Array.isArray(decision.reference) ? decision.reference : {};
  const blocked = submission.blocked;
  const submit = (answer: DecisionAnswer) => submission.submit(() => send({ type: 'answer', actionId: action.id, answer }));
  let choice: ReactNode;
  let footer: ReactNode;
  if (decision?.type === 'recognition') {
    choice = reference.groupRole === 'legion' && Array.isArray(reference.demons)
      ? <ChoiceResultCard seats={snapshot.seats} roleIds={[]} playerIds={reference.demons.map(p => String((p as {seat: number}).seat))} label={t('同组军团')} />
      : <InformationContent info={{ id: action.id, channel: 'setup', messageType: 'evilRecognition', sourceRoleId: action.roleId, round: snapshot.round, playerIds: [], text: '', recognition: { demonId: String((reference.demon as { seat?: number })?.seat ?? ''), ...(Array.isArray(reference.demons) ? { demonIds: reference.demons.map(player => String((player as { seat: number }).seat)) } : {}), ...(reference.audience === 'demon' || reference.audience === 'minions' ? { audience: reference.audience } : {}), ...(reference.audience === 'demon' && Array.isArray(reference.marionetteSeats) ? { marionetteIds: reference.marionetteSeats.map(String) } : {}), minionIds: Array.isArray(reference.minions) ? reference.minions.map(player => String((player as { seat: number }).seat)) : [] } }} seats={snapshot.seats} />;
    footer = <button className="button button--primary" disabled={blocked} onClick={() => submit(true)}><DeliveryLabel /></button>;
  } else if (decision?.type === 'chooseAlignment') {
    choice = <RoundOptions label={t('选择阵营')} options={[{ id: 'good', label: t('善良'), alignment: 'good' }, { id: 'evil', label: t('邪恶'), alignment: 'evil' }]} selected={alignment} disabled={blocked} onChange={setAlignment} />;
    footer = <button className="button button--primary" disabled={blocked || !alignment} onClick={() => submit(alignment)}>{t('确认行动')}</button>;
  } else choice = <p role="status">{t('此行动暂不支持当前界面，请刷新到最新版本。')}</p>;
  return <ActionFrame action={action} snapshot={snapshot} now={now} submitted={submission.submitted} footer={footer}
    className={decision?.type === 'recognition' ? 'action-shell--recognition' : undefined}>{choice}</ActionFrame>;
}
export function ActionCard(props: Props) {
  const live = useLive();
  if (props.action.stage === 'complete') return <ReadOnlyAction {...props} />;
  const decision = props.action.decision;
  if (props.host && props.action.outsiderChanges && decision?.type === 'chooseRole')
    return <OutsiderRoleAction key={decision.id} {...props} />;
  if (live && decision?.group?.mode === 'parallel') return <GroupRecording key={decision.group.id} {...props} />;
  if (decision && (decision.type === 'chooseOption' || decision.group)) return <GroupChoiceAction key={decision.id} {...props} />;
  if (decision?.type === 'textInput') return <TextInputAction key={decision.id} {...props} />;
  if (props.host && props.snapshot.viewer === 'storyteller' && decision?.kind === 'storyteller' && decision.type === 'abilitySet' && decision.abilitySet)
    return <AbilitySetAction key={decision.id} {...props} />;
  if (decision?.type === 'roleListInformation' && decision.roleListInformation) return <RoleListInformationAction key={decision.id} {...props} />;
  if (decision?.type === 'subjectiveInformation' || decision?.type === 'fishermanAdvice') return <SubjectiveInformationAction key={decision.id} {...props} />;
  if (decision?.type === 'informationPlan' || decision?.type === 'informationPlanFilter') return <InformationPlanAction key={`${decision.id}:${decision.informationPlan?.plan.revision ?? decision.informationPlanFilter?.revision}`} {...props} />;
  if (decision && (['dreamerInformation', 'savantInformation', 'artistInformation', 'madness', 'booleanRuling'].includes(decision.type) || decision.information?.shape === 'choice')) return <SectsDecisionAction key={decision.id} {...props} />;
  if (decision?.roleSets) return <RoleSetAction key={decision.id} {...props} decision={decision} />;
  if (decision?.bluffRecipients) return <BluffBatchAction key={decision.id} {...props} decision={decision} />;
  if (decision?.type === 'bluffs' && decision.canAnswer && props.action.canAnswer === false && props.action.roleTargets.length === decision.max) return <ActionFrame action={props.action} snapshot={props.snapshot} now={props.now} submitted><DemonBluffsCard roleIds={props.action.roleTargets} /></ActionFrame>;
  if (decision?.type === 'grimoire' && decision.grimoire) return <GrimoirePreparation key={decision.id} decision={decision} snapshot={props.snapshot} send={props.send} begin={props.begin} action={props.action} now={props.now} />;
  if (decision && ['information', 'confirmation', 'registerPlayer'].includes(decision.type)) return <TypedDecisionAction key={decision.id} {...props} />;
  if (decision?.type === 'pairInformation' || props.action.informationChoice) return <PairInformationAction key={props.action.id} {...props} />;
  if (decision?.roleAssignments || decision?.fixedRoles) return <RoleAssignmentAction key={decision.id} {...props} decision={decision} />;
  if (decision?.type === 'choosePlayer' && decision.min === decision.max && decision.max === 1 && decision.kind !== 'storyteller') return <DirectTargetAction key={props.action.id} {...props} />;
  if (decision?.type === 'choosePlayer' && decision.min === 2 && decision.max === 2 && props.action.roleId === 'Fortuneteller') return <FortuneTellerAction key={props.action.id} {...props} />;
  if (decision && ['choosePlayer', 'chooseRole', 'bluffs'].includes(decision.type)) return <SelectionAction key={props.action.id} {...props} />;
  return <ChoiceCard key={`${props.action.id}:${props.action.stage}`} {...props} />;
}
import { GrimoirePreparation } from '../panels/GrimoirePanel';
import { SectsDecisionAction } from './SectsDecisionAction';
import { historicalCardSnapshot } from '../table-extras/history';
import { GroupChoiceAction } from './GroupChoiceAction';
function ReadOnlyAction({ action, snapshot: current, send, now, stepControls }: Props) {
  const { t } = useCopy();
  const snapshot = historicalCardSnapshot(current, action.eventId ?? action.information?.eventId);
  const live = useLive();
  const shownDelivery = useLiveDeliveryShown(action);
  const info = action.information;
  const parallelChoices = snapshot.viewer === 'storyteller' ? action.parallelChoices : undefined;
  const source = parallelChoices ? undefined : snapshot.seats.find(seat => seat.id === action.actorId);
  const storytellerActor = action.actorId === '0';
  const content = action.content;
  const specialAction = action.roleId.startsWith('__');
  const copyViewer = snapshot.viewer === 'storyteller' ? 'storyteller' : 'player';
  const noticeLabel = info?.recognition?.demonOnly ? info.sourceLabel : info && (['evilRecognition', 'teamRecognition'].includes(info.messageType) ? t('邪恶互认') : info.messageType === 'demonBluffs' ? '伪装角色' : info.messageType === 'alignment' && action.decisionType !== 'chooseAlignment' ? '阵营变更' : ['lunaticChoice', 'madness', 'kingKnown', 'nightwatchmanKnown'].includes(info.messageType) ? t('收到的信息') : undefined);
  const hiddenSource = snapshot.viewer !== 'storyteller' && (!!noticeLabel || info && ['drunk', 'lunatic', 'marionette', 'wudaozhe'].includes(info.sourceRoleId.toLowerCase()));
  const displayInformation = info && hiddenSource ? { ...info, sourceRoleId: '', sourceLabel: noticeLabel ?? t('收到的信息') } : info;
  const abilityOwnership = resolveAbilityOwnership(action, snapshot);
  const displayRole = hiddenSource || info?.sourceLabel ? undefined : roomRoleById(abilityOwnership.usingAbilityRoleId || abilityOwnership.perceivedRoleId ? abilityOwnership.headerRoleId : (info ? info.sourceRoleId : action.roleId));
  const abilityRoleId = specialAction || noticeLabel || !displayRole ? undefined
    : abilityOwnership.usingAbilityRoleId ?? abilityOwnership.perceivedRoleId ?? displayRole.id;
  const informationRoleId = info && ['evilRecognition', 'teamRecognition'].includes(info.messageType) ? '__recognition'
    : info?.messageType === 'demonBluffs' ? '__bluffs'
    : info?.messageType === 'alignment' && action.decisionType !== 'chooseAlignment' && info.alignment ? `__alignment_${info.alignment}`
    : undefined;
  const headerRoleId = informationRoleId ?? (action.roleId === '__bluffs' ? action.queueRoleId ?? action.roleId : abilityOwnership.headerRoleId);
  const headerTone = ['__recognition', '__minions', '__demon', '__bluffs'].includes(action.roleId) || noticeLabel === '邪恶互认' || noticeLabel === '伪装角色'
    ? 'evil'
    : info?.messageType === 'alignment' ? info.alignment : undefined;
  const wrapTone = (text: string) => headerTone ? <span className={`game-text game-text--${headerTone}`}>{text}</span> : text;
  const headerTitle = specialAction ? wrapTone(nightActionName(action))
    : displayInformation?.sourceLabel ? wrapTone(displayInformation.sourceLabel)
    : noticeLabel ? wrapTone(noticeLabel)
    : displayRole ? <RoleName id={displayRole.id} /> : (info ? t('收到的信息') : action.choiceContext ?? t('行动记录'));
  const headerSourceLabel = storytellerActor ? t('说书人') : source ? playerName(source.number, source.name) : undefined;
  const header = <div className="action-shell__role">{snapshot.viewer === 'storyteller' && source && <Avatar profile={{ displayName: source.name ?? playerName(source.number), avatar: source.avatar }} size={56} />}{specialAction || informationRoleId ? <ActionIcon roleId={headerRoleId} size={56} /> : displayRole && <RoleIcon role={displayRole} size={56} />}<div className="action-shell__identity"><h3>{headerTitle}</h3>{snapshot.viewer === 'storyteller' && headerSourceLabel && <span className="action-shell__source" title={headerSourceLabel}>{headerSourceLabel}</span>}</div></div>;
  const liveGrimoire = content?.type === 'grimoireReceipt' && !content.completed && snapshot.grimoire?.id
    && (snapshot.viewer !== 'storyteller' || String(snapshot.grimoire.actorSeat) === action.actorId) ? snapshot.grimoire : undefined;
  const grimoireBlocked = remoteWriteBlocked(snapshot);
  const timedOut = useDeadlinePassed(now, liveGrimoire?.deadline);
  if (liveGrimoire) {
    const actorLabel = source ? playerName(source.number, source.name) : `${liveGrimoire.actorSeat}号`;
    const isHost = snapshot.viewer === 'storyteller';
    const grimoirePrompt = live ? '请向玩家展示魔典。' : isHost ? '等待玩家查看魔典完毕：' : '说书人已向你展示今晚的魔典：';
    const grimoireBody = isHost
      ? live ? actorLabel : (liveGrimoire.state === 'viewing' ? `${actorLabel} 正在查看魔典` : `等待 ${actorLabel} 打开魔典`)
      : (liveGrimoire.state === 'viewing' ? '正在查看魔典' : '请确认只有你能看到屏幕');
    const grimoireFooter = isHost
      ? <div className="action-shell__footer-actions">{live && <PresentationButton snapshot={snapshot} />}{!live && timedOut && <button type="button" className="button button--secondary" disabled={grimoireBlocked} onClick={() => send({ type: 'grimoireWait', id: liveGrimoire.id! })}>{t('继续等待')}</button>}<button type="button" className="button button--primary" disabled={grimoireBlocked} onClick={() => send({ type: 'grimoireFinish', id: liveGrimoire.id! })}>{t('结束展示')}</button></div>
      : <button type="button" className="button button--primary" disabled={grimoireBlocked || liveGrimoire.state !== 'ready'}
          onClick={() => send({ type: 'grimoireOpen', id: liveGrimoire.id! })}>{t('查看魔典')}</button>;
    const common = {
      header,
      abilityRoleId,
      prompt: <GameText text={grimoirePrompt} seats={snapshot.seats} />,
      choice: <div className="action-shell__waiting"><span className="action-shell__orb" aria-hidden="true"><BookOpen size={22} /></span><p><GameText text={grimoireBody} seats={snapshot.seats} /></p></div>,
      footer: grimoireFooter,
    };
    return isHost
      ? <ActionCardShell {...common} viewer="storyteller" hasEffects={!!action.effects?.length} effects={action.effects?.length ? <ul className="action-shell__effect-list">{action.effects.map((effect, index) => <li key={index}><GameText text={actionText(effect, snapshot.seats)} seats={snapshot.seats} /></li>)}</ul> : null} />
      : <ActionCardShell {...common} viewer="player" />;
  }
  if (content?.type === 'grimoireReceipt') {
    const isHost = snapshot.viewer === 'storyteller';
    const status = content.completed
      ? content.opened === false ? '未查看，展示已结束' : isHost ? '玩家已查看' : '已查看'
      : isHost ? (live ? '待向玩家展示魔典' : '等待玩家查看') : '等待展示';
    const receipt = { header, abilityRoleId, prompt: null, footer: null,
      choice: <div className="action-shell__waiting">
        <span className="action-shell__orb" aria-hidden="true"><BookOpen size={22} /></span>
        <p role="status">{status}</p>
      </div> };
    return isHost
      ? <ActionCardShell {...receipt} viewer="storyteller" hasEffects={!!action.effects?.length}
          effects={action.effects?.length ? <ul className="action-shell__effect-list">{action.effects.map(effect =>
            <li key={effect}><GameText text={actionText(effect, snapshot.seats)} seats={snapshot.seats} /></li>)}</ul> : null} />
      : <ActionCardShell {...receipt} viewer="player" />;
  }
  const contentReceipt = roleUsesContentReceipt(action);
  const delivery = snapshot.viewer === 'storyteller' ? storytellerInformationState(action, !!live) : undefined;
  const hasOwnChoice = content?.type === 'selection' || content?.type === 'statement' || action.targets.length > 0 || action.roleTargets.length > 0;
  if (copyViewer === 'player' && !info && !hasOwnChoice) {
    return <ActionCardShell viewer="player" header={header} abilityRoleId={abilityRoleId} prompt={null}
      choice={<div className="action-shell__waiting"><p role="status">{roleEmptyChoiceText(action, 'player', !!live)}</p></div>} footer={null} />;
  }
  const nightCompleted = action.phaseKey?.startsWith('N') && (action.cardStage === 'completed' || snapshot.phaseCompletions?.some(completion => completion.phaseKey === action.phaseKey));
  const playerFooter = info ? formatActionCopy('player.information.delivered', {}, !!live)
    : formatActionCopy(nightCompleted ? 'player.night.complete' : contentReceipt ? 'player.content.accepted' : 'player.accepted', {}, !!live);
  const footer = snapshot.viewer === 'player' ? playerFooter
    : delivery?.footer ?? action.result ?? formatActionCopy(action.cardStage === 'delivered' ? 'history.sent' : action.cardStage === 'skipped' ? 'history.skipped' : action.cardStage === 'failed' ? 'history.failed' : action.cardStage === 'waitingPlayer' ? 'host.wait.submit' : 'history.settled', {}, !!live);
  const message = content?.type === 'information' ? content.message : undefined;
  const self = snapshot.seats.find(seat => seat.id === snapshot.selfSeatId);
  const ownDemonRecognition = copyViewer === 'player' && info?.recognition && (info.recognition.audience === 'demon' || info.recognition.audience === undefined && [snapshot.selfSeatId, self && String(self.number)].includes(info.recognition.demonId));
  const detailedText = info?.messageType === 'savantStatements';
  const promptCoversReceipt = info && ['abilityGrant', 'roleInPlay', 'abilityChoice', 'alignmentPlayers', 'abilityState', 'preacherChosen', 'permanentCaretaker', 'kingKnown', 'nightwatchmanKnown'].includes(info.messageType);
  const manualReview = action.cardReference && typeof action.cardReference === 'object' && 'manualConfirmation' in action.cardReference
    && action.cardReference.manualConfirmation === true;
  const confirmation = copyViewer === 'storyteller' && (action.decisionType === 'confirmation' || action.decisionType === 'madness' || manualReview) && action.cardReference
    ? confirmationPresentation(action, source?.number) : undefined;
  const waiting = copyViewer === 'storyteller' && (action.status === 'waiting' || action.cardStage === 'waitingPlayer' || isPendingSlot(action));
  const deliveries = copyViewer === 'storyteller' ? action.parallelDeliveries : undefined;
  // 同批互认也可能展示不同名单。只有正文和展示名单都相同时才共用一份说明。
  const sharedRecognition = info?.recognition && info.text && deliveries?.every(({ information }) =>
    information.text === info.text && messageKey(information.recognition) === messageKey(info.recognition));
  const seatFor = (id: string) => snapshot.seats.find(seat => seat.id === id || String(seat.number) === id);
  const rows = deliveries?.map(({ recipientId, information }) => {
    const { english, label } = getCopy();
    const seat = snapshot.seats.find(seat => seat.id === information.playerIds[0] || String(seat.number) === information.playerIds[0]);
    const character = roomRoleById(information.roleId)?.name;
    const text = english && information.messageType === 'playerRole' && seat && character
      ? playerName(seat.number, seat.name) + ' is the ' + label(character) + '.' : information.text;
    return { recipientId, text, roleId: information.roleId, targets: undefined };
  })
    ?? parallelChoices?.map(({ actorId, text, targets }) => ({ recipientId: actorId, roleId: undefined, text, targets }));
  const submittedEmpty = copyViewer === 'player' && hasEmptySubmission(action);
  const emptyCopy = submittedEmpty ? playerSelectionCopy(action, snapshot, !!live) : undefined;
  const showDelivery = (id?: string) => {
    if (!live || !id || !isStoryteller(snapshot) || action.cardStage !== 'delivered') return null;
    const recipient = seatFor(id);
    const receipt = deliveries ? snapshot.queue.find(item => item.information?.id === deliveries.find(row => row.recipientId === id)?.information.id) : action;
    if (!recipient || receipt?.cardRecipientId !== id || receipt.content?.type !== 'information') return null;
    return <ShowInformation seat={recipient.number} phaseKey={receipt.phaseKey} messageKey={messageKey(receipt.content.message)}
      stepControls={deliveries ? undefined : stepControls} />;
  };
  const changes = copyViewer === 'storyteller' && action.outsiderChanges;
  const details = rows && <ul className="action-deliveries" aria-label={deliveries ? (live ? t('告知明细') : t('送达明细')) : t('选择明细')}>
    {rows.map(({ recipientId, text, roleId, targets }) => {
      const recipient = seatFor(recipientId);
      const role = roleId && roomRoleById(roleId);
      return <li key={recipientId}>
        <span className="action-deliveries__recipient">
          {recipient && <Avatar profile={{ displayName: recipient.name ?? playerName(recipient.number), avatar: recipient.avatar }} size={36} />}
          <strong>{recipient ? playerName(recipient.number, recipient.name) : recipientId}</strong>
        </span>
        <span className="action-deliveries__message">
          {role && <RoleIcon role={role} size={40} />}
          {parallelChoices && text && text !== '未作答' ? <OptionResult text={text} />
            : targets?.length ? <ChoiceResultCard playerIds={targets} roleIds={[]} seats={snapshot.seats} />
            : <span><GameText text={text ?? ''} seats={snapshot.seats} /></span>}
        </span>
        {deliveries && showDelivery(recipientId)}
      </li>;
    })}
  </ul>;
  const choice = changes ? <OutsiderRows action={action} snapshot={snapshot} /> : details ? <>
    {sharedRecognition && <p className="action-recognition-summary"><GameText text={info.text} seats={snapshot.seats} /></p>}
    {details}
  </> : ownDemonRecognition && !info!.recognition!.minionIds.length ? <p>{t('没有爪牙')}</p>
    : message?.type === 'savantStatements' ? <ol className="action-statement-list">{message.statements.map((statement, index) => <li key={index}><p>{statement}</p></li>)}</ol>
    : ownDemonRecognition ? <InformationContent info={{ ...displayInformation!, recognition: { ...info!.recognition!, demonId: '', demonIds: [] } }} seats={snapshot.seats} showDescription={false} />
    : message?.type === 'artistAnswer' && message.answer === 'unknown' ? <InformationCard label={t('已选答案')}><OptionResult text={t('我不知道')} /></InformationCard>
    : isGuessFeedback(message) ? <GuessResult message={message} />
    : displayInformation ? <InformationContent info={displayInformation} seats={snapshot.seats} showDescription={!!detailedText || (!promptCoversReceipt && !info!.empty && !info!.recognition && !info!.playerIds.length && !info!.roleIds?.length && !info!.roleId && !info!.alignment && info!.value === undefined)} />
    : content?.type === 'statement' ? <InformationCard label={t('已选答案')}><OptionResult text={content.text} /></InformationCard>
    : confirmation && (confirmation.targetSeats.length || confirmation.roleIds.length || confirmation.emptyChoiceText)
      ? <ConfirmationChoice presentation={confirmation} seats={snapshot.seats} />
    : emptyCopy ? <EmptySelectionResult text={emptyCopy.emptyChoiceText ?? roleEmptyChoiceText(action, copyViewer, !!live)} optionLabel={emptyCopy.emptyOptionLabel} />
    : action.assignmentRoles ? <ChoiceResultCard playerIds={action.targets} playerLabels={action.assignmentRoles.map(id => roomRoleById(id)?.name ?? id)} roleIds={[]} seats={snapshot.seats} />
    : action.targets.length || action.roleTargets.length ? <ChoiceResultCard playerIds={action.targets} roleIds={action.roleTargets} seats={snapshot.seats} />
    : <div className="action-shell__waiting"><span className="action-shell__orb" aria-hidden="true"><Moon size={22} /></span><p role={waiting ? 'status' : undefined}><GameText text={actionText(waiting ? roleReadOnlyPrompt(action, copyViewer, snapshot, !!live) : roleEmptyChoiceText(action, copyViewer, !!live), snapshot.seats)} seats={snapshot.seats} /></p></div>;
  const pendingReceipt = snapshot.viewer === 'player' && !info && action.cardStage !== 'completed' && !snapshot.phaseCompletions?.some(completion=>completion.phaseKey===action.phaseKey) || action.cardStage === 'waitingPlayer';
  const actorLabel = storytellerActor ? t('说书人') : source ? playerName(source.number, source.name) : '该玩家';
  const abilityLead = abilityOwnership.perceivedRoleId
    ? <span className="action-shell__ability-lead">{source ? `${source.number}号玩家` : '该玩家'}以为自己是<RoleName id={abilityOwnership.perceivedRoleId} />。</span>
    : !hiddenSource && !specialAction && !informationRoleId && abilityOwnership.usingAbilityRoleId
    ? <span className="action-shell__ability-lead">{snapshot.viewer === 'storyteller' ? `${actorLabel}正在使用` : '你正在使用'}<RoleName id={abilityOwnership.usingAbilityRoleId} />的能力，</span>
    : null;
  const prompt = actionText(roleReadOnlyPrompt(action, copyViewer, snapshot, !!live, shownDelivery), snapshot.seats);
  const promptNode = <>{abilityLead}<GameText text={prompt} seats={snapshot.seats} /></>;
  const choiceIsPrompt = confirmation?.emptyChoiceText && confirmation.emptyChoiceText === confirmation.historyPrompt;
  const noContent = !changes && !submittedEmpty && !rows && (!info || info.messageType === 'abilityState')
    && !waiting && !action.decision && !action.targets.length && !action.roleTargets.length
    && !confirmation?.targetSeats.length && !confirmation?.roleIds.length && !confirmation?.emptyChoiceText
    && content?.type !== 'statement';
  const outcomes = copyViewer === 'storyteller' ? action.outcomes : undefined;
  const deliveryPrompt = live && !shownDelivery ? t('请分别告知以下玩家') : t('已分别告知以下玩家');
  const common = { header, abilityRoleId, className: informationRoleId === '__recognition' ? 'action-shell--recognition' : undefined,
    prompt: changes ? (changes.length ? '男爵 · 换角结果' : null) : deliveries ? deliveryPrompt : parallelChoices ? (headerTitle === action.choiceContext ? null : action.choiceContext ?? '玩家选择') : waiting || choiceIsPrompt || noContent || (emptyCopy && !emptyCopy.emptyOptionLabel) ? null : promptNode, choice: noContent ? <div className="action-shell__waiting"><p>{promptNode}</p></div> : choice,
    footer: waiting ? null : (deliveries ? stepControls : showDelivery(action.cardRecipientId)) || <p role="status" className={pendingReceipt ? 'action-shell__status--muted' : undefined}>
      {parallelChoices ? t('已结算') : outcomes?.length ? <span className="action-shell__outcomes">{getCopy().label(footer)} · {outcomes.join('，')}</span> : getCopy().label(footer)}
    </p> };
  return snapshot.viewer === 'storyteller' ? <ActionCardShell {...common} viewer="storyteller" hasEffects={!!action.effects?.length} effects={action.effects?.length ? <ul className="action-shell__effect-list">{action.effects.map((effect, index) => <li key={index}><GameText text={actionText(effect, snapshot.seats)} seats={snapshot.seats} /></li>)}</ul> : null} /> : <ActionCardShell {...common} viewer="player" />;
}
