// @vitest-environment jsdom
import type { BeginSelection } from '../../src/features/game/selection/types';
import { afterEach, expect, it, vi } from 'vitest';
import { act, cleanup, fireEvent, render, screen, within } from '@testing-library/react';
import type { DecisionDto } from '@ticktale/protocol';
import { ActionCard } from '../../src/features/game/night/ActionCard';
import { hostSnapshot, pairAction, targetAction } from '../fixtures/snapshots';
import { ToastViewport } from '../../src/shared/ui/ToastViewport';
import { clearToasts } from '../../src/shared/ui/useToast';
afterEach(() => { cleanup(); clearToasts(); });
function open(patch: Partial<DecisionDto>) {
 const decision: DecisionDto={...targetAction().decision!,kind:'storyteller',ownerSeat:undefined,...patch};
 const item={...targetAction(),decision};const send=vi.fn(()=>true);let request:Parameters<BeginSelection>[0]|undefined;
 render(<ActionCard action={item} snapshot={hostSnapshot()} host begin={value=>{request=value;}} send={send} now={0}/>);return {send,item,selection:()=>request};
}
it('Investigator exposes server-authorized no-minions even when no pairs exist',()=>{
 const item={...pairAction(),roleId:'Investigator',informationChoice:{players:[null,null] as [null,null],roleId:null,eligiblePlayers:[[],[]] as [string[],string[]],eligiblePairs:[],eligibleRoles:[],ready:false,allowNone:true}};
 const send=vi.fn(()=>true);render(<ActionCard action={item} snapshot={hostSnapshot()} host begin={()=>{}} send={send} now={0}/>);
 const none=screen.getByRole('button',{name:'没有爪牙在场'});expect((none as HTMLButtonElement).disabled).toBe(false);fireEvent.click(none);
 expect(send).toHaveBeenCalledWith({type:'selectInformation',actionId:item.id,key:'none',yes:true});expect(screen.queryByRole('textbox')).toBeNull();
});
it('bounded impaired Empath uses legal counts including zero',()=>{
 const value={type:'evilNeighborCount',count:0};const {send,item}=open({type:'information',information:{type:'information',shape:'number',field:'count',min:0,max:2,editable:true,targets:[],value}});
 expect(screen.getByText('真实结果：0')).toBeTruthy();
 const submit=screen.getByRole('button',{name:'发送信息'});expect((submit as HTMLButtonElement).disabled).toBe(true);
 const counts = ['0','1','2'].map(name => screen.getByRole('button',{name}));
 expect(counts.every(button => button.closest('.information-card'))).toBe(true);
 fireEvent.click(counts[0]!);expect(counts[0]!.getAttribute('aria-pressed')).toBe('true');expect(send).not.toHaveBeenCalled();fireEvent.click(submit);expect(send).toHaveBeenCalledWith({type:'answer',actionId:item.id,answer:value});expect(screen.queryByRole('textbox')).toBeNull();
});
it('healthy false information keeps both options visible and previews the fixed players and result',()=>{
 const value={type:'demonAmongTwo',players:[{seat:2,alive:true},{seat:3,alive:true}],yes:false};const {send,item}=open({type:'information',information:{type:'information',shape:'boolean',field:'yes',editable:false,targets:[2,3],value}});
 expect(screen.getByRole('button',{name:'否'}).getAttribute('aria-pressed')).toBe('true');
 expect((screen.getByRole('button',{name:'是'}) as HTMLButtonElement).disabled).toBe(true);
 const preview=screen.getByRole('region',{name:'待发送的信息'});
 expect(within(preview).getAllByRole('listitem')).toHaveLength(3);
 expect(within(preview).getByText('玩家2')).toBeTruthy();
 expect(within(preview).getByText('玩家3')).toBeTruthy();
 expect(within(preview).getByText('否')).toBeTruthy();
 expect(screen.queryByText(/^本次目标/)).toBeNull();
 expect(send).not.toHaveBeenCalled();fireEvent.click(screen.getByRole('button',{name:'发送信息'}));expect(send).toHaveBeenCalledWith({type:'answer',actionId:item.id,answer:value});
});

it('lets an impaired Fortune Teller switch the boolean result before sending it', () => {
  const value = { type:'demonAmongTwo', players:[{seat:2}, {seat:3}], yes:true };
  const { item, send } = open({ type:'information', information:{ type:'information', shape:'boolean', field:'yes', editable:true, targets:[2,3], value } });
  const yes = screen.getByRole('button', { name:'是' });
  const no = screen.getByRole('button', { name:'否' });
  expect(no.closest('.information-card')).toBe(yes.closest('.information-card'));
  const preview = screen.getByRole('region', { name:'待发送的信息' });
  expect(within(preview).getByText('待选择')).toBeTruthy();
  expect(yes.closest('.information-card')).not.toBe(preview);
  fireEvent.click(yes);
  expect(within(preview).getByText('是')).toBeTruthy();
  fireEvent.click(no);
  expect(within(preview).getByText('否')).toBeTruthy();
  expect(within(preview).queryByText('是')).toBeNull();
  expect(yes.getAttribute('aria-pressed')).toBe('false');
  expect(no.getAttribute('aria-pressed')).toBe('true');
  expect(send).not.toHaveBeenCalled();
  fireEvent.click(screen.getByRole('button', {name:'发送信息'}));
  expect(send).toHaveBeenCalledExactlyOnceWith({ type:'answer', actionId:item.id, answer:{...value,yes:false} });
});

it('keeps all Empath counts visible, disables excluded values and updates the preview without sending', () => {
  const value = { type:'evilNeighborCount', count:1 };
  const { item, send } = open({ type:'information', information:{ type:'information', shape:'number', field:'count', min:0, max:1, editable:true, targets:[], value } });
  const two = screen.getByRole('button', { name:'2' }) as HTMLButtonElement;
  expect(two.disabled).toBe(true);
  const preview = screen.getByRole('region', { name:'待发送的信息' });
  fireEvent.click(screen.getByRole('button', { name:'0' }));
  expect(within(preview).getByText('0')).toBeTruthy();
  fireEvent.click(two);
  expect(within(preview).getByText('0')).toBeTruthy();
  expect(send).not.toHaveBeenCalled();
  fireEvent.click(screen.getByRole('button', {name:'发送信息'}));
  expect(send).toHaveBeenCalledExactlyOnceWith({ type:'answer', actionId:item.id, answer:{...value,count:0} });
});

it('shows the healthy queried role as a read-only selected character', () => {
  const value = { type:'playerRole', player:{seat:2}, role:'empath' };
  const { item, send } = open({ type:'information', information:{ type:'information', shape:'role', field:'role', editable:false, roles:['empath','imp'], targets:[2], value } });
  const role = screen.getByRole('button', { name:'共情者', pressed:true }) as HTMLButtonElement;
  expect(role.disabled).toBe(true);
  expect(role.querySelector('img')?.getAttribute('src')).toBe('/char-avatar/Empath.webp');
  expect(send).not.toHaveBeenCalled();
  fireEvent.click(screen.getByRole('button', {name:'发送信息'}));
  expect(send).toHaveBeenCalledExactlyOnceWith({ type:'answer', actionId:item.id, answer:value });
});
it('rejects an open role picker result when the server revokes the role',()=>{
 render(<ToastViewport />);
 const value={type:'playerRole',player:{seat:2,alive:true},role:'empath'};
 const decision={...targetAction().decision!,kind:'storyteller' as const,ownerSeat:undefined,type:'information' as const,information:{type:'information' as const,shape:'role' as const,field:'role' as const,editable:true,targets:[2],roles:['empath','imp'],value}};
 const item={...targetAction(),decision};let request:Parameters<BeginSelection>[0]|undefined;const send=vi.fn(()=>true);
 const props={action:item,snapshot:hostSnapshot(),host:true,begin:(value:Parameters<BeginSelection>[0])=>{request=value;},send,now:0};
 const view=render(<ActionCard {...props}/>);fireEvent.click(screen.getByRole('button',{name:/选择告知角色/}));act(()=>request!.complete(['Imp']));
 view.rerender(<ActionCard {...props} action={{...item,decision:{...decision,information:{...decision.information,roles:['empath']}}}}/>);
 act(()=>request!.complete(['Imp']));
 expect(screen.getByRole('status').textContent).toMatch(/可选范围已更新/);
 expect(screen.getByRole('button',{name:'选择告知角色',description:/共情者/})).toBeTruthy();
 expect((screen.getByRole('button',{name:'发送信息'}) as HTMLButtonElement).disabled).toBe(false);expect(send).not.toHaveBeenCalled();
});
it('registration chooses only authorized roles in the left script and sends the exact alternative on final confirmation',()=>{
 const allowed=[{role:'imp',team:'demon' as const},{role:'empath',team:'townsfolk' as const}];const {send,item,selection}=open({type:'registerPlayer',registration:{player:2,allowed}});
 expect(screen.getByText('本次查询：2号 玩家2')).toBeTruthy();
 expect(screen.queryByRole('button',{name:'小恶魔 · 恶魔'})).toBeNull();
 fireEvent.click(screen.getByRole('button',{name:/选择登记角色/}));
 expect(selection()).toMatchObject({kind:'roles',count:1,eligible:['Imp','Empath']});
 act(()=>selection()!.complete(['Imp']));
 expect(send).not.toHaveBeenCalled();fireEvent.click(screen.getByRole('button',{name:'确认登记'}));
 expect(send).toHaveBeenCalledWith({type:'answer',actionId:item.id,answer:allowed[0]});expect(screen.queryByRole('textbox')).toBeNull();
});

it('requires a fresh registration choice if multiple roles return after permission was revoked', () => {
  const allowed = [{ role:'imp', team:'demon' as const }, { role:'empath', team:'townsfolk' as const }];
  const item = { ...targetAction(), decision: { ...targetAction().decision!, type:'registerPlayer' as const, registration:{ player:2, allowed } } };
  let request: Parameters<BeginSelection>[0] | undefined;
  const send = vi.fn(() => true);
  const props = { action:item, snapshot:hostSnapshot(), host:true, begin:(value:Parameters<BeginSelection>[0]) => { request = value; }, send, now:0 };
  const view = render(<ActionCard {...props} />);
  fireEvent.click(screen.getByRole('button', { name:'选择登记角色' }));
  act(() => request!.complete(['Imp']));
  view.rerender(<ActionCard {...props} action={{ ...item, canAnswer:false }} />);
  view.rerender(<ActionCard {...props} />);
  expect((screen.getByRole('button', {name:'确认登记'}) as HTMLButtonElement).disabled).toBe(true);
  expect(send).not.toHaveBeenCalled();
});
it('confirmation describes protection without promising death and sends exact acknowledgment',()=>{
 const {send,item}=open({type:'confirmation',reference:{action:'kill',targets:[2],impaired:false,protected:true,outcome:'passive-protection-only'}});
 expect(screen.getByText('当前存在保护效果，本次死亡将被阻止。')).toBeTruthy();expect(screen.getByText(/后续替死/)).toBeTruthy();fireEvent.click(screen.getByRole('button',{name:'确认行动'}));expect(send).toHaveBeenCalledWith({type:'answer',actionId:item.id,answer:{confirmed:true}});expect(screen.queryByRole('textbox')).toBeNull();
});

it('previews confirmation targets with shared player tokens and keeps revealed roles out of the preview', () => {
  const item = { ...targetAction(), roleId: 'Pukka', decision: { ...targetAction().decision!, kind: 'storyteller' as const,
    type: 'confirmation' as const, reference: { action: 'poison', targets: [2, 7], impaired: false, protected: false } } };
  const snapshot = hostSnapshot();
  snapshot.seats[1] = { ...snapshot.seats[1]!, revealedRole: 'Imp' };
  const send = vi.fn(() => true);
  render(<ActionCard action={item} snapshot={snapshot} host begin={() => {}} send={send} now={0} />);
  const targets = screen.getByRole('region', { name: '行动目标' });
  expect(within(targets).getAllByRole('listitem')).toHaveLength(2);
  expect(within(targets).getByText('玩家2')).toBeTruthy();
  expect(within(targets).getByText('玩家7')).toBeTruthy();
  expect(targets.querySelectorAll('.information-token')).toHaveLength(2);
  expect(targets.querySelector('img[src*="char-avatar"]')).toBeNull();
  expect(screen.getAllByRole('definition').map(item => item.textContent)).toContain('施加中毒');
  expect(screen.getByText('能力当前有效')).toBeTruthy();
  expect(send).not.toHaveBeenCalled();
  fireEvent.click(screen.getByRole('button', { name: '确认行动' }));
  expect(send).toHaveBeenCalledExactlyOnceWith({ type: 'answer', actionId: item.id, answer: { confirmed: true } });
});

it('preserves a confirmation target whose seat profile is unavailable', () => {
  open({ type: 'confirmation', reference: { action: 'kill', targets: [19], impaired: true, protected: false } });
  const targets = screen.getByRole('region', { name: '行动目标' });
  expect(within(targets).getByText('19号')).toBeTruthy();
  expect(screen.getByText('处于醉酒、中毒或伪装状态，本次不产生实际效果')).toBeTruthy();
  expect(screen.getByText(/后续替死/)).toBeTruthy();
});

it('waits for the ruling when the chosen role has multiple permitted registrations', () => {
  const allowed = [
    { role: 'imp', team: 'demon' as const, alignment: 'evil' as const },
    { role: 'imp', team: 'demon' as const, alignment: 'good' as const },
    { role: 'empath', team: 'townsfolk' as const },
  ];
  const { send, item, selection } = open({ type: 'registerPlayer', registration: { player: 2, allowed } });
  fireEvent.click(screen.getByRole('button', { name: '选择登记角色' }));
  act(() => selection()!.complete(['Imp']));
  fireEvent.click(screen.getByRole('button', { name: /小恶魔.*善良/ }));
  expect(send).not.toHaveBeenCalled();
  fireEvent.click(screen.getByRole('button', { name: '确认登记' }));
  expect(send).toHaveBeenCalledExactlyOnceWith({ type: 'answer', actionId: item.id, answer: allowed[1] });
});
it('Mayor can explicitly choose no redirect without selecting a target',()=>{
 const {send,item,selection}=open({type:'choosePlayer',min:0,max:1,candidates:[2]});fireEvent.click(screen.getByRole('button',{name:'选择 1 名玩家'}));
 const confirm = screen.getByRole('button',{name:'确认选择'}) as HTMLButtonElement;
 expect(confirm.disabled).toBe(false);expect(selection()).toMatchObject({min:0,count:1});
 act(()=>selection()!.complete([]));expect(screen.getByRole('status').textContent).toContain('不指定玩家');
 expect(send).not.toHaveBeenCalled();fireEvent.click(confirm);expect(send).toHaveBeenCalledWith({type:'submitAction',actionId:item.id,ids:[]});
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
 expect(screen.queryByText(/被提名者真实角色/)).toBeNull();
 expect(screen.queryByText(/真实剩余次数/)).toBeNull();
});

it.each([
 { title: '猎手公开声明', reference: { ability: 'slayer', role: 'mayor', alive: false, remaining: 0, target: 2 } },
 { title: '确认提名', reference: { action: 'accept-nomination', nomineeRole: 'mayor', alive: true, targets: [1, 2] } },
] as { title: string; reference: NonNullable<DecisionDto['reference']> }[])('keeps unrelated Mayor details out of $title', ({ title, reference }) => {
 const item = targetAction('Mayor');
 item.decision = { ...item.decision!, kind: 'storyteller', ownerSeat: undefined, roleId: 'mayor', type: 'confirmation', reference };
 const { container } = render(<ActionCard action={item} snapshot={hostSnapshot()} host begin={() => {}} send={() => true} now={0} />);
 expect(screen.getByRole('heading', { name: title })).toBeTruthy();
 expect(container.textContent).not.toMatch(/镇长|mayor|Mayor/);
});

it('confirms and announces a triggered Mayor victory', () => {
 const { send, item } = open({ type: 'confirmation', reference: { action: 'mayor-victory', winner: 'good', targets: [1] } });
 fireEvent.click(screen.getByRole('button', { name: '确认并宣布游戏胜利' }));
 expect(send).toHaveBeenCalledWith({ type: 'answer', actionId: item.id, answer: { confirmed: true } });
});

it('impaired role information edits only the role while retaining the fixed queried player',()=>{
 const value={type:'playerRole',player:{seat:2,alive:true},role:'empath'};const {send,item,selection}=open({type:'information',information:{type:'information',shape:'role',field:'role',editable:true,targets:[2],roles:['empath','imp'],value}});
 expect(screen.getByText('本次目标：2号 玩家2')).toBeTruthy();
 expect(screen.queryByRole('button',{name:'小恶魔'})).toBeNull();
 fireEvent.click(screen.getByRole('button',{name:/选择告知角色/}));
 expect(selection()).toMatchObject({kind:'roles',count:1,eligible:['Empath','Imp']});
 act(()=>selection()!.complete(['Imp']));
 expect(send).not.toHaveBeenCalled();fireEvent.click(screen.getByRole('button',{name:'发送信息'}));
 expect(send).toHaveBeenCalledWith({type:'answer',actionId:item.id,answer:{...value,role:'imp'}});expect(screen.queryByRole('textbox')).toBeNull();
});

it('alignment-only registration retains right-panel alternatives without choosing the fixed role',()=>{
 const allowed=[{role:'imp',team:'demon' as const,alignment:'evil' as const},{role:'imp',team:'demon' as const,alignment:'good' as const}];const {send,item,selection}=open({type:'registerPlayer',registration:{player:2,allowed}});
 expect(screen.queryByRole('button',{name:/选择登记角色/})).toBeNull();fireEvent.click(screen.getByRole('button',{name:'善良'}));
 expect(selection()).toBeUndefined();expect(send).toHaveBeenCalledWith({type:'answer',actionId:item.id,answer:allowed[1]});
});

it('a single authorized registration role is already selected while the script picker stays available',()=>{
 const allowed=[{role:'imp',team:'demon' as const}];const {send,item,selection}=open({type:'registerPlayer',registration:{player:2,allowed}});
 expect(screen.getByRole('button',{name:'选择登记角色',description:/小恶魔/})).toBeTruthy();expect(selection()).toBeUndefined();
 expect(send).not.toHaveBeenCalled();fireEvent.click(screen.getByRole('button',{name:'确认登记'}));expect(send).toHaveBeenCalledWith({type:'answer',actionId:item.id,answer:allowed[0]});
});
