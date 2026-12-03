import { playerName } from '../text/playerName';
import type { BeginSelection } from '../selection/types';
import { useEffect, useState } from 'react';
import { Check, Send, ShieldCheck, ShieldOff } from 'lucide-react';
import type { DecisionDto } from '@ticktale/protocol';
import type { Command, RoomSnapshot } from '../model';
import { useActionSubmission } from './useActionDraft';
import type { SendCommand } from '../panels/types';
import { nightActionName } from './actionNames';
import type { NightAction } from '../model';
import { RoundOptions } from './RoundOptions';
import { ChoiceResultCard } from './NightInformation';
import { RoleSelection } from '../selection/SelectionChoices';
import { renderInformation } from '../journal/journalRendering';
import type { GameInformation } from '@ticktale/core';
import { GameText } from '../text/GameText';
import { ActionFrame } from './ActionFrame';

const teamNames: Record<string, string> = {townsfolk:'镇民',outsider:'外来者',minion:'爪牙',demon:'恶魔',traveler:'旅行者',fabled:'传奇'};
function roleName(snapshot: RoomSnapshot, id: string) { return snapshot.roles.find(role => role.id === id || role.icon === id)?.name ?? id; }
function seatName(snapshot: RoomSnapshot, seat: number) { return playerName(seat, snapshot.seats.find(player => player.number === seat)?.name); }

type InformationForm = Exclude<NonNullable<DecisionDto['information']>, { shape: 'choice' }>;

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
  const [notice, setNotice] = useState('');
  const decision = action.decision!;
  const reference = decision.reference && typeof decision.reference === 'object' && !Array.isArray(decision.reference) ? decision.reference : {};
  const title = decision.type === 'confirmation' && reference.ability === 'slayer' ? '猎手公开声明'
    : decision.type === 'confirmation' && reference.action === 'accept-nomination' ? '确认提名' : nightActionName(action);
  const submission = useActionSubmission(action, snapshot);
  const blocked = submission.blocked;
  const submit = (answer: Command['answer']) => submission.submit(() => send({ type:'answer',actionId:action.id,answer }));
  const form = decision.information?.shape === 'choice' ? undefined : decision.information;
  const values = form ? informationValues(form) : [];
  const allowed = action.canAnswer !== false && decision.canAnswer !== false;
  const valid = allowed && selection !== undefined && values.includes(selection);
  const selected = form && !form.editable ? values[0] : valid ? selection : undefined;
  const resultPreview = form && ((form.shape === 'number' && form.value.type === 'evilNeighborCount') ||
    (form.shape === 'boolean' && form.value.type === 'demonAmongTwo'));
  const displayValues = resultPreview ? form.shape === 'number' ? [0, 1, 2] : [true, false] : values;
  useEffect(() => {
    if (selection !== undefined && !valid) {
      setSelection(current => current === selection ? undefined : current);
      setNotice('可选范围已更新，已清除失效的选择。');
    }
  }, [selection, valid]);
  return <ActionFrame action={action} snapshot={snapshot} now={now} title={title} notice={notice} submitted={submission.submitted} className="typed-decision-action">
    {decision.type === 'confirmation' ? <Confirmation decision={decision} snapshot={snapshot} blocked={blocked} submit={submit} />
      : decision.type === 'registerPlayer' && decision.registration ? <>
        <p>本次查询：{seatName(snapshot, decision.registration.player)}</p>
        {allowed && <RegistrationChoice registration={decision.registration} snapshot={snapshot} begin={begin} decisionId={action.id} blocked={blocked} submit={submit} />}
      </> : form ? <>
        {!resultPreview && form.targets.length > 0 && <p>本次目标：{form.targets.map(seat => seatName(snapshot, seat)).join('、')}</p>}
        {form.editable && form.shape !== 'none' ? <>
          <p className="muted">真实结果：{form.shape === 'boolean' ? form.value.yes ? '是' : '否' : form.shape === 'role' ? roleName(snapshot,String(form.value.role)) : String(form.value.count)}</p>
          <p className="game-callout">该玩家醉酒或中毒。请选择本次告知的结果，也可以保留真实结果。</p>
        </> : null}
        {form.shape === 'none' ? <p className="game-callout">{renderInformation(form.value as GameInformation, seat => seatName(snapshot, seat))}</p>
          : form.shape === 'role' && form.editable ? <RoleSelection snapshot={snapshot} begin={begin} eligible={form.roles}
            selected={typeof selected === 'string' ? [selected] : []} label="选择告知角色" decisionId={action.id}
            disabled={blocked} onChange={([role]) => setSelection(role)} />
          : <RoundOptions label="告知结果" compact={!!resultPreview} options={displayValues.map(value => ({
            id: String(value),
            label: typeof value === 'boolean' ? value ? '是' : '否' : typeof value === 'string' ? roleName(snapshot, value) : String(value),
            roleId: typeof value === 'string' ? snapshot.roles.find(role => role.id === value || role.icon === value)?.icon ?? value : undefined,
            disabled: !values.includes(value),
          }))} selected={selected === undefined ? undefined : String(selected)} disabled={blocked || (!resultPreview && !form.editable)}
            onChange={id => setSelection(values.find(value => String(value) === id))} />}
        {resultPreview && <ChoiceResultCard label="待发送的信息" seats={snapshot.seats} roleIds={[]}
          playerIds={form.targets.map(number => snapshot.seats.find(seat => seat.number === number)?.id ?? String(number))}
          value={typeof selected === 'boolean' || typeof selected === 'number' ? selected : undefined} awaitingValue={selected === undefined} />}
        <button className="button button--primary button--wide" data-selection-submit disabled={blocked || (form.shape !== 'none' && selected === undefined)}
          onClick={() => submit(form.editable && form.shape !== 'none' && selected !== undefined ? { ...form.value, [form.field]: selected } : form.value)}><Send size={16} aria-hidden="true" />发送信息</button>
      </> : <p role="status">正在加载行动选项…</p>}
  </ActionFrame>;
}

function RegistrationChoice({ registration, snapshot, begin, decisionId, blocked, submit }: {
  registration: NonNullable<DecisionDto['registration']>; snapshot: RoomSnapshot; begin: BeginSelection;
  decisionId: string; blocked: boolean; submit: (answer: Command['answer']) => unknown;
}) {
  const [selectedRole, setSelectedRole] = useState<string>();
  const [selectedOption, setSelectedOption] = useState<typeof registration.allowed[number]>();
  const allowed = registration.allowed;
  const roles = [...new Set(allowed.flatMap(option => option.role ? [option.role] : []))];
  const label = (option: typeof allowed[number]) => [option.role && roleName(snapshot,option.role),option.team && teamNames[option.team],option.alignment && (option.alignment === 'good' ? '善良' : '邪恶')].filter(Boolean).join(' · ');
  const alignmentOnly = allowed.length > 1 && allowed.every(option => option.role === allowed[0]?.role && option.team === allowed[0]?.team && option.alignment !== undefined);
  if (roles.length === 0 || alignmentOnly) {
    return <>
      {alignmentOnly && roles[0] && <p>登记角色：{roleName(snapshot,roles[0])}</p>}
      <div className="button-row" role="group" aria-label="可用登记结果">{allowed.map((option,index)=><button key={index} className="button button--secondary" disabled={blocked} onClick={()=>submit(option)}>{alignmentOnly ? option.alignment === 'good' ? '善良' : '邪恶' : label(option)}</button>)}</div>
    </>;
  }
  const matches = allowed.filter(option => option.role === selectedRole);
  const selected = matches.length === 1 ? matches[0] : matches.find(option =>
    selectedOption && option.role === selectedOption.role && option.team === selectedOption.team && option.alignment === selectedOption.alignment);
  return <>
    <RoleSelection snapshot={snapshot} begin={begin} eligible={roles} selected={selectedRole && roles.includes(selectedRole) ? [selectedRole] : []} label="选择登记角色" decisionId={decisionId} disabled={blocked}
      onCancel={() => { setSelectedRole(selectedRole); setSelectedOption(selectedOption); }} onChange={ids => {
      const id = ids[0];
      setSelectedRole(id);
      setSelectedOption(undefined);
    }} />
    {matches.length===1 && <p>登记结果：{label(matches[0]!)}</p>}
    {matches.length>1 && <div className="button-row" role="group" aria-label="可用登记结果">{matches.map((option,index)=><button key={index} className="button button--secondary" disabled={blocked} aria-pressed={selected===option} onClick={()=>setSelectedOption(option)}>{label(option)}</button>)}</div>}
    <button className="button button--primary button--wide" data-selection-submit disabled={blocked || !selected} onClick={()=>selected && submit(selected)}><Check size={16} aria-hidden="true" />确认登记</button>
  </>;
}

function Confirmation({ decision, snapshot, blocked, submit }: {decision:DecisionDto;snapshot:RoomSnapshot;blocked:boolean;submit:(answer:Command['answer'])=>unknown}) {
  const preview = decision.reference && typeof decision.reference==='object' && !Array.isArray(decision.reference) ? decision.reference : {};
  const targets = Array.isArray(preview.targets) ? preview.targets.filter((seat):seat is number=>typeof seat==='number') : typeof preview.target === 'number' ? [preview.target] : [];
  const death = preview.action === 'kill' || preview.action === 'settle-poison';
  const actions: Record<string,string> = {'accept-nomination':'确认提名','mayor-victory':'镇长胜利','virgin-execution':'贞洁者：立即处决提名者',kill:'死亡结算',poison:'施加中毒',protect:'施加保护',master:'设定主人','settle-poison':'结算旧毒并移除中毒状态'};
  const hasNotes = typeof preview.protected === 'boolean' || death || preview.action === 'accept-nomination' || preview.ability === 'slayer' || preview.action === 'mayor-victory';
  return <>
    <dl className="confirmation-summary">
      <div><dt>行动</dt><dd><GameText text={preview.ability === 'slayer' ? '猎手公开声明' : actions[String(preview.action)] ?? '能力结算'} /></dd></div>
      {typeof preview.impaired==='boolean' && <div><dt>来源状态</dt><dd className={preview.impaired ? 'confirmation-state--impaired' : 'confirmation-state--effective'}>{preview.impaired?'处于醉酒、中毒或伪装状态，本次不产生实际效果':'能力当前有效'}</dd></div>}
    </dl>
    <ChoiceResultCard label="行动目标" seats={snapshot.seats} roleIds={[]}
      playerIds={targets.map(number => snapshot.seats.find(seat => seat.number === number)?.id ?? String(number))} />
    {hasNotes && <div className="confirmation-notes">
      {typeof preview.protected==='boolean' && <p className={`confirmation-protection ${preview.protected ? 'confirmation-protection--blocked' : 'muted'}`}>
        {preview.protected ? <ShieldCheck size={16} aria-hidden="true" /> : <ShieldOff size={16} aria-hidden="true" />}
        <span>{preview.protected ? death?'当前存在保护效果，本次死亡将被阻止。':'当前存在保护效果，本次中毒将被阻止。' : '当前无保护效果阻止本次行动。'}</span>
      </p>}
      {preview.action === 'accept-nomination' && <p>{preview.nomineeRole === 'virgin' && <>被提名者真实角色：{roleName(snapshot, String(preview.nomineeRole))}{typeof preview.remaining === 'number' && <>；真实剩余次数：{preview.remaining}</>}；{preview.alive ? '存活' : '已死亡'}；{preview.drunk || preview.poisoned ? '醉毒影响' : '未受醉毒影响'}。</>}确认后将先结算提名触发效果，再进入发言与投票。</p>}
      {preview.ability === 'slayer' && <p>{preview.role === 'slayer' ? <>猎手状态：{preview.alive ? '存活' : '已死亡'}；真实剩余次数：{String(preview.remaining)}；{preview.drunk || preview.poisoned ? '醉毒影响' : '未受醉毒影响'}。只有有效的首次能力能产生死亡。</> : <>声明者未持有猎手能力，本次声明不会产生猎手技能效果。</>}目标登记与死亡结果将按规则自动结算。</p>}
      {preview.action === 'mayor-victory' && <p>当前仅有三名非旅行者存活，今日无人被处决。确认后宣布{preview.winner === 'evil' ? '邪恶' : '善良'}阵营获胜。</p>}
      {death && <p className="muted">此处仅预览当前保护效果，后续替死等裁定完成后以最终结果为准。</p>}
    </div>}
    <button className="button button--primary button--wide" data-selection-submit disabled={blocked} onClick={()=>submit({confirmed:true})}><Check size={16} aria-hidden="true" />{preview.action === 'mayor-victory' ? '确认并宣布游戏胜利' : preview.ability === 'slayer' ? '确认本次声明并公布结果' : '确认行动'}</button>
  </>;
}
