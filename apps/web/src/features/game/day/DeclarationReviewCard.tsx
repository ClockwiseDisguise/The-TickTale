import { useCopy, getCopy } from '../../../shared/i18n';
import type { RoomTime } from '../roomTime';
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
import { RoleName } from '../text/GameText';
import { CLAIM_META, declarationResultText, declarationRole, declaredFormula, type DeclarationClaim, type PublicClaimRoleId } from './declarations';
import { DeclarationContent } from './DeclarationContent';
import { declarationRulings, type Ruling } from './declarationRulings';

export function DeclarationReviewCard({ snapshot, review, processingAction, send, begin, now, liveDialog }: {
  snapshot: RoomSnapshot;
  review?: RoomSnapshot['pendingDeclarationReview'];
  processingAction?: NightAction;
  send: SendCommand;
  begin: BeginSelection;
  now: RoomTime;
  liveDialog?: { presentation?: RoomSnapshot['declarationPresentation']; onContinue(): void };
}) {
  const { t } = useCopy();
  const details = snapshot.declarationReviewDetails;
  const plan = details?.registrationPlan;
  const [submitted, setSubmitted] = useState(false);
  // The server removes the draft before requesting downstream identity rulings.
  const [approved, setApproved] = useState<{ review: NonNullable<typeof review>; journalSeq: number }>();
  useEffect(() => { setSubmitted(false); }, [plan?.id, plan?.revision, plan?.authorityRevision, review?.id, review?.actor]);
  useEffect(() => { if (snapshot.network.error || snapshot.network.commandFailure) setSubmitted(false); }, [snapshot.network.error, snapshot.network.commandFailure]);
  useEffect(() => { if (snapshot.network.connection === 'connected') setSubmitted(false); }, [snapshot.network.connection]);

  if (!isStoryteller(snapshot)) return null;
  const publication = liveDialog?.presentation;
  const settling = !publication && details?.stage === 'settling';
  const current = settling && approved && approved.review.id === details.id && approved.review.actor === details.actor
    && approved.review.day === details.day ? approved : undefined;
  const claim = publication?.claim ?? review?.claim ?? current?.review.claim;
  const actor = publication?.actor ?? review?.actor ?? details?.actor;
  const actorLabel = actor ? playerName(actor, snapshot.seats.find(seat => seat.number === actor)?.name) : t('玩家');
  const role = declarationRole(liveDialog ? claim : review?.claim, details?.ability);
  const meta = role && CLAIM_META[role];
  const subtitle = liveDialog && meta ? ('recordingTiming' in meta ? meta.recordingTiming : meta.timing)
    : `${actorLabel} · ${getCopy().phase(false, review?.day ?? details?.day ?? snapshot.round)}`;
  const header = <div className="action-shell__role">
    <ActionIcon roleId={role} size={56} />
    <div className="action-shell__identity">
      <h3>{liveDialog && role ? <RoleName id={role} /> : meta ? getCopy().label(meta.title) : t('白天行动')}</h3>
      <span className="action-shell__source">{subtitle}</span>
    </div>
  </div>;
  if (settling && processingAction) {
    const registration = processingAction.decision?.registration;
    const ruling = role && registration && registration.abilityRole === details.ability
      && registrationOptions(role, registration, claim, snapshot, current?.journalSeq);
    if (ruling && registration) return <DeclarationRegistrationCard key={processingAction.id} action={processingAction}
      header={header} role={role} registration={registration} ruling={ruling} snapshot={snapshot} send={send} />;
    // The first pending voter owns the answer, not the public declaration.
    const action = role && actor && processingAction.parallelChoiceId
      ? { ...processingAction, roleId: role, actorId: snapshot.seats.find(seat => seat.number === actor)?.id ?? processingAction.actorId }
      : processingAction;
    return <ActionCard key={processingAction.id} action={action} snapshot={snapshot} host send={send} begin={begin} now={now} />;
  }
  const prompt = claim ? (meta && getCopy().label(meta.review).replace('{role}', getCopy().label(declaredFormula(claim)?.name ?? '')).replace('{actor}', () => actorLabel)) ?? getCopy().label('这名玩家声明：') : null;
  const choice = claim && <DeclarationContent claim={claim} seats={snapshot.seats} />;
  if (publication && liveDialog) {
    return <ActionCardShell viewer="storyteller" className="declaration-review declaration-review--published"
      header={header} abilityRoleId={role} prompt={role === 'Geling' ? '歌伶邀请全场报名。' : prompt} choice={choice}
      effects={<p role="status">{declarationResultText(snapshot, publication) || '声明已公开'}</p>}
      footer={<button type="button" className="button button--primary" onClick={liveDialog.onContinue}>{t('继续')}</button>} />;
  }
  const { note, result, options } = declarationRulings(snapshot, role, settling ? undefined : review?.claim);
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
    else if (ruling) setApproved({ review, journalSeq: snapshot.journal.at(-1)?.seq ?? 0 });
  }

  return <ActionCardShell viewer="storyteller" className="declaration-review"
    header={header} abilityRoleId={role}
    prompt={result ?? prompt} choice={choice}
    hasEffects={!!note}
    effects={<p>{note ? getCopy().label(note) : formatActionCopy('host.no.effects')}</p>}
    footer={!settling && review ? <div className="action-shell__footer-actions">
      <button type="button" className="button button--secondary" disabled={blocked} onClick={() => answer()}>{t('驳回')}</button>
      {options.map(option => <button key={option.label} type="button" className="button button--primary"
        disabled={blocked || preparing} onClick={() => answer(option)}>{getCopy().label(option.label)}</button>)}
    </div> : <p role="status" className="action-shell__status--muted">{t('等待声明结果')}</p>} />;
}

type Registration = NonNullable<DecisionDto['registration']>;
type RegistrationButton = { label: string; answer: Registration['allowed'][number] };

function registrationOptions(role: PublicClaimRoleId, { allowed, comparedRole, player }: Registration,
  claim: DeclarationClaim | undefined, snapshot: RoomSnapshot, journalSeq?: number) {
  if (!allowed.length) return;
  const { english, seat, label } = getCopy();
  const person = seat(player);
  if (role === 'Juggler' && comparedRole) {
    const correct = allowed.find(identity => identity.role === comparedRole);
    const wrong = allowed.find(identity => identity.role && identity.role !== comparedRole);
    if (correct && wrong) return {
      prompt: english ? 'Was the Juggler’s guess for ' + person + ' correct?' : `杂耍艺人对 ${player} 号的猜测算正确吗？`,
      note: english ? 'Add one correct guess if ' + person + ' registers as the ' + label(journalRoleName(comparedRole)) + '.' : `${player} 号视为${journalRoleName(comparedRole)}时，猜对的次数加 1。`,
      options: [{ label: '猜测正确', answer: correct }, { label: '猜测错误', answer: wrong }],
    };
  }
  if (role === 'Alsaahir' && allowed.every(identity => identity.team)) {
    const teams = english ? { townsfolk: 'Townsfolk', outsider: 'Outsider', minion: 'Minion', demon: 'Demon', traveler: 'Traveller', fabled: 'Fabled' } : { townsfolk: '镇民', outsider: '外来者', minion: '爪牙', demon: '恶魔', traveler: '旅行者', fabled: '传奇' };
    let note: string | undefined;
    if (claim?.type === 'teamGuess') {
      const guess = claim.guesses.find(item => item.target === player)?.team;
      const matches = allowed.map(({ team }) => guess ? team === guess : team !== 'minion' && team !== 'demon');
      if (matches.includes(true) && matches.includes(false)) {
        const missing = allowed.filter(({ team }) => team === 'minion' || team === 'demon').map(({ team }) => teams[team!]);
        if (english) note = guess ? 'The Alsaahir named ' + person + ' as ' + teams[guess] + '. Count this guess only if the registration matches.'
          : 'The Alsaahir did not name ' + person + '. They missed a player if this player registers as ' + missing.join(' or ') + '.';
        else note = guess ? `戏法师指认 ${player} 号是${teams[guess]}。只有视为${teams[guess]}才算猜对这一位。`
          : `戏法师没有指认 ${player} 号。视为${missing.join('或')}时，就漏掉了这名玩家。`;
      }
    }
    return {
      prompt: english ? 'Which character type does ' + person + ' register as for this guess?' : `这次指认中，${player} 号视为哪类角色？`,
      note,
      options: allowed.map(answer => ({ label: english ? teams[answer.team!] : `视为${teams[answer.team!]}`, answer })),
    };
  }
  if (role === 'Cultleader' && allowed.every(identity => identity.alignment)) {
    const declined = journalSeq !== undefined && snapshot.journal.some(entry =>
      entry.seq > journalSeq && entry.day === snapshot.round && entry.event.type === 'group-choice.resolved'
      && entry.event.visibility === 'public' && entry.event.seat === player && entry.event.value === 'decline');
    const canDiffer = allowed.some(item => item.alignment === 'good') && allowed.some(item => item.alignment === 'evil');
    return {
      prompt: english ? 'Which alignment does ' + person + ' register as for this invitation?' : `这次邀请中，${player} 号视为哪个阵营？`,
      note: declined && canDiffer ? english ? person + ' declined. If they register as good, the Cult Leader’s team cannot win from this invitation.' : `${player} 号没有入教。视为善良时，这次邀请无法让异教领袖的阵营获胜。` : undefined,
      options: allowed.map(answer => ({ label: answer.alignment === 'good' ? '视为善良' : '视为邪恶', answer })),
    };
  }
}

function DeclarationRegistrationCard({ action, snapshot, send, header, role, registration, ruling }: {
  role: PublicClaimRoleId;
  action: NightAction; snapshot: RoomSnapshot; send: SendCommand; header: React.ReactNode; registration: Registration;
  ruling: { prompt: string; note?: string; options: RegistrationButton[] };
}) {
  const { t } = useCopy();
  const submission = useActionSubmission(action, snapshot);
  return <ActionCardShell viewer="storyteller" className="declaration-review" header={header} abilityRoleId={role} prompt={getCopy().label(ruling.prompt)}
    choice={<ChoiceResultCard label={t('判定目标')} playerIds={[String(registration.player)]} seats={snapshot.seats}
      roleIds={registration.comparedRole ? [journalRoleId(registration.comparedRole)] : []} />}
    hasEffects={!!ruling.note}
    effects={<p>{ruling.note ? getCopy().label(ruling.note) : formatActionCopy('host.no.effects')}</p>}
    footer={<div className="action-shell__footer-actions">{ruling.options.map(({ label, answer }) =>
      <button type="button" className="button button--primary" disabled={submission.blocked} key={label}
        onClick={() => submission.submit(() => send({ type: 'answer', actionId: action.id, answer }))}>{getCopy().label(label)}</button>)}</div>} />;
}
