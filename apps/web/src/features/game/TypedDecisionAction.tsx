import { useState } from 'react';
import type { DecisionDto } from '@ticktale/protocol';
import type { Command, RoomSnapshot } from './model';
import { remoteWriteBlocked } from './model';
import type { SendCommand } from './ActionCard';
import { nightActionName } from './night/actionNames';
import type { NightAction } from './model';

const teamNames: Record<string, string> = {townsfolk:'镇民',outsider:'外来者',minion:'爪牙',demon:'恶魔',traveler:'旅行者',fabled:'传奇'};
function roleName(snapshot: RoomSnapshot, id: string) { return snapshot.roles.find(role => role.id === id || role.icon === id)?.name ?? id; }
function seatName(snapshot: RoomSnapshot, seat: number) { const player = snapshot.seats.find(player => player.number === seat); return `${seat}号${player ? ` · ${player.name}` : ''}`; }

/** Bounded, storyteller-only answers. Payload targets always come from the server. */
export function TypedDecisionAction({ action, snapshot, send }: { action: NightAction; snapshot: RoomSnapshot; send: SendCommand }) {
  const [selection, setSelection] = useState<string | number | boolean>();
  const decision = action.decision!;
  const blocked = remoteWriteBlocked(snapshot) || action.canAnswer === false || decision.canAnswer === false;
  const submit = (answer: Command['answer']) => send({ type:'answer',actionId:action.id,answer });
  const form = decision.information;
  return <section className="action-card game-stack">
    <h3>{nightActionName(action)}</h3>
    <p className="ability-description">{decision.prompt}</p>
    {decision.type === 'confirmation' ? <Confirmation decision={decision} snapshot={snapshot} blocked={blocked} submit={submit} />
      : decision.type === 'registerPlayer' && decision.registration ? <>
        <p>本次查询：{seatName(snapshot, decision.registration.player)}</p>
        <div className="button-row" role="group" aria-label="可用登记结果">{decision.registration.allowed.map((option, index) => {
          const label = [option.role && roleName(snapshot, option.role), option.team && teamNames[option.team], option.alignment && (option.alignment === 'good' ? '善良' : '邪恶')].filter(Boolean).join(' · ');
          return <button key={index} className="button button--secondary" disabled={blocked} onClick={() => submit(option)}>{label}</button>;
        })}</div>
      </> : form ? <>
        {form.targets.length > 0 && <p>本次目标：{form.targets.map(seat => seatName(snapshot, seat)).join('、')}</p>}
        {form.editable && form.shape !== 'none' ? <>
          <p className="game-callout">该玩家醉酒或中毒。请选择本次告知的结果，也可以保留真实结果。</p>
          <div className="button-row" role="group" aria-label="告知结果">
            {(form.shape === 'number' ? Array.from({length:form.max-form.min+1},(_,index)=>index+form.min) : form.shape === 'boolean' ? [true,false] : form.roles).map(value =>
              <button key={String(value)} className="button button--secondary" disabled={blocked} aria-pressed={selection===value} onClick={()=>setSelection(value)}>{typeof value==='boolean' ? value?'是':'否' : typeof value==='string' ? roleName(snapshot,value) : value}</button>)}
          </div>
        </> : <p className="game-callout">{form.shape === 'none' ? '今天没有玩家死于处决。' : form.shape === 'boolean' ? form.value.yes ? '是' : '否' : form.shape === 'role' ? roleName(snapshot,String(form.value.role)) : String(form.value.count)}</p>}
        <button className="button button--primary" disabled={blocked || (form.editable && form.shape !== 'none' && selection === undefined)} onClick={() => submit(form.editable && form.shape !== 'none' ? {...form.value,[form.field]:selection!} : form.value)}>发送信息</button>
      </> : <p role="status">正在等待可用的表单…</p>}
  </section>;
}

function Confirmation({ decision, snapshot, blocked, submit }: {decision:DecisionDto;snapshot:RoomSnapshot;blocked:boolean;submit:(answer:Command['answer'])=>unknown}) {
  const preview = decision.reference && typeof decision.reference==='object' && !Array.isArray(decision.reference) ? decision.reference : {};
  const targets = Array.isArray(preview.targets) ? preview.targets.filter((seat):seat is number=>typeof seat==='number') : [];
  const death = preview.action === 'kill' || preview.action === 'settle-poison';
  const actions: Record<string,string> = {kill:'死亡结算',poison:'施加中毒',protect:'建立保护',master:'设定主人','settle-poison':'结算旧毒并结束该毒源'};
  return <>
    <dl className="confirmation-summary">
      <div><dt>行动</dt><dd>{actions[String(preview.action)] ?? '能力结算'}</dd></div>
      {targets.length>0 && <div><dt>目标</dt><dd>{targets.map(seat=>seatName(snapshot,seat)).join('、')}</dd></div>}
      {typeof preview.impaired==='boolean' && <div><dt>来源状态</dt><dd>{preview.impaired?'醉酒、中毒或模拟能力，本次不产生实际效果':'能力当前有效'}</dd></div>}
    </dl>
    {typeof preview.protected==='boolean' && <p className="game-callout">{preview.protected ? death?'当前被动保护会阻止本次死亡。':'当前被动保护会阻止本次中毒。' : '当前没有被动保护阻止本次行动。'}</p>}
    {death && <p className="muted">这里只预览当前被动保护；后续替死等裁定仍需完成，实际死亡以执行结果为准。</p>}
    <button className="button button--primary" disabled={blocked} onClick={()=>submit({confirmed:true})}>确认行动</button>
  </>;
}
