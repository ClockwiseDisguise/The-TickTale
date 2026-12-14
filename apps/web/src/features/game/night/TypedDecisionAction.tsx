import { playerName } from '../text/playerName';
import type { BeginSelection } from '../selection/types';
import { useEffect, useState, type ReactNode } from 'react';
import { Check, Send } from 'lucide-react';
import type { DecisionDto } from '@ticktale/protocol';
import type { Command, RoomSnapshot } from '../model';
import { useActionSubmission } from './useActionDraft';
import type { SendCommand } from '../panels/types';
import { nightActionName } from './actionNames';
import type { NightAction } from '../model';
import { RoundOptions } from './RoundOptions';
import { ChoiceResultCard, InformationContent } from './NightInformation';
import { RoleSelection } from '../selection/SelectionChoices';
import { informationContent, journalRoleId, renderInformation } from '../journal/journalRendering';
import type { GameInformation } from '@ticktale/core';
import { ActionFrame } from './ActionFrame';
import { notify } from '../../../shared/ui/useToast';
import { confirmationPresentation } from '../actions/actionReferenceCopy';
import { resolveAbilityOwnership } from '../actions/abilityOwnership';
import { roleById } from '../../../shared/roles/catalog';

const teamNames: Record<string, string> = {townsfolk:'镇民',outsider:'外来者',minion:'爪牙',demon:'恶魔',traveler:'旅行者',fabled:'传奇'};
function roleName(snapshot: RoomSnapshot, id: string) { return snapshot.roles.find(role => role.id === id || role.icon === id)?.name ?? id; }
function seatName(snapshot: RoomSnapshot, seat: number) { return playerName(seat, snapshot.seats.find(player => player.number === seat)?.name); }

type InformationForm = Exclude<NonNullable<DecisionDto['information']>, { shape: 'choice' }>;
const booleanResultLabel = (type: string, value: boolean) => type === 'sameAlignment' ? value ? '相同' : '不同'
  : ['demonAmongTwo', 'demonVoted', 'minionNominated'].includes(type) ? value ? '有' : '无' : value ? '是' : '否';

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
export function TypedDecisionAction({ action, snapshot, send, begin, now }: { action: NightAction; snapshot: RoomSnapshot; send: SendCommand; begin: BeginSelection; now?: number }) {
  const [selection, setSelection] = useState<string | number | boolean>();
  const decision = action.decision!;
  const reference = decision.reference && typeof decision.reference === 'object' && !Array.isArray(decision.reference) ? decision.reference : {};
  const nomination = decision.type === 'confirmation' && reference.action === 'accept-nomination';
  const title = decision.type === 'confirmation' && reference.ability === 'slayer' ? '猎手' : nightActionName(action);
  const submission = useActionSubmission(action, snapshot);
  const blocked = submission.blocked;
  const submit = (answer: Command['answer']) => submission.submit(() => send({ type:'answer',actionId:action.id,answer }));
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
  if (decision.type === 'registerPlayer' && decision.registration && allowed) return <RegistrationChoice registration={decision.registration} snapshot={snapshot} begin={begin} decisionId={action.id} blocked={blocked} submit={submit}
    render={(choice, footer) => <ActionFrame action={action} snapshot={snapshot} now={now} title={title} submitted={submission.submitted} className="typed-decision-action" footer={footer}>
      <p>本次查询：{seatName(snapshot, decision.registration!.player)}</p>{choice}
    </ActionFrame>} />;
  const reviewOwner = reference.action === 'reviewChoice' ? roleById(resolveAbilityOwnership(action, snapshot).headerRoleId)?.name ?? '玩家' : undefined;
  const footer = decision.type === 'confirmation' ? <div className="action-shell__footer-actions">
    {reviewOwner && <button className="button button--secondary button--wide" disabled={blocked} onClick={() => submit({ confirmed: false })}>让{reviewOwner}重新选择</button>}
    <button className="button button--primary button--wide" data-selection-submit disabled={blocked} onClick={() => submit({confirmed:true})}><Check size={16} aria-hidden="true" />{nomination ? '确认提名' : reference.action === 'mayor-victory' ? '确认宣布胜利' : reference.ability === 'slayer' ? '确认射击' : '确认行动'}</button>
    </div>
    : form ? <button className="button button--primary button--wide" data-selection-submit disabled={blocked || (form.shape !== 'none' && selected === undefined)}
      onClick={() => submit(form.editable && form.shape !== 'none' && selected !== undefined ? { ...form.value, [form.field]: selected } : form.value)}><Send size={16} aria-hidden="true" />确认发送</button> : undefined;
  const confirmation = decision.type === 'confirmation' ? confirmationPresentation(action, snapshot.seats.find(seat => seat.id === action.actorId)?.number) : undefined;
  const [nominator, nominee] = confirmation?.targetSeats ?? [];
  const prompt = nomination && nominator && nominee
    ? `${seatName(snapshot, nominator)} 提名 ${seatName(snapshot, nominee)}` : confirmation?.prompt;
  const falseInformation = reference.reason === 'vortox' || reference.policy === 'false' || reference.truthPolicy === 'false';
  const malady = reference.reason === 'malady' || reference.drunk === true || reference.poisoned === true;
  const confirmationNotes = decision.type === 'confirmation' ? confirmationEffects(action, snapshot) : [];
  const truthValue = form?.shape === 'boolean' ? form.value.yes === true : form?.shape === 'role' ? String(form.value.role) : form?.shape === 'number' ? form.value.count : undefined;
  const infoDeviation = form?.editable && form.shape !== 'none'
    ? falseInformation ? '涡流在场，本次必须告知错误信息'
    : malady ? '该玩家当前醉酒或中毒，可自由告知信息' : undefined : undefined;
  const specialEffects = decision.type === 'confirmation'
    ? confirmationNotes.length ? <ul className="action-shell__effect-list">{confirmationNotes.map((note, index) => <li key={index}>{note}</li>)}</ul> : undefined
    : infoDeviation ? <ul className="action-shell__effect-list"><li>{infoDeviation}</li></ul> : undefined;
  return <ActionFrame action={action} snapshot={snapshot} now={now} title={title} eventTitle={nomination ? '确认提名' : undefined} description={prompt} submitted={submission.submitted} className="typed-decision-action" footer={footer} specialEffects={specialEffects}>
    {confirmation ? <Confirmation presentation={confirmation} snapshot={snapshot} selfNomination={nomination && nominator === nominee} />
      : decision.type === 'registerPlayer' && decision.registration ? <>
        <p>本次查询：{seatName(snapshot, decision.registration.player)}</p>
      </> : form ? <>
        {!resultPreview && form.targets.length > 0 && <p>本次目标：{form.targets.map(seat => seatName(snapshot, seat)).join('、')}</p>}
        {form.shape === 'none' ? <InformationContent info={informationContent(form.value as GameInformation,{id:action.id,channel:'ability',messageType:form.value.type as GameInformation['type'],sourceRoleId:action.roleId,round:snapshot.round,playerIds:[],text:renderInformation(form.value as GameInformation,seat=>seatName(snapshot,seat))})} seats={snapshot.seats} />
          : form.shape === 'role' && form.editable ? <RoleSelection snapshot={snapshot} begin={begin} eligible={form.roles}
            selected={typeof selected === 'string' ? [selected] : []} label="选择告知角色" decisionId={action.id}
            disabled={blocked} onChange={([role]) => setSelection(role)} />
          : <RoundOptions label="告知结果" compact={!!resultPreview} options={displayValues.map(value => ({
            id: String(value),
            label: typeof value === 'boolean' ? booleanResultLabel(form.value.type, value) : typeof value === 'string' ? roleName(snapshot, value) : String(value),
            roleId: typeof value === 'string' ? snapshot.roles.find(role => role.id === value || role.icon === value)?.icon ?? value : undefined,
            disabled: !values.includes(value),
            truthful: form.editable && truthValue !== undefined && value === truthValue,
          }))} selected={selected === undefined ? undefined : String(selected)} disabled={blocked || (!resultPreview && !form.editable)}
            onChange={id => setSelection(values.find(value => String(value) === id))} />}
        {resultPreview && <><div className="action-shell__divider" /><ChoiceResultCard label="待发送的信息" seats={snapshot.seats} roleIds={[]} messageType={form.value.type as GameInformation['type']}
          playerIds={form.targets.map(number => snapshot.seats.find(seat => seat.number === number)?.id ?? String(number))}
          value={typeof selected === 'boolean' || typeof selected === 'number' ? selected : undefined} awaitingValue={selected === undefined} /></>}
      </> : <p role="status">正在加载行动选项…</p>}
  </ActionFrame>;
}

function RegistrationChoice({ registration, snapshot, begin, decisionId, blocked, submit, render }: {
  registration: NonNullable<DecisionDto['registration']>; snapshot: RoomSnapshot; begin: BeginSelection;
  decisionId: string; blocked: boolean; submit: (answer: Command['answer']) => unknown;
  render(choice: ReactNode, footer: ReactNode): ReactNode;
}) {
  const [selectedRole, setSelectedRole] = useState<string>();
  const [selectedOption, setSelectedOption] = useState<typeof registration.allowed[number]>();
  const allowed = registration.allowed;
  const roles = [...new Set(allowed.flatMap(option => option.role ? [option.role] : []))];
  const label = (option: typeof allowed[number]) => [option.role && roleName(snapshot,option.role),option.team && teamNames[option.team],option.alignment && (option.alignment === 'good' ? '善良' : '邪恶')].filter(Boolean).join(' · ');
  const alignmentOnly = allowed.length > 1 && allowed.every(option => option.role === allowed[0]?.role && option.team === allowed[0]?.team && option.alignment !== undefined);
  if (roles.length === 0 || alignmentOnly) {
    const selected = allowed.find(option => selectedOption && option.role === selectedOption.role && option.team === selectedOption.team && option.alignment === selectedOption.alignment);
    return render(<>
      {alignmentOnly && roles[0] && <p>登记角色：{roleName(snapshot,roles[0])}</p>}
      <fieldset className="action-radio-list"><legend>可用登记结果</legend>{allowed.map((option,index)=><label key={index}><input type="radio" name={`${decisionId}:registration`} checked={selected === option} disabled={blocked} onChange={() => setSelectedOption(option)} /><span>{alignmentOnly ? option.alignment === 'good' ? '善良' : '邪恶' : label(option)}</span></label>)}</fieldset>
      {selected && <p>登记结果：{label(selected)}</p>}
    </>, <button className="button button--primary button--wide" data-selection-submit disabled={blocked || !selected} onClick={() => selected && submit(selected)}><Check size={16} aria-hidden="true" />确认行动</button>);
  }
  const matches = allowed.filter(option => option.role === selectedRole);
  const selected = matches.length === 1 ? matches[0] : matches.find(option =>
    selectedOption && option.role === selectedOption.role && option.team === selectedOption.team && option.alignment === selectedOption.alignment);
  return render(<>
    <RoleSelection snapshot={snapshot} begin={begin} eligible={roles} selected={selectedRole && roles.includes(selectedRole) ? [selectedRole] : []} label="选择登记角色" decisionId={decisionId} disabled={blocked}
      onCancel={() => { setSelectedRole(selectedRole); setSelectedOption(selectedOption); }} onChange={ids => {
      const id = ids[0];
      setSelectedRole(id);
      setSelectedOption(undefined);
    }} />
    {matches.length===1 && <p>登记结果：{label(matches[0]!)}</p>}
    {matches.length>1 && <div className="button-row" role="group" aria-label="可用登记结果">{matches.map((option,index)=><button key={index} className="button button--secondary" disabled={blocked} aria-pressed={selected===option} onClick={()=>setSelectedOption(option)}>{label(option)}</button>)}</div>}
  </>, <button className="button button--primary button--wide" data-selection-submit disabled={blocked || !selected} onClick={()=>selected && submit(selected)}><Check size={16} aria-hidden="true" />确认行动</button>);
}

function confirmationEffects(action: NightAction, snapshot: RoomSnapshot): string[] {
  const decision = action.decision!;
  const preview = decision.reference && typeof decision.reference === 'object' && !Array.isArray(decision.reference) ? decision.reference : {};
  const notes: string[] = [];
  const hasMaladyEffect = action.effects?.some(effect => /醉酒|中毒|醉毒|伪装/.test(effect)) === true;
  if (preview.impaired === true) {
    if (preview.action === 'assassinate') {
      notes.push('该玩家处于醉酒、中毒或伪装状态，本次刺杀将按实际状态结算。');
    } else if (!hasMaladyEffect) {
      notes.push('该玩家受醉酒、中毒或伪装影响，本次行动无效。');
    }
  }
  const protectionState = preview.state === 'knownProtected' || preview.state === 'knownUnprotected' || preview.state === 'needsRuling' ? preview.state
    : typeof preview.protected === 'boolean' ? preview.protected ? 'knownProtected' : 'knownUnprotected' : undefined;
  const protectionSources = Array.isArray(preview.reasons) ? preview.reasons.flatMap(reason =>
    reason && typeof reason === 'object' && !Array.isArray(reason) && typeof reason.sourceSeat === 'number' && typeof reason.roleId === 'string'
      ? [`${seatName(snapshot, reason.sourceSeat)}（${roleName(snapshot, reason.roleId)}）`] : []) : [];
  if (protectionState === 'knownProtected') {
    notes.push(protectionSources.length ? `目标受到${protectionSources.join('、')}保护，本次不会死亡。` : '目标当前受到保护，本次不会死亡。');
  } else if (protectionState === 'needsRuling') {
    notes.push('目标的保护状态需裁定后确定。');
  }
  if (preview.action === 'assassinate') {
    notes.push('刺客的刺杀可穿透常规保护。');
  }
  if (preview.action === 'accept-nomination' && preview.nomineeRole === 'virgin') {
    notes.push(`被提名者是贞洁者（${preview.alive ? '存活' : '已死亡'}${typeof preview.remaining === 'number' ? `，剩余 ${preview.remaining} 次` : ''}，${preview.drunk || preview.poisoned ? '受醉毒影响' : '状态正常'}）。`);
  }
  if (preview.ability === 'slayer') {
    if (preview.role && preview.role !== 'slayer') notes.push('该玩家不具备猎手能力，本次射击不会生效。');
    else if (preview.alive === false || preview.remaining === 0) notes.push('猎手当前无法使用能力，本次射击不会生效。');
    else if (preview.drunk || preview.poisoned) notes.push(`猎手已${preview.poisoned ? '中毒' : '醉酒'}，本次射击不会生效。`);
  }
  if (preview.action === 'mayor-victory') {
    notes.push(`场上仅剩 3 名非旅行者存活且今日无人处决，确认后${preview.winner === 'evil' ? '邪恶' : '善良'}阵营获胜。`);
  }
  return notes;
}

function Confirmation({ presentation, snapshot, selfNomination }: {
  presentation: ReturnType<typeof confirmationPresentation>; snapshot: RoomSnapshot; selfNomination: boolean;
}) {
  const seats = selfNomination ? presentation.targetSeats.slice(0, 1) : presentation.targetSeats;
  return <><ChoiceResultCard label="行动目标" seats={snapshot.seats} roleIds={presentation.roleIds.map(journalRoleId)}
    playerIds={seats.map(number => snapshot.seats.find(seat => seat.number === number)?.id ?? String(number))} />
    {presentation.emptyChoiceText && <p>{presentation.emptyChoiceText}</p>}</>;
}
