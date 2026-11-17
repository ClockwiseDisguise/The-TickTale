// @vitest-environment jsdom
import { afterEach, expect, it, vi } from 'vitest';
import { act, cleanup, fireEvent, render, screen, within } from '@testing-library/react';
import { DirectTargetAction } from '../../src/features/game/night/DirectTargetAction';
import { ReceivedNightInformation } from '../../src/features/game/night/NightInformation';
import { hostSnapshot, playerSnapshot, targetAction } from '../fixtures/snapshots';
import type { BeginSelection } from '../../src/features/game/selection/types';
import { Clock } from '../../src/features/game/panels/Clock';
import { MyRolePanel } from '../../src/features/game/panels/MyRolePanel';
import { room } from '../fixtures/snapshots';
afterEach(cleanup);
it('removes an invalid target draft, reports the changed range and blocks stale picker completions',()=>{
 let selection:Parameters<BeginSelection>[0]|undefined; const send=vi.fn(()=>true);
 const props={action:{...targetAction('Poisoner'),targetCount:1,targets:['s2']},snapshot:playerSnapshot(),host:false,begin:(value:Parameters<BeginSelection>[0])=>{selection=value;},send,now:0};
 const view=render(<DirectTargetAction {...props}/>);
 fireEvent.click(screen.getByRole('button',{name:'选择一名玩家'}));
 view.rerender(<DirectTargetAction {...props} action={{...props.action,eligiblePlayers:['s3']}}/>);
 expect(screen.getByRole('status').textContent).toMatch(/可选范围已更新/);
 expect(screen.queryByText('2号 · 玩家2')).toBeNull();
 act(()=>selection!.complete(['s2']));
 expect(send).not.toHaveBeenCalled();
});
it('blocks duplicate submissions before a fresh snapshot',()=>{
 let selection:Parameters<BeginSelection>[0]|undefined; const send=vi.fn(()=>true);
 render(<DirectTargetAction action={{...targetAction('Poisoner'),targetCount:1}} snapshot={playerSnapshot()} host={false} begin={value=>{selection=value;}} send={send} now={0}/>);
 fireEvent.click(screen.getByRole('button',{name:'选择一名玩家'}));
 act(()=>selection!.complete(['s2']));
 expect(send).not.toHaveBeenCalled();
 const submit = screen.getByRole('button', { name: '提交选择' });
 fireEvent.click(submit);fireEvent.click(submit);
 expect(send).toHaveBeenCalledTimes(1);
 expect(screen.getByRole('region',{name:'已提交选择'}).textContent).toContain('玩家2');
 expect(screen.queryByRole('button',{name:'提交选择'})).toBeNull();
});
it.each(['Soldier','Saint','Baron','Recluse','Mayor','Scarletwoman','Virgin','Slayer'])('%s gives role-aware idle feedback without promising a night turn',roleId=>{
 render(<MyRolePanel room={{...room,viewer:'player'}} snapshot={playerSnapshot({myRole:{roleId,faction:'good'}})} send={()=>true} begin={()=>{}} now={0}/>);
 expect(screen.queryByText('轮到你时，技能操作会在这里开启。')).toBeNull();
 expect(screen.getByRole('heading',{name:'技能操作'}).parentElement!.textContent).not.toMatch(/夜深了，请等待/);
});
it('offers a death-triggered day choice and shows the delegated handoff after timeout',()=>{
 const base=targetAction('Moonchild');
 const action={...base,targetCount:1,eligiblePlayers:['s2'],decision:{...base.decision!,prompt:'月之子：公开选择一名存活玩家',min:1,max:1,candidates:[2]}};
 const day={phase:'day' as const,dayStage:'execution' as const,myRole:{roleId:'Moonchild',faction:'good' as const},myAction:action};
 const props={room:{...room,viewer:'player' as const},snapshot:playerSnapshot(day),send:()=>true,begin:()=>{},now:0};
 const view=render(<MyRolePanel {...props}/>);
 expect(screen.getByRole('button',{name:'选择一名玩家'})).toBeTruthy();
 expect(screen.queryByText('夜晚技能将在轮到你的行动时开启。')).toBeNull();
 view.rerender(<MyRolePanel {...props} snapshot={playerSnapshot({...day,myAction:{...action,status:'delegated',canAnswer:false}})}/>);
 expect(screen.getByText('行动已超时，由说书人托管选择。')).toBeTruthy();
});
it('shows submitted server targets and roles once while waiting and keeps them in history after daybreak',()=>{
 const current={...targetAction('Monk'),stage:'complete' as const,status:'active' as const,round:1,targets:['s2'],roleTargets:['Chef'],canAnswer:false,result:'选择已记录，等待处理。'};
 const seats=playerSnapshot().seats.map(seat=>({...seat,revealedRole:'Imp'}));
 const snapshot=playerSnapshot({seats,myAction:current,actionHistory:[current]});
 const props={room:{...room,viewer:'player' as const},snapshot,send:()=>true,begin:()=>{},now:0};
 const view=render(<MyRolePanel {...props}/>);
 const card=screen.getByRole('region',{name:'已提交选择'});
 const [player,role]=within(card).getAllByRole('listitem');
 expect(player!.textContent).toContain('玩家2');
 expect(player!.querySelector('.seat-avatar-default')).toBeTruthy();
 expect(player!.querySelector('.role-icon')).toBeNull();
 expect(role!.textContent).toContain('厨师');
 expect(screen.getByRole('status').textContent).toBe('选择已记录，等待处理。');
 expect(screen.queryByText(/保护成功/)).toBeNull();
 view.rerender(<MyRolePanel {...props} snapshot={{...snapshot,phase:'day'}}/>);
 expect(screen.getByText(/第 1 夜 · 僧侣/)).toBeTruthy();
 expect(within(screen.getByRole('region',{name:'已提交选择'})).getAllByRole('listitem')).toHaveLength(2);
});
it('retains earlier choices under their original source when the known role changes',()=>{
 render(<MyRolePanel room={{...room,viewer:'player'}} snapshot={playerSnapshot({round:2,myRole:{roleId:'Imp',faction:'evil'},actionHistory:[{...targetAction('Monk'),round:1,stage:'complete',status:'done',targets:['s2'],canAnswer:false}]})} send={()=>true} begin={()=>{}} now={0}/>);
 expect(screen.getByText('第 1 夜 · 僧侣')).toBeTruthy();
 expect(within(screen.getByRole('region',{name:'已提交选择'})).getByText('玩家2')).toBeTruthy();
});
it('acknowledges received first-night information instead of promising another turn',()=>{
 render(<MyRolePanel room={{...room,viewer:'player'}} snapshot={playerSnapshot({myRole:{roleId:'Chef',faction:'good'},nightInformation:[{id:'chef-zero',channel:'ability',messageType:'evilNeighborPairs',round:1,sourceRoleId:'Chef',value:0,playerIds:[],text:'0'}]})} send={()=>true} begin={()=>{}} now={0}/>);
 expect(screen.getByRole('heading',{name:'技能操作'}).parentElement!.textContent).toContain('本夜信息已送达');
});
it('clock describes lost connection without claiming the game paused',()=>{
 render(<Clock deadline={9000} now={1000} disconnected label="本次行动剩余"/>);
 expect(screen.queryByText('已暂停')).toBeNull();expect(screen.getByText(/连接中断/)).toBeTruthy();
});
it.each(['Monk','Butler','Poisoner'])('%s submits only the supplied target after explicit confirmation', roleId=>{
 let selection:Parameters<BeginSelection>[0]|undefined;const send=vi.fn(()=>true);const action={...targetAction(roleId),targetCount:1,eligiblePlayers:['s2']};
 render(<DirectTargetAction action={action} snapshot={playerSnapshot()} host={false} begin={value=>{selection=value;}} send={send} now={0}/>);
 fireEvent.click(screen.getByRole('button',{name:'选择一名玩家'}));expect(selection?.eligible).toEqual(['s2']);expect(send).not.toHaveBeenCalled();act(()=>selection!.complete(['s2']));expect(send).not.toHaveBeenCalled();fireEvent.click(screen.getByRole('button',{name:'提交选择'}));expect(send).toHaveBeenCalledExactlyOnceWith({type:'submitAction',actionId:action.id,ids:['s2'],roleIds:[]},'选择已提交');
});
it('retains a permitted target draft across unrelated snapshots',()=>{let selection:Parameters<BeginSelection>[0]|undefined;const action={...targetAction('Poisoner'),targetCount:1};const props={action,host:true,begin:(value:Parameters<BeginSelection>[0])=>{selection=value;},send:vi.fn(()=>true),now:0};const view=render(<DirectTargetAction {...props} snapshot={hostSnapshot()}/>);fireEvent.click(screen.getByRole('button',{name:'选择一名玩家'}));act(()=>selection!.complete(['s2']));view.rerender(<DirectTargetAction {...props} snapshot={hostSnapshot({journal:[]})}/>);expect(screen.getByText('2号 · 玩家2')).toBeTruthy();});
it('renders supplied private recognition and three bluff tokens',()=>{render(<ReceivedNightInformation seats={hostSnapshot().seats} information={[{id:'receipt',channel:'setup',messageType:'evilRecognition',sourceRoleId:'Imp',sourceLabel:'邪恶互认',round:1,playerIds:['s6'],roleIds:['Washerwoman','Librarian','Empath'],text:'爪牙：6号。'}]}/>);expect(screen.getByText(/邪恶互认/)).toBeTruthy();expect(screen.getByText('爪牙：6号。')).toBeTruthy();expect(document.querySelectorAll('.information-token .role-icon').length).toBeGreaterThanOrEqual(3);});
