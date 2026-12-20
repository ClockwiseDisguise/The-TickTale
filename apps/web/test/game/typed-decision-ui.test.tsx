// @vitest-environment jsdom
import type { BeginSelection } from '../../src/features/game/selection/types';
import { afterEach, expect, it, vi } from 'vitest';
import { act, cleanup, fireEvent, render, screen, within } from '@testing-library/react';
import type { DecisionDto } from '@ticktale/protocol';
import type { GameInformation } from '@ticktale/core';
import { ScriptInfo } from '../../src/features/game/room/ScriptInfo';
import { SeatRing } from '../../src/features/game/seats/SeatRing';
import { ActionCard } from '../../src/features/game/night/ActionCard';
import { hostSnapshot, pairAction, targetAction } from '../fixtures/snapshots';
import { ToastViewport } from '../../src/shared/ui/ToastViewport';
import { clearToasts } from '../../src/shared/ui/useToast';
import { officialCharacters } from '@ticktale/characters';
import { rolePresentation } from '../../src/features/game/actions/rolePresentation';
import { roleById } from '../../src/shared/roles/catalog';
import { journalRoleId } from '../../src/features/game/journal/journalRendering';
afterEach(() => { cleanup(); clearToasts(); vi.unstubAllGlobals(); });
it('action cards explicitly map every registered character to an available role presentation', () => {
 expect(Object.keys(rolePresentation).sort()).toEqual(officialCharacters.map(role=>role.id).sort());
 expect(officialCharacters.every(role=>!!roleById(journalRoleId(role.id)))).toBe(true);
});
function open(patch: Partial<DecisionDto>, roleId = 'Fortuneteller') {
 const base=targetAction(roleId);
 const decision: DecisionDto={...base.decision!,kind:'storyteller',ownerSeat:undefined,...patch};
 const item={...base,decision};const send=vi.fn(()=>true);let request:Parameters<BeginSelection>[0]|undefined;
 render(<ActionCard action={item} snapshot={hostSnapshot()} host begin={value=>{request=value;}} send={send} now={0}/>);return {send,item,selection:()=>request};
}
function openPlan(role: string, messages: GameInformation[], truth: GameInformation, truthCount = 1, reason = 'malady') {
  const options = messages.map((message, index) => ({ id: String(index), message, registrationVariantIds: [] }));
  return open({ type: 'informationPlan', reference: { reason, truth, truthCount },
    informationPlan: { type: 'informationPlan', registrationVariants: [],
      plan: { id: 'plan', revision: 1, actionId: 'action', options, defaultVariantByOption: {} } } }, role);
}

it('marks the Fortune Teller reading without prefilling or changing the selected answer', () => {
  const reading = (yes: boolean): GameInformation => ({ type: 'demonAmongTwo', players: [{ seat: 2 }, { seat: 3 }], yes });
  const { send } = openPlan('Fortuneteller', [reading(false), reading(true)], reading(true));
  const yes = screen.getByRole('button', { name: '是（真实结果）' });
  expect(yes.getAttribute('aria-pressed')).toBe('false');
  fireEvent.click(screen.getByRole('button', { name: '否' }));
  expect(yes.contains(screen.getByText('真'))).toBe(true);
  fireEvent.click(screen.getByRole('button', { name: '确认发送' }));
  expect(send).toHaveBeenCalledWith(expect.objectContaining({ answer: { planId: 'plan', revision: 1, optionId: '0' } }));
});

it('does not add a missing true option or a separate result under Vortox', () => {
  const count = (count: number): GameInformation => ({ type: 'wokeCount', count });
  openPlan('Chambermaid', [count(0), count(2)], count(1), 1, 'vortox');
  expect(screen.queryByText(/真/)).toBeNull();
  expect(screen.queryByRole('button', { name: '1' })).toBeNull();
});

it('marks the Village Idiot alignment, leaving the fixed target unmarked', () => {
  const reading = (alignment: 'good' | 'evil'): GameInformation => ({ type: 'villageIdiotAlignment', alignment, player: { seat: 2 } });
  openPlan('Villageidiot', [reading('good'), reading('evil')], reading('evil'));
  expect(screen.getByRole('button', { name: '邪恶（真实结果）' }).contains(screen.getByText('真'))).toBe(true);
});

it('only marks a unique Shugenja direction', () => {
  const left = { type: 'shugenjaDirection', direction: 'counterclockwise' } as const;
  const right = { type: 'shugenjaDirection', direction: 'clockwise' } as const;
  openPlan('Shugenja', [left, right], left, 2);
  expect(screen.queryByText('真')).toBeNull();
  cleanup();
  openPlan('Shugenja', [left, right], right);
  expect(screen.getByRole('button', { name: '顺时针（真实结果）' })).toBeTruthy();
});

it('marks the real role in the script picker and on the selected token', () => {
  const reading = (role: string): GameInformation => ({ type: 'playerRole', player: { seat: 3 }, role });
  const { selection } = openPlan('Ravenkeeper', [reading('imp'), reading('empath')], reading('empath'));
  const trigger = screen.getByRole('button', { name: '选择告知角色' });
  fireEvent.click(trigger);
  const request = selection()!;
  const picker = render(<ScriptInfo snapshot={hostSnapshot()} selection={{ ...request, selected: [] }} choose={id => request.complete([id])} />);
  const role = screen.getByRole('button', { name: /^共情者：/ });
  expect(role.contains(screen.getByText('真'))).toBe(true);
  fireEvent.click(role);
  picker.unmount();
  expect(trigger.contains(screen.getByText('真'))).toBe(true);
});

it('marks the unique Choirboy killer on the seat ring, excluding ambiguous candidates', () => {
  vi.stubGlobal('ResizeObserver', class { observe() {} disconnect() {} });
  const readings: GameInformation[] = [2, 3].map(seat => ({ type: 'choirboyDemon', player: { seat } }));
  for (const total of [1, 2]) {
    const { selection } = openPlan('Choirboy', readings, readings[1]!, total);
    fireEvent.click(screen.getByRole('button', { name: '选择 1 名玩家' }));
    render(<SeatRing snapshot={hostSnapshot()} selection={{ ...selection()!, selected: [] }} onChoose={vi.fn()} onSeat={vi.fn()} onManage={vi.fn()} now={0} />);
    if (total === 1) expect(screen.getByText('真').closest('[data-seat-id]')?.getAttribute('data-seat-id')).toBe('s3');
    else expect(screen.queryByText('真')).toBeNull();
    cleanup();
  }
});

it('updates the Mathematician marker only in the delivery choices when the ruling changes', () => {
  const references = [0, 1].map(count => ({ type: 'abilityMalfunctionCount' as const, count }));
  open({ type: 'subjectiveInformation', subjectiveInformation: { type: 'subjectiveInformation', references, policy: 'unrestricted' } }, 'Mathematician');
  const ruling = within(screen.getByRole('group', { name: '你认为的异常人数' }));
  for (const count of [1, 0]) {
    fireEvent.click(ruling.getByRole('radio', { name: `${count} 人` }));
    const delivery = within(screen.getByRole('group', { name: '告诉数学家的人数' }));
    expect(delivery.getByRole('radio', { name: `${count} 人`, checked: false }).parentElement?.contains(screen.getByText('真'))).toBe(true);
  }
});

it('action cards submit a subjective reference and permitted message together', () => {
 const reference={type:'abilityMalfunctionCount' as const,count:1}, message={type:'abilityMalfunctionCount' as const,count:0};
 const {send,item}=open({type:'subjectiveInformation',subjectiveInformation:{type:'subjectiveInformation',references:[reference],messages:[reference,message],policy:'false',defaultReference:reference}});
 const actual=screen.getByRole('group',{name:'告诉数学家的人数'});
 expect(within(actual).getAllByRole('radio')).toHaveLength(1);
 const submit=screen.getByRole('button',{name:'确认发送'}) as HTMLButtonElement;
 expect(submit.disabled).toBe(true);fireEvent.click(within(actual).getByRole('radio'));expect(send).not.toHaveBeenCalled();fireEvent.click(submit);
 expect(send).toHaveBeenCalledExactlyOnceWith({type:'answer',actionId:item.id,answer:{reference,message}});
});
it('action cards send typed fisherman advice with its private ruling', () => {
 const {send,item}=open({type:'fishermanAdvice',fishermanAdvice:{type:'fishermanAdvice',alignment:'good',truthPolicy:'unhelpful',maxLength:4096}});
 fireEvent.change(screen.getByRole('textbox',{name:'给渔夫的建议'}),{target:{value:'请公开讨论昨天的票型。'}});
 fireEvent.click(screen.getByRole('button',{name:'确认发送'}));
 expect(send).toHaveBeenCalledExactlyOnceWith({type:'answer',actionId:item.id,answer:{type:'fishermanAdvice',advice:'请公开讨论昨天的票型。',helpsTeamWin:false}});
});
it('Mathematician requires an explicit ruling instead of prefilling its suggested count', () => {
 const references = [0, 1, 2].map(count => ({type:'abilityMalfunctionCount' as const,count}));
 const {send,item}=open({type:'subjectiveInformation',subjectiveInformation:{type:'subjectiveInformation',references,policy:'truthful',defaultReference:references[0]}},'Mathematician');
 expect(screen.getAllByRole('radio').some(input => (input as HTMLInputElement).checked)).toBe(false);
 expect((screen.getByRole('button',{name:'确认发送'}) as HTMLButtonElement).disabled).toBe(true);
 fireEvent.click(screen.getByRole('radio',{name:'1 人'}));
 fireEvent.click(screen.getByRole('button',{name:'确认发送'}));
 expect(send).toHaveBeenCalledExactlyOnceWith({type:'answer',actionId:item.id,answer:{reference:references[1],message:references[1]}});
});
it('typed outsider-role lists allow an empty answer without a JSON editor', () => {
 const {send,item}=open({type:'roleListInformation',roleListInformation:{type:'roleListInformation',allowedRoleIds:['recluse','drunk'],minCount:0,maxCount:2,value:{type:'outsiderRoles',roles:['recluse']}}});
 expect((screen.getByRole('button',{name:'确认发送'}) as HTMLButtonElement).disabled).toBe(true);
 fireEvent.click(screen.getByRole('button',{name:'不告知任何外来者角色'}));
 expect(send).not.toHaveBeenCalled();
 fireEvent.click(screen.getByRole('button',{name:'确认发送'}));
 expect(send).toHaveBeenCalledExactlyOnceWith({type:'answer',actionId:item.id,answer:{type:'outsiderRoles',roles:[]}});
 expect(screen.queryByRole('textbox')).toBeNull();
});
it('Godfather starts with no selected outsider roles and sends only the explicitly selected list', () => {
 const {send,item,selection}=open({type:'roleListInformation',roleListInformation:{type:'roleListInformation',allowedRoleIds:['recluse','drunk'],minCount:0,maxCount:2,value:{type:'outsiderRoles',roles:['drunk']}}},'Godfather');
 fireEvent.click(screen.getByRole('button',{name:'选择告知的外来者角色'}));
 expect(selection()!.initialSelected).toEqual([]);
 act(()=>selection()!.complete(['recluse']));
 fireEvent.click(screen.getByRole('button',{name:'确认发送'}));
 expect(send).toHaveBeenCalledExactlyOnceWith({type:'answer',actionId:item.id,answer:{type:'outsiderRoles',roles:['recluse']}});
});
it('unsupported freeform decisions expose no JSON editor or executable fallback', () => {
 const {send}=open({type:'freeform',reference:{truth:{type:'evilNeighborCount',count:1}}});
 expect(screen.getByText('此行动暂不支持当前界面，请刷新到最新版本。')).toBeTruthy();
 expect(screen.queryByRole('textbox')).toBeNull();
 expect(screen.queryByRole('button',{name:/确认发送|提交答复/})).toBeNull();
 expect(send).not.toHaveBeenCalled();
});
it('asks to confirm a fixed empty execution result without asking for a role', () => {
  const message = { type: 'noExecutionToday' as const };
  open({type:'informationPlan',informationPlan:{type:'informationPlan',plan:{id:'empty',revision:1,actionId:'action',
    options:[{id:'none',message,registrationVariantIds:[]}],defaultOptionId:'none',defaultVariantByOption:{}},registrationVariants:[]}}, 'Undertaker');
  expect(document.querySelector('.action-shell__prompt')?.textContent).toBe('请确认送葬者本次收到的信息。');
  expect(screen.getByText('今天没有玩家死于处决。')).toBeTruthy();
  expect(screen.getByRole('button', {name:'确认发送'})).toBeTruthy();
});
it('action cards send the selected information plan IDs and keep filtering separate', () => {
 const message={type:'evilNeighborCount' as const,count:0};
 const {send,item}=open({type:'informationPlan',informationPlan:{type:'informationPlan',plan:{id:'plan',revision:4,actionId:'action',options:[{id:'answer-zero',message,registrationVariantIds:['unchanged']}],defaultOptionId:'answer-zero',defaultVariantByOption:{'answer-zero':'unchanged'}},registrationVariants:[{id:'unchanged',changes:[]}]}});
 fireEvent.click(screen.getByRole('button',{name:'确认发送'}));
 expect(send).toHaveBeenCalledExactlyOnceWith({type:'answer',actionId:item.id,answer:{planId:'plan',revision:4,optionId:'answer-zero',registrationVariantId:'unchanged'}});
 cleanup();
 const filter=open({type:'informationPlanFilter',informationPlanFilter:{type:'informationPlanFilter',planId:'plan',revision:5,queryId:'query',targetSeat:2,reading:'alignment',candidates:[{seat:2,role:'imp',team:'demon',alignment:'evil'}]}});
 fireEvent.click(screen.getByRole('button',{name:'邪恶'}));expect(filter.send).not.toHaveBeenCalled();fireEvent.click(screen.getByRole('button',{name:'确认行动'}));
 expect(filter.send).toHaveBeenCalledExactlyOnceWith({type:'answer',actionId:filter.item.id,answer:{planId:'plan',revision:5,queryId:'query',candidateIndex:0}});
});
it('large information plans paginate and search every legal option while preserving the selected preview', () => {
 const options=Array.from({length:23},(_,count)=>({id:`option-${count}`,message:{type:'evilNeighborPairs' as const,count},registrationVariantIds:[]}));
 const {send,item}=open({type:'informationPlan',informationPlan:{type:'informationPlan',plan:{id:'large-plan',revision:1,actionId:'action',options,defaultVariantByOption:{}},registrationVariants:[]}});
 expect(screen.getAllByRole('radio')).toHaveLength(20);
 fireEvent.click(screen.getByRole('button',{name:'下一页'}));
 expect(screen.getAllByRole('radio')).toHaveLength(3);
 fireEvent.click(screen.getAllByRole('radio')[2]!);
 fireEvent.change(screen.getByRole('searchbox',{name:'搜索告知信息'}),{target:{value:'没有匹配项'}});
 expect(screen.queryAllByRole('radio')).toHaveLength(0);
 expect(screen.getByText('没有匹配的信息，可修改关键词。')).toBeTruthy();
 expect(send).not.toHaveBeenCalled();
 fireEvent.click(screen.getByRole('button',{name:'确认发送'}));
 expect(send).toHaveBeenCalledExactlyOnceWith({type:'answer',actionId:item.id,answer:{planId:'large-plan',revision:1,optionId:'option-22'}});
});
it('information plan token slots resolve only an exact legal pair and role after returning from selection', () => {
 const options=[
  {id:'pair-23',message:{type:'twoPlayersOneRole' as const,players:[{seat:2},{seat:3}] as [{seat:number},{seat:number}],role:'washerwoman'},registrationVariantIds:[]},
  {id:'pair-34-librarian',message:{type:'twoPlayersOneRole' as const,players:[{seat:3},{seat:4}] as [{seat:number},{seat:number}],role:'librarian'},registrationVariantIds:[]},
  {id:'pair-34-investigator',message:{type:'twoPlayersOneRole' as const,players:[{seat:3},{seat:4}] as [{seat:number},{seat:number}],role:'investigator'},registrationVariantIds:[]},
 ];
 const {send,item,selection}=open({type:'informationPlan',reference:{truth:options[1]!.message},informationPlan:{type:'informationPlan',plan:{id:'paired',revision:2,actionId:'action',options,defaultOptionId:'pair-23',defaultVariantByOption:{}},registrationVariants:[]}},'Washerwoman');
 expect((screen.getByRole('button',{name:'确认发送'}) as HTMLButtonElement).disabled).toBe(true);
 fireEvent.click(screen.getByRole('button',{name:'选择 2 名玩家'}));
 expect(selection()!.initialSelected).toEqual([]);
 expect(selection()!.allowedGroups).toEqual([['s2','s3'],['s3','s4']]);
 act(()=>selection()!.complete(['s3','s4']));
 expect((screen.getByRole('button',{name:'确认发送'}) as HTMLButtonElement).disabled).toBe(true);
 fireEvent.click(screen.getByRole('button',{name:'选择告知角色'}));
 expect(selection()!.eligible.sort()).toEqual(['Investigator','Librarian']);
 expect(selection()!.truthfulId).toBeUndefined();
 act(()=>selection()!.complete(['Librarian']));
 expect(send).not.toHaveBeenCalled();
 fireEvent.click(screen.getByRole('button',{name:'确认发送'}));
 expect(send).toHaveBeenCalledExactlyOnceWith({type:'answer',actionId:item.id,answer:{planId:'paired',revision:2,optionId:'pair-34-librarian'}});
});
it.each(['Empath', 'Chef', 'Dreamer', 'King', 'Villageidiot'])('%s does not prefill a multi-option information plan from an older default', roleId => {
 const options = [0, 1].map(count => ({id:`option-${count}`,message:{type:'evilNeighborCount' as const,count},registrationVariantIds:[]}));
 const {send,item}=open({type:'informationPlan',informationPlan:{type:'informationPlan',plan:{id:'no-prefill',revision:1,actionId:'action',options,defaultOptionId:'option-0',defaultVariantByOption:{}},registrationVariants:[]}},roleId);
 expect(screen.getAllByRole('button').filter(button => button.getAttribute('aria-pressed') === 'true')).toEqual([]);
 expect((screen.getByRole('button',{name:'确认发送'}) as HTMLButtonElement).disabled).toBe(true);
 fireEvent.click(screen.getByRole('button',{name:'1'}));
 fireEvent.click(screen.getByRole('button',{name:'确认发送'}));
 expect(send).toHaveBeenCalledExactlyOnceWith({type:'answer',actionId:item.id,answer:{planId:'no-prefill',revision:1,optionId:'option-1'}});
});
it('Investigator exposes server-authorized no-minions even when no pairs exist',()=>{
 const item={...pairAction(),roleId:'Investigator',informationChoice:{players:[null,null] as [null,null],roleId:null,eligiblePlayers:[[],[]] as [string[],string[]],eligiblePairs:[],eligibleRoles:[],ready:false,allowNone:true}};
 const send=vi.fn(()=>true);render(<ActionCard action={item} snapshot={hostSnapshot()} host begin={()=>{}} send={send} now={0}/>);
 const none=screen.getByRole('button',{name:'没有爪牙在场'});expect((none as HTMLButtonElement).disabled).toBe(false);fireEvent.click(none);
 expect(send).toHaveBeenCalledWith({type:'selectInformation',actionId:item.id,key:'none',yes:true});expect(screen.queryByRole('textbox')).toBeNull();
});
it('bounded impaired Empath uses legal counts including zero',()=>{
 const value={type:'evilNeighborCount',count:0};const {send,item}=open({type:'information',information:{type:'information',shape:'number',field:'count',min:0,max:2,editable:true,targets:[],value}});
 expect(screen.getByRole('button',{name:'0（真实结果）'})).toBeTruthy();
 const submit=screen.getByRole('button',{name:'确认发送'});expect((submit as HTMLButtonElement).disabled).toBe(true);
 const counts = ['0（真实结果）','1','2'].map(name => screen.getByRole('button',{name}));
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
 expect(within(preview).getByText('无')).toBeTruthy();
 expect(screen.queryByText(/^本次目标/)).toBeNull();
 expect(send).not.toHaveBeenCalled();fireEvent.click(screen.getByRole('button',{name:'确认发送'}));expect(send).toHaveBeenCalledWith({type:'answer',actionId:item.id,answer:value});
});

it('lets an impaired Fortune Teller switch the boolean result before sending it', () => {
  const value = { type:'demonAmongTwo', players:[{seat:2}, {seat:3}], yes:true };
  const { item, send } = open({ type:'information', information:{ type:'information', shape:'boolean', field:'yes', editable:true, targets:[2,3], value } });
  expect(screen.getByRole('button', { name:'是（真实结果）' })).toBeTruthy();
  expect(screen.queryByText(/该玩家醉酒或中毒/)).toBeNull();
  const yes = screen.getByRole('button', { name:'是（真实结果）' });
  const no = screen.getByRole('button', { name:'否' });
  expect(no.closest('.information-card')).toBe(yes.closest('.information-card'));
  const preview = screen.getByRole('region', { name:'待发送的信息' });
  expect(within(preview).queryByText('待选择')).toBeNull();
  expect(within(preview).getAllByRole('listitem')).toHaveLength(2);
  expect(yes.closest('.information-card')).not.toBe(preview);
  fireEvent.click(yes);
  expect(within(preview).getByText('有')).toBeTruthy();
  fireEvent.click(no);
  expect(within(preview).getByText('无')).toBeTruthy();
  expect(within(preview).queryByText('有')).toBeNull();
  expect(yes.getAttribute('aria-pressed')).toBe('false');
  expect(no.getAttribute('aria-pressed')).toBe('true');
  expect(send).not.toHaveBeenCalled();
  fireEvent.click(screen.getByRole('button', {name:'确认发送'}));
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
  fireEvent.click(screen.getByRole('button', {name:'确认发送'}));
  expect(send).toHaveBeenCalledExactlyOnceWith({ type:'answer', actionId:item.id, answer:{...value,count:0} });
});

it('shows the healthy queried role as a read-only selected character', () => {
  const value = { type:'playerRole', player:{seat:2}, role:'empath' };
  const { item, send } = open({ type:'information', information:{ type:'information', shape:'role', field:'role', editable:false, roles:['empath','imp'], targets:[2], value } });
  const role = screen.getByRole('button', { name:'共情者', pressed:true }) as HTMLButtonElement;
  expect(role.disabled).toBe(true);
  expect(role.querySelector('img')?.getAttribute('src')).toBe('/char-avatar/Empath.webp');
  expect(send).not.toHaveBeenCalled();
  fireEvent.click(screen.getByRole('button', {name:'确认发送'}));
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
 expect(screen.getByRole('button',{name:'选择告知角色'}).querySelector('.game-seat--empty')).toBeTruthy();
 expect((screen.getByRole('button',{name:'确认发送'}) as HTMLButtonElement).disabled).toBe(true);
 fireEvent.click(screen.getByRole('button',{name:'选择告知角色'}));act(()=>request!.complete(['Empath']));
 expect((screen.getByRole('button',{name:'确认发送'}) as HTMLButtonElement).disabled).toBe(false);expect(send).not.toHaveBeenCalled();
});
it('registration chooses only authorized roles in the left script and sends the exact alternative on final confirmation',()=>{
 const allowed=[{role:'imp',team:'demon' as const},{role:'empath',team:'townsfolk' as const}];const {send,item,selection}=open({type:'registerPlayer',registration:{player:2,allowed}});
 expect(document.querySelector('.action-shell__prompt')?.textContent).toBe('这次把2号 玩家2视为什么身份？');
 expect(screen.queryByRole('button',{name:'小恶魔 · 恶魔'})).toBeNull();
 fireEvent.click(screen.getByRole('button',{name:/选择视作的角色/}));
 expect(selection()).toMatchObject({kind:'roles',count:1,eligible:['Imp','Empath']});
 act(()=>selection()!.complete(['Imp']));
 expect(send).not.toHaveBeenCalled();fireEvent.click(screen.getByRole('button',{name:'确认行动'}));
 expect(send).toHaveBeenCalledWith({type:'answer',actionId:item.id,answer:allowed[0]});expect(screen.queryByRole('textbox')).toBeNull();
});

it('requires a fresh registration choice if multiple roles return after permission was revoked', () => {
  const allowed = [{ role:'imp', team:'demon' as const }, { role:'empath', team:'townsfolk' as const }];
  const item = { ...targetAction(), decision: { ...targetAction().decision!, type:'registerPlayer' as const, registration:{ player:2, allowed } } };
  let request: Parameters<BeginSelection>[0] | undefined;
  const send = vi.fn(() => true);
  const props = { action:item, snapshot:hostSnapshot(), host:true, begin:(value:Parameters<BeginSelection>[0]) => { request = value; }, send, now:0 };
  const view = render(<ActionCard {...props} />);
  fireEvent.click(screen.getByRole('button', { name:'选择视作的角色' }));
  act(() => request!.complete(['Imp']));
  view.rerender(<ActionCard {...props} action={{ ...item, canAnswer:false }} />);
  view.rerender(<ActionCard {...props} />);
  expect((screen.getByRole('button', {name:'确认行动'}) as HTMLButtonElement).disabled).toBe(true);
  expect(send).not.toHaveBeenCalled();
});
it.each([
 { roleId: 'Cerenovus', action: 'madness', selectedRole: 'chef', field: 'role', prompt: '洗脑师让这名玩家明天疯狂扮演以下角色：' },
 { roleId: 'Pithag', action: 'transform', selectedRole: 'chef', field: 'role', prompt: '麻脸巫婆选择变更角色：' },
 { roleId: 'Ojo', action: 'kill-character', selectedRole: 'chef', field: 'chosenRole', prompt: '奥赫选择袭击角色：' },
 { roleId: 'Philosopher', action: 'gainAbility', selectedRole: 'chef', field: 'role', prompt: '哲学家选择获得以下角色的能力：' },
 { roleId: 'Summoner', action: 'summon', selectedRole: 'chef', field: 'role', prompt: '召唤师选择将该玩家变为以下恶魔角色：' },
])('previews the actual $action operation with its chosen role and submits only acknowledgment', ({ roleId, action, selectedRole, field, prompt }) => {
 const item = targetAction(roleId);
 item.decision = { ...item.decision!, kind: 'storyteller', ownerSeat: undefined, type: 'confirmation',
   reference: { action, targets: [2], [field]: selectedRole, impaired: false } };
 const send = vi.fn(() => true);
 const { container } = render(<ActionCard action={item} snapshot={hostSnapshot()} host begin={() => {}} send={send} now={0} />);
 expect(container.querySelector('.action-shell__prompt')?.textContent).toContain(prompt);
 const preview = screen.getByRole('region', { name: '行动目标' });
 expect(within(preview).getByText('玩家2')).toBeTruthy();
 expect(within(preview).getByText('厨师')).toBeTruthy();
 expect(send).not.toHaveBeenCalled();
 fireEvent.click(screen.getByRole('button', { name: '确认行动' }));
 expect(send).toHaveBeenCalledExactlyOnceWith({ type: 'answer', actionId: item.id, answer: { confirmed: true } });
});

it('shows a Chambermaid count together with the two chosen players before sending', () => {
 const item = targetAction('Chambermaid');
 item.decision = { ...item.decision!, kind: 'storyteller', ownerSeat: undefined, type: 'information',
   information: { type: 'information', shape: 'number', field: 'count', editable: true, min: 0, max: 2,
     targets: [2, 3], value: { type: 'wokeCount', count: 1 } } };
 const send = vi.fn(() => true);
 render(<ActionCard action={item} snapshot={hostSnapshot()} host begin={() => {}} send={send} now={0} />);
 const preview = screen.getByRole('region', { name: '待发送的信息' });
 expect(within(preview).getByText('玩家2')).toBeTruthy();
 expect(within(preview).getByText('玩家3')).toBeTruthy();
 expect(within(preview).queryByText('待选择')).toBeNull();
  expect(within(preview).getAllByRole('listitem')).toHaveLength(2);
 fireEvent.click(screen.getByRole('button', { name: '0' }));
 expect(within(preview).getByText('0')).toBeTruthy();
 fireEvent.click(screen.getByRole('button', { name: '确认发送' }));
 expect(send).toHaveBeenCalledExactlyOnceWith({ type: 'answer', actionId: item.id, answer: { type: 'wokeCount', count: 0 } });
});

it('previews confirmation targets with shared player tokens and keeps revealed roles out of the preview', () => {
  const item = { ...targetAction(), roleId: 'Pukka', decision: { ...targetAction().decision!, kind: 'storyteller' as const,
    type: 'confirmation' as const, reference: { action: 'poison', targets: [2, 7], impaired: false, protected: false } } };
  const snapshot = hostSnapshot();
  snapshot.seats[1] = { ...snapshot.seats[1]!, revealedRole: 'Imp' };
  const send = vi.fn(() => true);
  const { container } = render(<ActionCard action={item} snapshot={snapshot} host begin={() => {}} send={send} now={0} />);
  const targets = screen.getByRole('region', { name: '行动目标' });
  expect(within(targets).getAllByRole('listitem')).toHaveLength(2);
  expect(within(targets).getByText('玩家2')).toBeTruthy();
  expect(within(targets).getByText('玩家7')).toBeTruthy();
  expect(targets.querySelectorAll('.information-token')).toHaveLength(2);
  expect(targets.querySelector('img[src*="char-avatar"]')).toBeNull();
  expect(container.querySelector('.action-shell__prompt')?.textContent).toContain('普卡选择下毒：');
  expect(screen.getByText('当前行动不受任何特殊效果影响')).toBeTruthy();
  expect(send).not.toHaveBeenCalled();
  fireEvent.click(screen.getByRole('button', { name: '确认行动' }));
  expect(send).toHaveBeenCalledExactlyOnceWith({ type: 'answer', actionId: item.id, answer: { confirmed: true } });
});

it('preserves a confirmation target whose seat profile is unavailable', () => {
  open({ type: 'confirmation', reference: { action: 'kill', targets: [19], impaired: true, protected: false } });
  const targets = screen.getByRole('region', { name: '行动目标' });
  expect(within(targets).getByText('19')).toBeTruthy();
  expect(targets.textContent).toContain('19号');
  expect(screen.getByText('该玩家受醉酒、中毒或伪装影响，本次行动无效。')).toBeTruthy();
});

it('waits for the ruling when the chosen role has multiple permitted registrations', () => {
  const allowed = [
    { role: 'imp', team: 'demon' as const, alignment: 'evil' as const },
    { role: 'imp', team: 'demon' as const, alignment: 'good' as const },
    { role: 'empath', team: 'townsfolk' as const },
  ];
  const { send, item, selection } = open({ type: 'registerPlayer', registration: { player: 2, allowed } });
  fireEvent.click(screen.getByRole('button', { name: '选择视作的角色' }));
  act(() => selection()!.complete(['Imp']));
  fireEvent.click(screen.getByRole('button', { name: /小恶魔.*善良/ }));
  expect(send).not.toHaveBeenCalled();
  fireEvent.click(screen.getByRole('button', { name: '确认行动' }));
  expect(send).toHaveBeenCalledExactlyOnceWith({ type: 'answer', actionId: item.id, answer: allowed[1] });
});
it('Mayor can explicitly choose no redirect without selecting a target',()=>{
 const {send,item,selection}=open({type:'choosePlayer',roleId:'mayor',min:0,max:1,candidates:[2]},'Mayor');fireEvent.click(screen.getByRole('button',{name:'选择 1 名玩家'}));
 const confirm = screen.getByRole('button',{name:'确认行动'}) as HTMLButtonElement;
 expect(confirm.disabled).toBe(false);expect(selection()).toMatchObject({min:0,count:1});
 act(()=>selection()!.complete([]));expect(screen.getByRole('status').textContent).toContain('本次不替死。');
 expect(send).not.toHaveBeenCalled();fireEvent.click(confirm);expect(send).toHaveBeenCalledWith({type:'submitAction',actionId:item.id,ids:[]});
});
it.each<Record<string, string | number | boolean>>([
 {nomineeRole:'virgin',remaining:1,alive:true,poisoned:false},
 {nomineeRole:'virgin',remaining:0,alive:true,poisoned:true},
 {nomineeRole:'virgin',remaining:1,alive:false,poisoned:true},
 {nomineeRole:'virgin',remaining:1,alive:true,poisoned:true,blockedExecution:false},
 {nomineeRole:'mayor',alive:true,poisoned:true},
])('omits status that does not change a nomination: %j',state=>{
 open({type:'confirmation',reference:{action:'accept-nomination',targets:[1,2],...state}});
 expect(screen.getByLabelText('特殊提示').textContent).toBe('当前行动不受任何特殊效果影响');
});
it('distinguishes a lost Virgin execution from the accepted nomination',()=>{
 const {send}=open({type:'confirmation',reference:{action:'accept-nomination',targets:[1,2],nomineeRole:'virgin',remaining:1,alive:true,poisoned:true,blockedExecution:true}});
 expect(screen.getByLabelText('特殊提示').textContent).toBe('贞洁者中毒，这次提名不会让提名者被立即处决。');
 fireEvent.click(screen.getByRole('button',{name:'确认提名'}));
 expect(send).toHaveBeenCalledWith(expect.objectContaining({answer:{confirmed:true}}));
});
it('does not report deliberate self-drunkenness as impairment',()=>{
 open({type:'confirmation',reference:{action:'selfDrunk',targets:[1],drunk:true,impaired:false}},'Organgrinder');
 expect(screen.getByText('是').classList.contains('round-option')).toBe(true);
 expect(document.body.textContent).toContain('街头风琴手是否选择醉酒至黄昏？');
 expect(screen.getByLabelText('特殊提示').textContent).toBe('当前行动不受任何特殊效果影响');
});
it('keeps each assigned role next to the right player in assignment order',()=>{
 open({type:'confirmation',reference:{action:'assignMinions',targets:[3,1],roles:['poisoner','spy']}},'Kazali');
 const rows=within(screen.getByRole('region',{name:'行动目标'})).getAllByRole('listitem');
 expect(rows.map(row=>row.textContent)).toEqual([expect.stringMatching(/玩家3.*投毒者/),expect.stringMatching(/玩家1.*间谍/)]);
});
it('identifies the host of a Lleech separately from its later kill',()=>{
 open({type:'confirmation',reference:{action:'host',targetSeat:2}},'Lleech');
 expect(screen.getByRole('region',{name:'行动目标'}).textContent).toContain('玩家2');
 expect(screen.getByRole('button',{name:'确认宿主'})).toBeTruthy();
});
it('shows a pass without an attack or static protection rule',()=>{
 open({type:'confirmation',reference:{action:'assassinate',targets:[],outcome:'passed'}},'Assassin');
 expect(screen.getByText(/刺客今晚不刺杀/)).toBeTruthy();
 expect(screen.getByLabelText('特殊提示').textContent).toBe('当前行动不受任何特殊效果影响');
});
it('separates protection from poison and protection from death',()=>{
 open({type:'confirmation',reference:{action:'poison',targets:[2],protected:true}},'Pukka');
 const effect=screen.getByLabelText('特殊提示').textContent;
 expect(effect).toContain('不会中毒');
 expect(effect).not.toContain('死亡');
});
it('explains the Savant constraint and sends two false statements without inactive switches',()=>{
 const {send}=open({type:'savantInformation',savantInformation:{type:'savantInformation',truthPolicy:'bothFalse'}},'Savant');
 expect(screen.getByLabelText('特殊提示').textContent).toContain('两条信息都必须为假');
 expect(screen.queryByRole('checkbox')).toBeNull();
 screen.getAllByRole('textbox').forEach((input,i)=>fireEvent.change(input,{target:{value:`消息${i}`}}));
 fireEvent.click(screen.getByRole('button',{name:'确认发送'}));
 expect(send).toHaveBeenCalledWith(expect.objectContaining({answer:{type:'savantStatements',statements:['消息0','消息1'],truths:[false,false]}}));
});
it('does not present the generic preview remaining field as a Virgin ability for another actual role',()=>{
 open({type:'confirmation',reference:{action:'accept-nomination',targets:[1,2],nomineeRole:'drunk',remaining:1,alive:true,drunk:true,poisoned:false}});
 expect(screen.queryByText(/被提名者是贞洁者/)).toBeNull();
 expect(screen.queryByText(/剩余 \d+ 次/)).toBeNull();
});

it.each([
 { title: '猎手公开声明', reference: { ability: 'slayer', role: 'mayor', alive: false, remaining: 0, target: 2 } },
 { title: '确认提名', reference: { action: 'accept-nomination', nomineeRole: 'mayor', alive: true, targets: [1, 2] } },
] as { title: string; reference: NonNullable<DecisionDto['reference']> }[])('keeps unrelated Mayor details out of $title', ({ reference, title }) => {
 const item = targetAction('Mayor');
 item.decision = { ...item.decision!, kind: 'storyteller', ownerSeat: undefined, roleId: 'mayor', type: 'confirmation', reference };
 render(<ActionCard action={item} snapshot={hostSnapshot()} host begin={() => {}} send={() => true} now={0} />);
 expect(screen.getByRole('heading', { name: title === '确认提名' ? '确认提名' : '镇长' })).toBeTruthy();
 expect(screen.getByRole('complementary', { name: '特殊提示' }).textContent).not.toMatch(/镇长|mayor|Mayor/);
});

it('names the nominator and nominee and confirms the original nomination', () => {
 const {send,item}=open({type:'confirmation',reference:{action:'accept-nomination',targets:[1,2],nomineeRole:'mayor'}});
 expect(document.querySelector('.action-shell__prompt')?.textContent).toBe('1号 玩家1 提名 2号 玩家2');
 expect(screen.getByRole('complementary',{name:'特殊提示'}).textContent).toContain('当前行动不受任何特殊效果影响');
 fireEvent.click(screen.getByRole('button',{name:'确认提名'}));
 expect(send).toHaveBeenCalledWith({type:'answer', actionId:item.id,answer:{confirmed:true}});
});

it('confirms and announces a triggered Mayor victory', () => {
 const { send, item } = open({ type: 'confirmation', reference: { action: 'mayor-victory', winner: 'good', targets: [1] } });
 fireEvent.click(screen.getByRole('button', { name: '确认宣布胜利' }));
 expect(send).toHaveBeenCalledWith({ type: 'answer', actionId: item.id, answer: { confirmed: true } });
});

it('impaired role information edits only the role while retaining the fixed queried player',()=>{
 const value={type:'playerRole',player:{seat:2,alive:true},role:'empath'};const {send,item,selection}=open({type:'information',information:{type:'information',shape:'role',field:'role',editable:true,targets:[2],roles:['empath','imp'],value}});
 expect(screen.getByLabelText('本次目标').querySelector('.information-token')).toBeTruthy();
 expect(screen.getByLabelText('本次目标').textContent).toContain('2号');
 expect(screen.queryByRole('button',{name:'小恶魔'})).toBeNull();
 fireEvent.click(screen.getByRole('button',{name:/选择告知角色/}));
 expect(selection()).toMatchObject({kind:'roles',count:1,eligible:['Empath','Imp'],truthfulId:'Empath'});
 act(()=>selection()!.complete(['Imp']));
 expect(send).not.toHaveBeenCalled();fireEvent.click(screen.getByRole('button',{name:'确认发送'}));
 expect(send).toHaveBeenCalledWith({type:'answer',actionId:item.id,answer:{...value,role:'imp'}});expect(screen.queryByRole('textbox')).toBeNull();
});

it('alignment-only registration retains right-panel alternatives without choosing the fixed role',()=>{
 const allowed=[{role:'imp',team:'demon' as const,alignment:'evil' as const},{role:'imp',team:'demon' as const,alignment:'good' as const}];const {send,item,selection}=open({type:'registerPlayer',registration:{player:2,allowed}});
 expect(screen.queryByRole('button',{name:/选择视作的角色/})).toBeNull();fireEvent.click(screen.getByRole('button',{name:'善良'}));
 expect(selection()).toBeUndefined();expect(send).not.toHaveBeenCalled();
 expect(screen.getByRole('button',{name:'善良'}).getAttribute('aria-pressed')).toBe('true');
 expect(screen.getByRole('button',{name:'善良'}).querySelector('img')?.getAttribute('src')).toBe('/grimoire/good.png');
 expect(screen.getByText('小恶魔')).toBeTruthy();
 fireEvent.click(screen.getByRole('button',{name:'确认行动'}));expect(send).toHaveBeenCalledWith({type:'answer',actionId:item.id,answer:allowed[1]});
});

it('requires an explicit choice for a single authorized registration role',()=>{
 const allowed=[{role:'imp',team:'demon' as const}];const {send,item,selection}=open({type:'registerPlayer',registration:{player:2,allowed}});
 expect(screen.getByRole('button',{name:'选择视作的角色'}).querySelector('.game-seat--empty')).toBeTruthy();expect(selection()).toBeUndefined();
 expect((screen.getByRole('button',{name:'确认行动'}) as HTMLButtonElement).disabled).toBe(true);
 fireEvent.click(screen.getByRole('button',{name:'选择视作的角色'}));act(()=>selection()!.complete(['Imp']));
 expect(send).not.toHaveBeenCalled();fireEvent.click(screen.getByRole('button',{name:'确认行动'}));expect(send).toHaveBeenCalledWith({type:'answer',actionId:item.id,answer:allowed[0]});
});
