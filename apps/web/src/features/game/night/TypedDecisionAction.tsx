import { useCopy, getCopy } from '../../../shared/i18n';
import { useLive } from '../../single-player/live-storytelling/context';
import type { RoomTime } from '../roomTime';
import { playerName } from '../text/playerName';
import type { BeginSelection } from '../selection/types';
import { useEffect, useState, type ReactNode } from 'react';
import { Check, Send } from 'lucide-react';
import type { DecisionDto } from '@ticktale/protocol';
import type { DecisionAnswer, RoomSnapshot } from '../model';
import { useActionSubmission } from './useActionDraft';
import type { SendCommand } from '../panels/types';
import { nightActionName } from './actionNames';
import type { NightAction } from '../model';
import { RoundOptions } from './RoundOptions';
import { ChoiceResultCard, ConfirmationChoice, InformationContent } from './NightInformation';
import { RoleSelection } from '../selection/SelectionChoices';
import { informationContent, journalRoleId, renderInformation } from '../journal/journalRendering';
import type { GameInformation } from '@ticktale/core';
import { ActionFrame, DeliveryLabel } from './ActionFrame';
import { notify } from '../../../shared/ui/useToast';
import { confirmationEffect } from '../actions/storytellerDetails';
import { informationOverrideNote } from '../actions/informationEffects';
import { confirmationPresentation } from '../actions/actionReferenceCopy';
import { resolveAbilityOwnership } from '../actions/abilityOwnership';
import { roomRoleById } from '../../../shared/roles/roomCatalog';

const teamNames: Record<string, string> = {townsfolk:'镇民',outsider:'外来者',minion:'爪牙',demon:'恶魔',traveler:'旅行者',fabled:'传奇'};
function roleName(snapshot: RoomSnapshot, id: string) { return snapshot.roles.find(role => role.id === id || role.icon === id)?.name ?? roomRoleById(journalRoleId(id))?.name ?? id; }
function seatName(snapshot: RoomSnapshot, seat: number) { return playerName(seat, snapshot.seats.find(player => player.number === seat)?.name); }

type InformationForm = Exclude<NonNullable<DecisionDto['information']>, { shape: 'choice' }>;
const booleanResultLabel = (_type: string, value: boolean) => value ? getCopy().t('是') : getCopy().t('否');

function informationValues(form: InformationForm): (number | boolean | string)[] {
  switch (form.shape) {
    case 'number':
      return form.editable ? Array.from({ length: form.max - form.min + 1 }, (_, index) => form.min + index)
        : typeof form.value.count === 'number' ? [form.value.count] : [];
    case 'boolean':
      return form.editable ? [true, false] : typeof form.value.yes === 'boolean' ? [form.value.yes] : [];
    case 'role':
      return form.editable ? form.roles : typeof form.value.role === 'string' ? [form.value.role] : [];
    case 'none':
      return [];
  }
}

/** Bounded, storyteller-only answers. Payload targets always come from the server. */
export function TypedDecisionAction({ action, snapshot, send, begin, now }: { action: NightAction; snapshot: RoomSnapshot; send: SendCommand; begin: BeginSelection; now?: RoomTime }) {
  const { t } = useCopy();
  const live = useLive();
  const [selection, setSelection] = useState<string | number | boolean>();
  const decision = action.decision!;
  const reference = decision.reference && typeof decision.reference === 'object' && !Array.isArray(decision.reference) ? decision.reference : {};
  const nomination = decision.type === 'confirmation' && reference.action === 'accept-nomination';
  const title = decision.type === 'confirmation' && reference.ability === 'slayer' ? '猎手' : nightActionName(action);
  const submission = useActionSubmission(action, snapshot);
  const blocked = submission.blocked;
  const submit = (answer: DecisionAnswer) => submission.submit(() => send({ type:'answer',actionId:action.id,answer }));
  const form = decision.information?.shape === 'choice' ? undefined : decision.information;
  const values = form ? informationValues(form) : [];
  const allowed = action.canAnswer !== false && decision.canAnswer !== false;
  const valid = allowed && selection !== undefined && values.includes(selection);
  const selected = form && !form.editable ? values[0] : valid ? selection : undefined;
  const resultPreview = form && ((form.shape === 'number' && form.value.type === 'evilNeighborCount') ||
    (form.shape === 'number' && form.value.type === 'wokeCount') || (form.shape === 'boolean' && form.value.type === 'demonAmongTwo'));
  const displayValues = resultPreview ? form.shape === 'number' ? [0, 1, 2] : [true, false] : values;
  useEffect(() => {
    if (selection !== undefined && !valid) {
      setSelection(current => current === selection ? undefined : current);
      notify('可选范围已更新，已清除失效的选择。', 'info');
    }
  }, [selection, valid]);
  const registration = decision.type === 'registerPlayer' ? decision.registration : undefined;
  if (registration && snapshot.viewer !== 'storyteller') return null;
  if (registration && allowed) return <RegistrationChoice registration={registration} snapshot={snapshot} begin={begin} decisionId={action.id} blocked={blocked} submit={submit}
    render={(choice, footer) => <ActionFrame action={action} snapshot={snapshot} now={now} title={title} submitted={submission.submitted} className="typed-decision-action" footer={footer}
      description={registration.abilityRole === 'sage' ? `这次向贤者提供信息时，要把${seatName(snapshot, registration.player)}视为恶魔吗？`
        : registration.allowed.every(option => option.alignment !== undefined)
          ? `${registration.abilityRole ? roleName(snapshot, registration.abilityRole) : ''}这次把${seatName(snapshot, registration.player)}视为什么阵营？`
          : `这次把${seatName(snapshot, registration.player)}视为什么身份？`}>
      {choice}
    </ActionFrame>} />;
  if (form?.shape === 'number' && form.value.type === 'jugglerCount' && reference.reason === 'inheritedJuggler') {
    if (snapshot.viewer !== 'storyteller') return null;
    return <ActionFrame action={action} snapshot={snapshot} now={now} submitted={submission.submitted}
      description={decision.prompt} footer={<button className="button button--primary" disabled={blocked || !valid}
        onClick={() => valid && typeof selected === 'number' && submit({ ...form.value, count: selected })}>{t('确认次数')}</button>}>
      <ul>{Array.isArray(reference.guesses) && reference.guesses.map((guess, index) =>
        guess && typeof guess === 'object' && !Array.isArray(guess) && typeof guess.target === 'number' && typeof guess.role === 'string'
          ? <li key={index}>{seatName(snapshot, guess.target)}{t('是')}{roleName(snapshot, guess.role)}</li> : null)}</ul>
      <RoundOptions label={t('猜对次数')} options={values.map(value => ({ id: String(value), label: String(value) }))}
        selected={valid ? String(selected) : undefined} disabled={blocked} onChange={id => setSelection(Number(id))} />
    </ActionFrame>;
  }
  const confirmation = decision.type === 'confirmation' ? confirmationPresentation(action, snapshot.seats.find(seat => seat.id === action.actorId)?.number) : undefined;
  const reviewOwner = reference.action === 'reviewChoice' ? roomRoleById(resolveAbilityOwnership(action, snapshot).headerRoleId)?.name ?? t('玩家') : undefined;
  const footer = decision.type === 'confirmation' ? <div className="action-shell__footer-actions">
    {reviewOwner && <button className="button button--secondary button--wide" disabled={blocked} onClick={() => submit({ confirmed: false })}>让{reviewOwner}{t('重新选择')}</button>}
    <button className="button button--primary button--wide" data-selection-submit disabled={blocked} onClick={() => submit({confirmed:true})}><Check size={16} aria-hidden="true" />{nomination ? t('确认提名') : reference.action === 'mayor-victory' ? '确认宣布胜利' : reference.ability === 'slayer' ? '确认射击' : confirmation?.buttonLabel ?? t('确认行动')}</button>
    </div>
    : form ? <button className="button button--primary button--wide" data-selection-submit disabled={blocked || (form.shape !== 'none' && selected === undefined)}
      onClick={() => submit(form.editable && form.shape !== 'none' && selected !== undefined ? { ...form.value, [form.field]: selected } : form.value)}><Send size={16} aria-hidden="true" /><DeliveryLabel /></button> : undefined;
  const [nominator, nominee] = confirmation?.targetSeats ?? [];
  const prompt = confirmation?.deathPreview && reference.state === 'needsRuling' && !reference.impaired
    ? t('请确认本次死亡目标。')
    : nomination && nominator
    ? `${seatName(snapshot, nominator)} 提名 ${reference.storyteller === true ? t('说书人') : nominee ? seatName(snapshot, nominee) : '自己'}` : confirmation?.prompt;
  const falseInformation = reference.reason === 'vortox' || reference.policy === 'false' || reference.truthPolicy === 'false';
  const malady = reference.reason === 'malady' || reference.drunk === true || reference.poisoned === true;
  const confirmationNote = decision.type === 'confirmation' ? confirmationEffect(reference, seat => seatName(snapshot, seat), id => roleName(snapshot, id)) : undefined;
  const truthValue = form?.shape === 'boolean' ? form.value.yes === true : form?.shape === 'role' ? String(form.value.role) : form?.shape === 'number' ? form.value.count : undefined;
  const restriction = form && informationOverrideNote(reference);
  const infoDeviation = restriction ?? (form?.editable && form.shape !== 'none'
    ? (falseInformation ? '涡流在场，本次必须告知错误信息'
      : malady ? '该玩家当前醉酒或中毒，可自由告知信息' : undefined) : undefined);
  const specialEffects = decision.type === 'confirmation'
    ? confirmationNote ? <ul className="action-shell__effect-list"><li>{confirmationNote}</li></ul> : undefined
    : infoDeviation ? <ul className="action-shell__effect-list"><li>{infoDeviation}</li></ul> : undefined;
  return <ActionFrame action={action} snapshot={snapshot} now={now} title={title} eventTitle={nomination ? t('确认提名') : undefined} description={prompt} submitted={submission.submitted} className="typed-decision-action" footer={footer} specialEffects={specialEffects}>
    {confirmation ? <ConfirmationChoice presentation={confirmation} seats={snapshot.seats} />
      : form ? <>
        {!resultPreview && form.targets.length > 0 && <ChoiceResultCard label={t('本次目标')} playerIds={form.targets.map(String)} roleIds={[]} seats={snapshot.seats} />}
        {form.shape === 'none' ? <InformationContent info={informationContent(form.value as GameInformation,{id:action.id,channel:'ability',messageType:form.value.type as GameInformation['type'],sourceRoleId:action.roleId,round:snapshot.round,playerIds:[],text:renderInformation(form.value as GameInformation,seat=>seatName(snapshot,seat))})} seats={snapshot.seats} />
          : form.shape === 'role' && form.editable ? <RoleSelection snapshot={snapshot} begin={begin} eligible={form.roles}
            truthfulId={values.length > 1 && (form.value.type === 'playerRole' || form.value.type === 'executedRole')
              && typeof truthValue === 'string' && values.includes(truthValue) ? truthValue : undefined}
            selected={typeof selected === 'string' ? [selected] : []} label={t('选择告知角色')} decisionId={action.id}
            disabled={blocked} onChange={([role]) => setSelection(role)} />
          : <RoundOptions label={t('告知结果')} compact={!!resultPreview} options={displayValues.map(value => ({
            id: String(value),
            label: typeof value === 'boolean' ? booleanResultLabel(form.value.type, value) : typeof value === 'string' ? roleName(snapshot, value) : String(value),
            roleId: typeof value === 'string' ? snapshot.roles.find(role => role.id === value || role.icon === value)?.icon ?? value : undefined,
            disabled: !values.includes(value),
            truthful: snapshot.viewer === 'storyteller' && form.editable && values.length > 1 && values.includes(value) && value === truthValue,
          }))} selected={selected === undefined ? undefined : String(selected)} disabled={blocked || (!resultPreview && !form.editable)}
            onChange={id => setSelection(values.find(value => String(value) === id))} />}
        {resultPreview && <><div className="action-shell__divider" /><ChoiceResultCard label={live ? '待告知的信息' : '待发送的信息'} seats={snapshot.seats} roleIds={[]} messageType={form.value.type as GameInformation['type']}
          playerIds={form.targets.map(number => snapshot.seats.find(seat => seat.number === number)?.id ?? String(number))}
          value={typeof selected === 'boolean' || typeof selected === 'number' ? selected : undefined} awaitingValue={selected === undefined} /></>}
      </> : <p role="status">{t('正在加载行动选项…')}</p>}
  </ActionFrame>;
}

function RegistrationChoice({ registration, snapshot, begin, decisionId, blocked, submit, render }: {
  registration: NonNullable<DecisionDto['registration']>; snapshot: RoomSnapshot; begin: BeginSelection;
  decisionId: string; blocked: boolean; submit: (answer: DecisionAnswer) => unknown;
  render(choice: ReactNode, footer: ReactNode): ReactNode;
}) {
  const { t } = useCopy();
  const [selectedRole, setSelectedRole] = useState<string>();
  const [selectedOption, setSelectedOption] = useState<typeof registration.allowed[number]>();
  const allowed = registration.allowed;
  const roles = [...new Set(allowed.flatMap(option => option.role ? [option.role] : []))];
  const label = (option: typeof allowed[number]) => [option.role && roleName(snapshot,option.role),option.team && teamNames[option.team],option.alignment && (option.alignment === 'good' ? t('善良') : t('邪恶'))].filter(Boolean).join(' · ');
  const alignmentOnly = allowed.length > 1 && allowed.every(option => option.role === allowed[0]?.role && option.team === allowed[0]?.team && option.alignment !== undefined);
  if (registration.abilityRole === 'sage' && allowed.some(option => option.team === 'demon') && allowed.some(option => option.team !== 'demon')) {
    const choices = [allowed.find(option => option.team !== 'demon')!, allowed.find(option => option.team === 'demon')!];
    return render(null, <div className="action-shell__footer-actions">{choices.map((option, index) =>
      <button key={index} className={`button button--${index ? 'primary' : 'secondary'} button--wide`} disabled={blocked}
        onClick={() => submit(option)}>{index ? '视为恶魔' : '不视为恶魔'}</button>)}</div>);
  }
  if (roles.length === 0 || alignmentOnly) {
    const selected = allowed.find(option => selectedOption && option.role === selectedOption.role && option.team === selectedOption.team && option.alignment === selectedOption.alignment);
    return render(<>
      {alignmentOnly && roles[0] && <ChoiceResultCard label={t('登记角色')} playerIds={[]} roleIds={[journalRoleId(roles[0])]} seats={snapshot.seats} />}
      {alignmentOnly ? <RoundOptions label={t('这次视为哪个阵营？')} disabled={blocked}
        options={allowed.map((option,index) => ({ id: String(index), alignment: option.alignment, label: option.alignment === 'good' ? t('善良') : t('邪恶') }))}
        selected={selected && String(allowed.indexOf(selected))} onChange={id => setSelectedOption(allowed[Number(id)]!)} />
        : <fieldset className="action-radio-list"><legend>{t('这次视为')}</legend>{allowed.map((option,index)=><label key={index}><input type="radio" name={`${decisionId}:registration`} checked={selected === option} disabled={blocked} onChange={() => setSelectedOption(option)} /><span>{label(option)}</span></label>)}</fieldset>}
    </>, <button className="button button--primary button--wide" data-selection-submit disabled={blocked || !selected} onClick={() => selected && submit(selected)}><Check size={16} aria-hidden="true" />{t('确认行动')}</button>);
  }
  const matches = allowed.filter(option => option.role === selectedRole);
  const selected = matches.length === 1 ? matches[0] : matches.find(option =>
    selectedOption && option.role === selectedOption.role && option.team === selectedOption.team && option.alignment === selectedOption.alignment);
  return render(<>
    <RoleSelection snapshot={snapshot} begin={begin} eligible={roles} selected={selectedRole && roles.includes(selectedRole) ? [selectedRole] : []} label={t('选择视作的角色')} decisionId={decisionId} disabled={blocked}
      onCancel={() => { setSelectedRole(selectedRole); setSelectedOption(selectedOption); }} onChange={ids => {
      const id = ids[0];
      setSelectedRole(id);
      setSelectedOption(undefined);
    }} />
    {matches.length>1 && <div className="button-row" role="group" aria-label={t('这次视为')}>{matches.map((option,index)=><button key={index} className="button button--secondary" disabled={blocked} aria-pressed={selected===option} onClick={()=>setSelectedOption(option)}>{label(option)}</button>)}</div>}
  </>, <button className="button button--primary button--wide" data-selection-submit disabled={blocked || !selected} onClick={()=>selected && submit(selected)}><Check size={16} aria-hidden="true" />{t('确认行动')}</button>);
}
