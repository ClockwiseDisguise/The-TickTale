import type { BeginSelection } from './StaticPanels';
import { useEffect, useState } from 'react';
import type { DecisionDto } from '@ticktale/protocol';
import type { Command, RoomSnapshot } from './model';
import { remoteWriteBlocked } from './model';
import type { SendCommand } from './ActionCard';
import { nightActionName } from './night/actionNames';
import type { NightAction } from './model';

const teamNames: Record<string, string> = {townsfolk:'镇民',outsider:'外来者',minion:'爪牙',demon:'恶魔',traveler:'旅行者',fabled:'传奇'};
function roleName(snapshot: RoomSnapshot, id: string) { return snapshot.roles.find(role => role.id === id || role.icon === id)?.name ?? id; }
function roleIcon(snapshot: RoomSnapshot, id: string) { return snapshot.roles.find(role => role.id === id || role.icon === id)?.icon ?? id; }
function chooseRole(begin: BeginSelection, snapshot: RoomSnapshot, roles: readonly string[], title: string, complete: (id: string) => void) {
  begin({ kind: 'roles', count: 1, eligible: [...new Set(roles.map(id => roleIcon(snapshot, id)))], title, complete: ids => {
    const role = roles.find(id => roleIcon(snapshot, id) === ids[0]);
    if (role) complete(role);
  } });
}
function seatName(snapshot: RoomSnapshot, seat: number) { const player = snapshot.seats.find(player => player.number === seat); return `${seat}号${player ? ` · ${player.name}` : ''}`; }

/** Bounded, storyteller-only answers. Payload targets always come from the server. */
export function TypedDecisionAction({ action, snapshot, send, begin }: { action: NightAction; snapshot: RoomSnapshot; send: SendCommand; begin: BeginSelection }) {
  const [selection, setSelection] = useState<string | number | boolean>();
  const [notice, setNotice] = useState('');
  const decision = action.decision!;
  const blocked = remoteWriteBlocked(snapshot) || action.canAnswer === false || decision.canAnswer === false;
  const submit = (answer: Command['answer']) => send({ type:'answer',actionId:action.id,answer });
  const form = decision.information;
  const valid = selection === undefined || (action.canAnswer !== false && (form?.shape === 'role' ? typeof selection === 'string' && form.roles.includes(selection) : form?.shape === 'number' ? typeof selection === 'number' && selection >= form.min && selection <= form.max : typeof selection === 'boolean'));
  useEffect(() => { if (!valid) { setSelection(undefined); setNotice('可选范围已更新，已清除失效的选择。'); } }, [valid]);
  return <section className="action-card game-stack">
    <h3>{nightActionName(action)}</h3>
    {notice && <p role="status">{notice}</p>}
    <p className="ability-description">{decision.prompt}</p>
    {decision.type === 'confirmation' ? <Confirmation decision={decision} snapshot={snapshot} blocked={blocked} submit={submit} />
      : decision.type === 'registerPlayer' && decision.registration ? <>
        <p>本次查询：{seatName(snapshot, decision.registration.player)}</p>
        <RegistrationChoice registration={decision.registration} snapshot={snapshot} begin={begin} blocked={blocked} submit={submit} />
      </> : form ? <>
        {form.targets.length > 0 && <p>本次目标：{form.targets.map(seat => seatName(snapshot, seat)).join('、')}</p>}
        {form.editable && form.shape !== 'none' ? <>
          <p className="muted">真实结果：{form.shape === 'boolean' ? form.value.yes ? '是' : '否' : form.shape === 'role' ? roleName(snapshot,String(form.value.role)) : String(form.value.count)}</p>
          <p className="game-callout">该玩家醉酒或中毒。请选择本次告知的结果，也可以保留真实结果。</p>
          {form.shape === 'role' ? <button className="selection-slot" disabled={blocked} aria-label="选择告知角色，在左侧剧本中选择" onClick={()=>chooseRole(begin,snapshot,form.roles,'选择告知角色',setSelection)}>{typeof selection === 'string' ? roleName(snapshot,selection) : '选择告知角色'} · 在左侧剧本中选择</button> : <div className="button-row" role="group" aria-label="告知结果">
            {(form.shape === 'number' ? Array.from({length:form.max-form.min+1},(_,index)=>index+form.min) : [true,false]).map(value =>
              <button key={String(value)} className="button button--secondary" disabled={blocked} aria-pressed={selection===value} onClick={()=>setSelection(value)}>{typeof value==='boolean' ? value?'是':'否' : typeof value==='string' ? roleName(snapshot,value) : value}</button>)}
          </div>}
        </> : <p className="game-callout">{form.shape === 'none' ? '今天没有玩家死于处决。' : form.shape === 'boolean' ? form.value.yes ? '是' : '否' : form.shape === 'role' ? roleName(snapshot,String(form.value.role)) : String(form.value.count)}</p>}
        <button className="button button--primary" disabled={blocked || (form.editable && form.shape !== 'none' && (selection === undefined || !valid))} onClick={() => submit(form.editable && form.shape !== 'none' ? {...form.value,[form.field]:selection!} : form.value)}>发送信息</button>
      </> : <p role="status">正在等待可用的表单…</p>}
  </section>;
}

function RegistrationChoice({ registration, snapshot, begin, blocked, submit }: {
  registration: NonNullable<DecisionDto['registration']>; snapshot: RoomSnapshot; begin: BeginSelection;
  blocked: boolean; submit: (answer: Command['answer']) => unknown;
}) {
  const [selectedRole, setSelectedRole] = useState<string>();
  const [selectedIndex, setSelectedIndex] = useState<number>();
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
  const matches = allowed.map((option,index)=>({option,index})).filter(({option})=>option.role === selectedRole);
  const selected = selectedIndex === undefined ? undefined : matches.find(({index})=>index===selectedIndex)?.option;
  return <>
    <button className="selection-slot" disabled={blocked} aria-label="选择登记角色，在左侧剧本中选择" onClick={()=>chooseRole(begin,snapshot,roles,'选择登记角色',id=>{
      setSelectedRole(id);
      const indices=allowed.flatMap((option,index)=>option.role===id?[index]:[]);
      setSelectedIndex(indices.length===1?indices[0]:undefined);
    })}>{selectedRole ? roleName(snapshot,selectedRole) : '选择登记角色'} · 在左侧剧本中选择</button>
    {matches.length===1 && <p>登记结果：{label(matches[0]!.option)}</p>}
    {matches.length>1 && <div className="button-row" role="group" aria-label="可用登记结果">{matches.map(({option,index})=><button key={index} className="button button--secondary" disabled={blocked} aria-pressed={selectedIndex===index} onClick={()=>setSelectedIndex(index)}>{label(option)}</button>)}</div>}
    <button className="button button--primary" disabled={blocked || !selected} onClick={()=>selected && submit(selected)}>确认登记</button>
  </>;
}

function Confirmation({ decision, snapshot, blocked, submit }: {decision:DecisionDto;snapshot:RoomSnapshot;blocked:boolean;submit:(answer:Command['answer'])=>unknown}) {
  const preview = decision.reference && typeof decision.reference==='object' && !Array.isArray(decision.reference) ? decision.reference : {};
  const targets = Array.isArray(preview.targets) ? preview.targets.filter((seat):seat is number=>typeof seat==='number') : typeof preview.target === 'number' ? [preview.target] : [];
  const death = preview.action === 'kill' || preview.action === 'settle-poison';
  const actions: Record<string,string> = {'accept-nomination':'受理提名','virgin-execution':'贞洁者：立即处决提名者',kill:'死亡结算',poison:'施加中毒',protect:'建立保护',master:'设定主人','settle-poison':'结算旧毒并结束该毒源'};
  return <>
    <dl className="confirmation-summary">
      <div><dt>行动</dt><dd>{preview.ability === 'slayer' ? '猎手公开声明' : actions[String(preview.action)] ?? '能力结算'}</dd></div>
      {targets.length>0 && <div><dt>目标</dt><dd>{targets.map(seat=>seatName(snapshot,seat)).join('、')}</dd></div>}
      {typeof preview.impaired==='boolean' && <div><dt>来源状态</dt><dd>{preview.impaired?'醉酒、中毒或模拟能力，本次不产生实际效果':'能力当前有效'}</dd></div>}
    </dl>
    {typeof preview.protected==='boolean' && <p className="game-callout">{preview.protected ? death?'当前被动保护会阻止本次死亡。':'当前被动保护会阻止本次中毒。' : '当前没有被动保护阻止本次行动。'}</p>}
    {preview.action === 'accept-nomination' && <p className="game-callout">被提名者真实角色：{roleName(snapshot, String(preview.nomineeRole))}{preview.nomineeRole === 'virgin' && typeof preview.remaining === 'number' && <>；真实剩余次数：{preview.remaining}</>}；{preview.alive ? '存活' : '已死亡'}；{preview.drunk || preview.poisoned ? '醉毒影响' : '未受醉毒影响'}。确认后处理提名触发，再决定是否进入对话和投票。</p>}
    {preview.ability === 'slayer' && <p className="game-callout">真实角色：{roleName(snapshot, String(preview.role))}；{preview.alive ? '存活' : '已死亡'}；真实剩余次数：{String(preview.remaining)}；{preview.drunk || preview.poisoned ? '醉毒影响' : '未受醉毒影响'}。只有实际拥有且有效的首次能力能产生死亡；目标登记和死亡管道仍由服务器裁定。</p>}
    {death && <p className="muted">这里只预览当前被动保护；后续替死等裁定仍需完成，实际死亡以执行结果为准。</p>}
    <button className="button button--primary" disabled={blocked} onClick={()=>submit({confirmed:true})}>{preview.ability === 'slayer' ? '确认本次声明并公布结果' : '确认行动'}</button>
  </>;
}
