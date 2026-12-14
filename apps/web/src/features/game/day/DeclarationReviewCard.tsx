import { useEffect, useState } from 'react';
import { ActionCardShell } from '../actions/ActionCardShell';
import { formatActionCopy } from '../actions/actionCopy';
import { ActionIcon } from '../night/ActionIcon';
import { ActionCard } from '../night/ActionCard';
import { ChoiceResultCard } from '../night/NightInformation';
import { useActionSubmission } from '../night/useActionDraft';
import { journalRoleId, journalRoleName } from '../journal/journalRendering';
import type { DecisionDto } from '@ticktale/protocol';
import { isStoryteller, remoteWriteBlocked, type NightAction, type RoomSnapshot } from '../model';
import type { SendCommand } from '../panels/types';
import type { BeginSelection } from '../selection/types';
import { playerName } from '../text/playerName';
import { CLAIM_META, declarationRole, type PublicClaimRoleId } from './declarations';
import { DeclarationContent } from './DeclarationContent';
import { declarationRulings, type Ruling } from './declarationRulings';

export function DeclarationReviewCard({ snapshot, review, processingAction, send, begin, now }: {
  snapshot: RoomSnapshot;
  review?: RoomSnapshot['pendingDeclarationReview'];
  processingAction?: NightAction;
  send: SendCommand;
  begin: BeginSelection;
  now: number;
}) {
  const details = snapshot.declarationReviewDetails;
  const plan = details?.registrationPlan;
  const [submitted, setSubmitted] = useState(false);
  useEffect(() => { setSubmitted(false); }, [plan?.id, plan?.revision, plan?.authorityRevision, review?.id, review?.actor]);
  useEffect(() => { if (snapshot.network.error || snapshot.network.commandFailure) setSubmitted(false); }, [snapshot.network.error, snapshot.network.commandFailure]);
  useEffect(() => { if (snapshot.network.connection === 'connected') setSubmitted(false); }, [snapshot.network.connection]);

  if (!isStoryteller(snapshot)) return null;
  const settling = details?.stage === 'settling';
  const actor = review?.actor ?? details?.actor;
  const actorLabel = actor ? playerName(actor, snapshot.seats.find(seat => seat.number === actor)?.name) : '玩家';
  const role = declarationRole(review?.claim, details?.ability);
  const meta = role && CLAIM_META[role];
  const header = <div className="action-shell__role">
    <ActionIcon roleId={role} size={56} />
    <div className="action-shell__identity">
      <h3>{meta?.title ?? '白天行动'}</h3>
      <span className="action-shell__source">{actorLabel} · 第 {review?.day ?? details?.day ?? snapshot.round} 天</span>
    </div>
  </div>;
  if (settling && processingAction) {
    const registration = processingAction.decision?.registration;
    const ruling = role && registration && registration.abilityRole === details.ability && registrationOptions(role, registration);
    if (ruling && registration) return <DeclarationRegistrationCard key={processingAction.id} action={processingAction}
      header={header} registration={registration} ruling={ruling} snapshot={snapshot} send={send} />;
    return <ActionCard key={processingAction.id} action={processingAction} snapshot={snapshot} host send={send} begin={begin} now={now} />;
  }
  const { note, options } = declarationRulings(snapshot, role, review?.claim);
  const blocked = submitted || remoteWriteBlocked(snapshot) || settling;
  const preparing = details?.stage === 'preparing';

  function answer(ruling?: Ruling) {
    if (!review || blocked || (ruling && preparing)) return;
    setSubmitted(true);
    if (!send({
      type: 'reviewDeclaration', id: review.id, actorId: String(review.actor), value: review.day, yes: !!ruling,
      ...(ruling?.registration ? { registration: ruling.registration } : {}),
      ...(ruling?.statementTruth !== undefined ? { statementTruth: ruling.statementTruth } : {}),
    })) setSubmitted(false);
  }

  return <ActionCardShell viewer="storyteller" className="declaration-review"
    header={header}
    prompt={settling ? '正在确认行动结果…' : meta?.review.replace('{actor}', () => actorLabel) ?? '这名玩家声明：'}
    choice={review && <DeclarationContent claim={review.claim} seats={snapshot.seats} />}
    hasEffects={!!note}
    effects={<p>{note ?? formatActionCopy('host.no.effects')}</p>}
    footer={!settling && review ? <div className="action-shell__footer-actions">
      <button type="button" className="button button--secondary" disabled={blocked} onClick={() => answer()}>驳回</button>
      {options.map(option => <button key={option.label} type="button" className="button button--primary"
        disabled={blocked || preparing} onClick={() => answer(option)}>{option.label}</button>)}
    </div> : <p role="status" className="action-shell__status--muted">正在结算本次声明。</p>} />;
}

type Registration = NonNullable<DecisionDto['registration']>;
type RegistrationButton = { label: string; answer: Registration['allowed'][number] };

function registrationOptions(role: PublicClaimRoleId, { allowed, comparedRole }: Registration) {
  if (role === 'Juggler' && comparedRole) {
    const correct = allowed.find(identity => identity.role === comparedRole);
    const wrong = allowed.find(identity => identity.role && identity.role !== comparedRole);
    if (correct && wrong) return {
      prompt: '杂耍艺人猜测这名玩家的角色是：',
      note: `这名玩家可以被视为${journalRoleName(comparedRole)}，请决定这次猜测是否正确。`,
      options: [{ label: '猜测正确', answer: correct }, { label: '猜测错误', answer: wrong }],
    };
  }
  if (role === 'Alsaahir' && allowed.every(identity => identity.team)) {
    const teams = { townsfolk: '镇民', outsider: '外来者', minion: '爪牙', demon: '恶魔', traveler: '旅行者', fabled: '传奇' };
    return {
      prompt: '请决定戏法师本次指认时，这名玩家被视为哪类角色：',
      note: '这名玩家的角色类型会影响戏法师的指认结果。',
      options: allowed.map(answer => ({ label: `视为${teams[answer.team!]}`, answer })),
    };
  }
  if (role === 'Cultleader' && allowed.every(identity => identity.alignment)) return {
    prompt: '请决定这名玩家在本次邀请中被视为哪个阵营：',
    note: '只有被视为善良的玩家都加入教派，异教领袖的阵营才能获胜。',
    options: allowed.map(answer => ({ label: answer.alignment === 'good' ? '视为善良' : '视为邪恶', answer })),
  };
}

function DeclarationRegistrationCard({ action, snapshot, send, header, registration, ruling }: {
  action: NightAction; snapshot: RoomSnapshot; send: SendCommand; header: React.ReactNode; registration: Registration;
  ruling: { prompt: string; note: string; options: RegistrationButton[] };
}) {
  const submission = useActionSubmission(action, snapshot);
  return <ActionCardShell viewer="storyteller" className="declaration-review" header={header} prompt={ruling.prompt}
    choice={<ChoiceResultCard label="判定目标" playerIds={[String(registration.player)]} seats={snapshot.seats}
      roleIds={registration.comparedRole ? [journalRoleId(registration.comparedRole)] : []} />}
    effects={<p>{ruling.note}</p>}
    footer={<div className="action-shell__footer-actions">{ruling.options.map(({ label, answer }) =>
      <button type="button" className="button button--primary" disabled={submission.blocked} key={label}
        onClick={() => submission.submit(() => send({ type: 'answer', actionId: action.id, answer }))}>{label}</button>)}</div>} />;
}
