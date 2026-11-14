// @vitest-environment jsdom
import type { BeginSelection } from '../../src/features/game/selection/types';
import { afterEach, expect, it, vi } from 'vitest';
import { act, cleanup, fireEvent, render, screen } from '@testing-library/react';
import type { DecisionDto } from '@ticktale/protocol';
import { ActionCard } from '../../src/features/game/night/ActionCard';
import { hostSnapshot, pairAction, targetAction } from '../fixtures/snapshots';
afterEach(cleanup);
function open(patch: Partial<DecisionDto>) {
 const decision: DecisionDto={...targetAction().decision!,kind:'storyteller',ownerSeat:undefined,...patch};
 const item={...targetAction(),decision};const send=vi.fn(()=>true);let request:Parameters<BeginSelection>[0]|undefined;
 render(<ActionCard action={item} snapshot={hostSnapshot()} host begin={value=>{request=value;}} send={send} now={0}/>);return {send,item,selection:()=>request};
}
it('Investigator exposes server-authorized no-minions even when no pairs exist',()=>{
 const item={...pairAction(),roleId:'Investigator',informationChoice:{players:[null,null] as [null,null],roleId:null,eligiblePlayers:[[],[]] as [string[],string[]],eligibleRoles:[],ready:false,allowNone:true}};
 const send=vi.fn(()=>true);render(<ActionCard action={item} snapshot={hostSnapshot()} host begin={()=>{}} send={send} now={0}/>);
 const none=screen.getByRole('button',{name:'没有爪牙在场'});expect((none as HTMLButtonElement).disabled).toBe(false);fireEvent.click(none);
 expect(send).toHaveBeenCalledWith({type:'selectInformation',actionId:item.id,key:'none',yes:true});expect(screen.queryByRole('textbox')).toBeNull();
});
it('bounded impaired Empath uses legal counts including zero',()=>{
 const value={type:'evilNeighborCount',count:0};const {send,item}=open({type:'information',information:{type:'information',shape:'number',field:'count',min:0,max:2,editable:true,targets:[],value}});
 expect(screen.getByText('真实结果：0')).toBeTruthy();
 const submit=screen.getByRole('button',{name:'发送信息'});expect((submit as HTMLButtonElement).disabled).toBe(true);
 fireEvent.click(screen.getByRole('button',{name:'0'}));fireEvent.click(submit);expect(send).toHaveBeenCalledWith({type:'answer',actionId:item.id,answer:value});expect(screen.queryByRole('textbox')).toBeNull();
});
it('healthy false information requires explicit send with no editing controls',()=>{
 const value={type:'demonAmongTwo',players:[{seat:2,alive:true},{seat:3,alive:true}],yes:false};const {send,item}=open({type:'information',information:{type:'information',shape:'boolean',field:'yes',editable:false,targets:[2,3],value}});
 expect(screen.getByText('否')).toBeTruthy();expect(screen.queryByRole('button',{name:'是'})).toBeNull();expect(send).not.toHaveBeenCalled();fireEvent.click(screen.getByRole('button',{name:'发送信息'}));expect(send).toHaveBeenCalledWith({type:'answer',actionId:item.id,answer:value});
});
it('revalidates an editable role draft when server roles change for the same decision',()=>{
 const value={type:'playerRole',player:{seat:2,alive:true},role:'empath'};
 const decision={...targetAction().decision!,kind:'storyteller' as const,ownerSeat:undefined,type:'information' as const,information:{type:'information' as const,shape:'role' as const,field:'role' as const,editable:true,targets:[2],roles:['empath','imp'],value}};
 const item={...targetAction(),decision};let request:Parameters<BeginSelection>[0]|undefined;const send=vi.fn(()=>true);
 const props={action:item,snapshot:hostSnapshot(),host:true,begin:(value:Parameters<BeginSelection>[0])=>{request=value;},send,now:0};
 const view=render(<ActionCard {...props}/>);fireEvent.click(screen.getByRole('button',{name:/选择告知角色/}));act(()=>request!.complete(['Imp']));
 view.rerender(<ActionCard {...props} action={{...item,decision:{...decision,information:{...decision.information,roles:['empath']}}}}/>);
 expect(screen.getByRole('status').textContent).toMatch(/可选范围已更新/);fireEvent.click(screen.getByRole('button',{name:'发送信息'}));expect(send).not.toHaveBeenCalled();
});
it('registration chooses only authorized roles in the left script and confirms the exact alternative on the right',()=>{
 const allowed=[{role:'imp',team:'demon' as const},{role:'empath',team:'townsfolk' as const}];const {send,item,selection}=open({type:'registerPlayer',registration:{player:2,allowed}});
 expect(screen.getByText('本次查询：2号 · 玩家2')).toBeTruthy();
 expect(screen.queryByRole('button',{name:'小恶魔 · 恶魔'})).toBeNull();
 fireEvent.click(screen.getByRole('button',{name:/选择登记角色/}));
 expect(selection()).toMatchObject({kind:'roles',count:1,eligible:['Imp','Empath']});
 act(()=>selection()!.complete(['Imp']));expect(send).not.toHaveBeenCalled();
 fireEvent.click(screen.getByRole('button',{name:'确认登记'}));
 expect(send).toHaveBeenCalledWith({type:'answer',actionId:item.id,answer:allowed[0]});expect(screen.queryByRole('textbox')).toBeNull();
});
it('confirmation describes protection without promising death and sends exact acknowledgment',()=>{
 const {send,item}=open({type:'confirmation',reference:{action:'kill',targets:[2],impaired:false,protected:true,outcome:'passive-protection-only'}});
 expect(screen.getByText('当前被动保护会阻止本次死亡。')).toBeTruthy();expect(screen.getByText(/后续替死/)).toBeTruthy();fireEvent.click(screen.getByRole('button',{name:'确认行动'}));expect(send).toHaveBeenCalledWith({type:'answer',actionId:item.id,answer:{confirmed:true}});expect(screen.queryByRole('textbox')).toBeNull();
});
it('Mayor can explicitly choose no redirect without selecting a target',()=>{
 const {send,item}=open({type:'choosePlayer',min:0,max:1,candidates:[2]});fireEvent.click(screen.getByRole('button',{name:'不替死'}));expect(send).toHaveBeenCalledWith({type:'submitAction',actionId:item.id,ids:[]});
});
it.each([
 {remaining:1,alive:true,drunk:false,poisoned:false},
 {remaining:0,alive:true,drunk:false,poisoned:false},
 {remaining:1,alive:false,drunk:false,poisoned:false},
 {remaining:1,alive:true,drunk:false,poisoned:true},
])('shows the server-provided Virgin uses in the private acceptance preview: %j',state=>{
 open({type:'confirmation',reference:{action:'accept-nomination',targets:[1,2],nomineeRole:'virgin',...state}});
 expect(screen.getByText(/被提名者真实角色/).textContent).toContain(`真实剩余次数：${state.remaining}`);
});
it('does not present the generic preview remaining field as a Virgin ability for another actual role',()=>{
 open({type:'confirmation',reference:{action:'accept-nomination',targets:[1,2],nomineeRole:'drunk',remaining:1,alive:true,drunk:true,poisoned:false}});
 expect(screen.getByText(/被提名者真实角色/).textContent).not.toContain('真实剩余次数');
});

it('impaired role information edits only the role while retaining the fixed queried player',()=>{
 const value={type:'playerRole',player:{seat:2,alive:true},role:'empath'};const {send,item,selection}=open({type:'information',information:{type:'information',shape:'role',field:'role',editable:true,targets:[2],roles:['empath','imp'],value}});
 expect(screen.getByText('本次目标：2号 · 玩家2')).toBeTruthy();
 expect(screen.queryByRole('button',{name:'小恶魔'})).toBeNull();
 fireEvent.click(screen.getByRole('button',{name:/选择告知角色/}));
 expect(selection()).toMatchObject({kind:'roles',count:1,eligible:['Empath','Imp']});
 act(()=>selection()!.complete(['Imp']));expect(send).not.toHaveBeenCalled();
 fireEvent.click(screen.getByRole('button',{name:'发送信息'}));
 expect(send).toHaveBeenCalledWith({type:'answer',actionId:item.id,answer:{...value,role:'imp'}});expect(screen.queryByRole('textbox')).toBeNull();
});

it('alignment-only registration retains right-panel alternatives without choosing the fixed role',()=>{
 const allowed=[{role:'imp',team:'demon' as const,alignment:'evil' as const},{role:'imp',team:'demon' as const,alignment:'good' as const}];const {send,item,selection}=open({type:'registerPlayer',registration:{player:2,allowed}});
 expect(screen.queryByRole('button',{name:/选择登记角色/})).toBeNull();fireEvent.click(screen.getByRole('button',{name:'善良'}));
 expect(selection()).toBeUndefined();expect(send).toHaveBeenCalledWith({type:'answer',actionId:item.id,answer:allowed[1]});
});

it('a single authorized registration role still uses the script picker before confirmation',()=>{
 const allowed=[{role:'imp',team:'demon' as const}];const {send,item,selection}=open({type:'registerPlayer',registration:{player:2,allowed}});
 fireEvent.click(screen.getByRole('button',{name:/选择登记角色/}));expect(selection()).toMatchObject({kind:'roles',count:1,eligible:['Imp']});
 act(()=>selection()!.complete(['Imp']));expect(send).not.toHaveBeenCalled();fireEvent.click(screen.getByRole('button',{name:'确认登记'}));expect(send).toHaveBeenCalledWith({type:'answer',actionId:item.id,answer:allowed[0]});
});
