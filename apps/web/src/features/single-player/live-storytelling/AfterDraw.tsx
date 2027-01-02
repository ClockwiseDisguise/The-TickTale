import { useState, type ReactNode } from 'react';
import { roomRoleById } from '../../../shared/roles/roomCatalog';
import { RoleIcon } from '../../../shared/roles/RoleIcon';
import type { NightAction, RoomSnapshot } from '../../game/model';
import { ActionFrame } from '../../game/night/ActionFrame';
import { InformationCard } from '../../game/night/NightInformation';
import { RoundOptions } from '../../game/night/RoundOptions';
import { SeatLabels } from '../../game/seats/SeatLabels';
import { playerName } from '../../game/text/playerName';

export type Review = import('@ticktale/protocol').DrawReview;
type Person = Review['demon'];
type Plan = Review['options'][number];
const nameOf=(id:string)=>roomRoleById(id)?.name??id;
const puppetOf=(plan:Plan)=>plan.assignments.find(p=>p.role==='marionette');

export function OpeningFrame({snapshot,actor,description,children,footer,className}:{
  snapshot:RoomSnapshot; actor:Pick<Person,'role'|'seat'>; description:string;
  children:ReactNode;footer:ReactNode;className:string;
}){
  const action:NightAction={
    id:'__opening',actorId:snapshot.seats.find(s=>s.number===actor.seat)?.id??String(actor.seat),
    roleId:actor.role,mode:'M3',stage:'decision',status:'active',targets:[],roleTargets:[],
    targetCount:0,roleCount:0,eligiblePlayers:[],eligibleRoles:[],
  };
  return <ActionFrame snapshot={snapshot} action={action} description={description} footer={footer}
    className={'opening-step '+className}>{children}</ActionFrame>;
}

function PlayerRole({person,role,selected,disabled,onClick}:{person:Person;role:string;selected?:boolean;disabled?:boolean;onClick?():void}){
  const character=roomRoleById(role);
  const target={number:person.seat,name:person.name};
  const label=playerName(person.seat,person.name)+' · '+nameOf(role);
  if(!onClick)return <div className="information-card__item" role="listitem" data-seat={person.seat} data-role={role}>
    <span className="information-token game-seat" title={label}><RoleIcon role={character}/></span>
    <SeatLabels seat={target} role={character}/>
  </div>;
  return <label className="information-card__item" role="listitem">
    <button type="button" className={'information-token game-seat round-option game-seat--eligible'+(selected?' game-seat--selected':'')}
      data-seat={person.seat} data-role={role} aria-label={label} title={label}
      aria-pressed={selected} onClick={onClick} disabled={disabled}>
      <RoleIcon role={character}/>
    </button>
    <SeatLabels seat={target} role={character}/>
  </label>;
}


type DrawProps={snapshot:RoomSnapshot;review:Review;busy:boolean;confirm(choice:number):void};

export function AfterDraw(props:DrawProps){
  if(props.review.demon.role==='lordoftyphon')return <TyphonDraw {...props}/>;
  return <PuppetDraw {...props}/>;
}

function PuppetDraw({snapshot,review:{demon,options},busy,confirm}:DrawProps){
  const candidates=[...new Map(options.map(plan=>[puppetOf(plan)!.seat,plan])).values()]
    .sort((a,b)=>puppetOf(a)!.seat-puppetOf(b)!.seat);
  const [choice,setChoice]=useState<Plan|undefined>(candidates.length===1?candidates[0]:undefined);
  return <OpeningFrame snapshot={snapshot} actor={demon} className="opening-assignment"
    description={(candidates.length===1?'只有一名符合条件的邻座，请核对提线木偶。':'请从邻座中选择提线木偶。')+'保留原牌面，无需唤醒。'}
    footer={<button type="button" className="button button--primary" disabled={busy||!choice}
      onClick={()=>choice && confirm(choice.key)}>确认木偶</button>}>
    <InformationCard label="选择提线木偶" className="round-options opening-puppet">
      {candidates.map(plan=>{
        const person=puppetOf(plan)!;
        return <PlayerRole key={person.seat} person={person} role={person.face} disabled={busy}
          selected={choice?.key===plan.key} onClick={()=>setChoice(plan)}/>;
      })}
    </InformationCard>
  </OpeningFrame>;
}

// 保留仍在队列内的座位和角色。移出一端的角色依次填到另一端，切换回来可以还原。
function shiftLine(plan:Plan,options:Plan[],left:number){
  const candidates=options.filter(o=>o.left===left);
  const seats=candidates[0]?.assignments;
  if(!seats)return;
  const moved=plan.assignments.filter(p=>!seats.some(q=>q.seat===p.seat));
  const roles=seats.map(p=>(plan.assignments.find(q=>q.seat===p.seat)??moved.shift())?.role);
  return candidates.find(o=>o.assignments.every((p,i)=>p.role===roles[i]));
}

export function EvilLine({demon,plan,source,busy,select,allowed}:{
  demon:Person;plan:Plan;source?:number;busy?:boolean;select?(seat:number):void;allowed?(seat:number):boolean;
}){
  const players=plan.assignments.slice();
  const left=plan.left??players.filter(p=>p.seat<demon.seat).length;
  players.splice(left,0,demon);
  return <InformationCard label="邪恶阵营座次" className={'round-options opening-line opening-line--'+players.length}>
    {players.map(p=><PlayerRole key={p.seat} person={p} role={p.role} selected={source===p.seat}
      disabled={busy || (allowed && !allowed(p.seat))} onClick={p!==demon && select?()=>select(p.seat):undefined}/>)}
  </InformationCard>;
}

function TyphonDraw({snapshot,review:{demon,puppet,options},busy,confirm}:DrawProps){
  const count=options[0]!.assignments.length;
  const [choice,setChoice]=useState(()=>(options.find(o=>o.left===Math.floor(count/2))??options[0]!).key);
  const [source,select]=useState<number>();
  const plan=options.find(o=>o.key===choice)!;
  const splits=Array.from({length:count-1},(_,index)=>{
    const left=index+1;
    return {id:String(left),label:'左 '+left+'\n右 '+(count-left),disabled:!shiftLine(plan,options,left)};
  });
  function change(next?:Plan){
    if(next){select(undefined);setChoice(next.key);}
  }
  function exchange(a:number,b:number){
    return options.find(o=>o.left===plan.left && o.assignments.every(p=>{
      const from=p.seat===a?b:p.seat===b?a:p.seat;
      return p.role===plan.assignments.find(q=>q.seat===from)?.role;
    }));
  }
  function pick(seat:number){
    if(source===undefined || seat===source)select(source===undefined?seat:undefined);
    else change(exchange(source,seat));
  }
  const prompt=puppet ? '点两名爪牙互换，提线木偶须紧邻恶魔。'
    : count>2 ? '选择两侧人数，点两名爪牙互换。' : '恶魔左右各一名爪牙，点两名爪牙互换。';
  const hint=source===puppetOf(plan)?.seat?'点另一侧邻座互换木偶，再点原位取消。':'已选 '+source+' 号，点另一人互换，原位取消。';
  return <OpeningFrame snapshot={snapshot} actor={demon} className="opening-assignment opening-typhon"
    description={source===undefined?prompt:hint}
    footer={<button type="button" className="button button--primary" disabled={busy||source!==undefined}
      onClick={()=>confirm(plan.key)}>确认分配</button>}>
    {count>2 && plan.left!==undefined && <>
      <RoundOptions label="恶魔两侧的爪牙人数" options={splits} selected={String(plan.left)} disabled={busy}
        onChange={id=>change(shiftLine(plan,options,Number(id)))}/>
      <span className="action-shell__divider" aria-hidden="true"/>
    </>}
    <EvilLine demon={demon} plan={plan} source={source} busy={busy} select={pick}
      allowed={seat=>source===undefined || source===seat || !!exchange(source,seat)}/>
  </OpeningFrame>;
}
