import { ChevronRight } from 'lucide-react';
import { notify } from '../../../shared/ui/useToast';
import { roomRoleById } from '../../../shared/roles/roomCatalog';
import type { RoomSnapshot } from '../../game/model';
import { ChoiceResultCard, InformationContent } from '../../game/night/NightInformation';
import type { LiveControls } from './context';
import { useLive } from './context';
import { AfterDraw, EvilLine, OpeningFrame } from './AfterDraw';
import { LiveUndo } from './LiveUndo';
import { ShowInformation } from './ShowInformation';

export type Notice = {id:string;kind:'openingNotice';role:string;seat:number};
export function openingNotices(live?:LiveControls):Notice[] {
  const selected=live?.opening?.options.find(o=>o.key===live.openingChoice);
  if(!selected)return [];
  const recipients=selected.assignments.filter(a=>a.role!=='marionette').sort((a,b)=>a.seat-b.seat);
  return recipients.map(p=>({id:'opening-'+p.seat,kind:'openingNotice',seat:p.seat,role:p.role}));
}
export function OpeningSequence({snapshot}:{snapshot:RoomSnapshot}){
  const live=useLive()!;
  const review=live.opening;
  if(!review)return null;
  if(live.returned)return <AfterDraw snapshot={snapshot} review={review} busy={live.busy} confirm={live.confirmOpening}/>;
  const notices=openingNotices(live);
  const current=notices.find(n=>!live.informed.includes(n.seat));
  if(current && live.openingPending)return <OpeningNotice snapshot={snapshot} key={current.id} notice={current}/>;
  const chosen=review.options.find(o=>o.key===live.openingChoice);
  const undo=live.history?.find(s=>s.step===-2);
  return <OpeningFrame snapshot={snapshot} actor={review.demon} className="opening-done"
    description={notices.length?'已确认爪牙分配并告知真实身份。':'已确认提线木偶，玩家保留原牌面。'}
    footer={live.openingPending?<button className="button button--primary" disabled={live.busy}
      onClick={()=>void live.act(0,'game.command',{command:{type:'enterNight'}}).catch(()=>notify('未能入夜，请重试。','error'))}>继续夜晚行动</button>
      :undo?<LiveUndo target={undo}/>:null}>
    {chosen && review.demon.role==='lordoftyphon'?<EvilLine plan={chosen} demon={review.demon}/>:
      <ChoiceResultCard seats={snapshot.seats} roleIds={[]} playerIds={chosen?.assignments.map(p=>String(p.seat))??[]}
        playerLabels={chosen?.assignments.map(p=>roomRoleById(p.role)?.name??p.role)}/>}
  </OpeningFrame>;
}

function OpeningNotice({notice,snapshot}:{notice:Notice;snapshot:RoomSnapshot}){
  const live=useLive()!;
  const {seat,role}=notice;
  const remaining=openingNotices(live).filter(n=>!live.informed.includes(n.seat));
  async function advance(){
    if(live.busy||remaining[0]?.seat!==seat)return;
    if(remaining.length===1) {
      try {
        await live.act(0,'game.command',{command:{type:'enterNight'}});
        live.focus('decisions');
      } catch(error) { notify(error instanceof Error?error.message:'未能入夜，请重试。','error');return; }
    }
    else await live.markInformed();
  }
  const next=<button type="button" className="live-step-next" disabled={live.busy} aria-label="下一步" onClick={()=>void advance()}>
    下一步<ChevronRight size={15} aria-hidden="true"/></button>;
  return <OpeningFrame snapshot={snapshot} className="opening-notice" actor={notice}
    description={'请唤醒 '+seat+' 号，告知其真实身份和阵营。'}
    footer={<ShowInformation seat={seat} showAbility stepControls={next}/>}>
    <InformationContent seats={snapshot.seats} info={{id:notice.id,channel:'setup',round:1,sourceRoleId:role,
      messageType:'identity',playerIds:[],roleId:role,alignment:'evil',text:''}}/>
  </OpeningFrame>;
}
