// @vitest-environment jsdom
import { afterEach, expect, it, vi } from 'vitest';
import { act, cleanup, fireEvent, render, screen, within } from '@testing-library/react';
import type { BeginSelection } from '../../src/features/game/selection/types';
import type { DecisionDto } from '@ticktale/protocol';
import { PrivateVisit } from '../../src/features/game/day/PrivateVisit';
import { DeclarationPanel } from '../../src/features/game/day/DeclarationPanel';
import { ActionCard } from '../../src/features/game/night/ActionCard';
import { hostSnapshot, playerSnapshot, room, targetAction } from '../fixtures/snapshots';
import { journalEntry } from '../fixtures/journal';

afterEach(() => { cleanup(); sessionStorage.clear(); });

it('freezes the Artist question beside its accepted content status and preserves the private payload', () => {
  const snapshot = playerSnapshot({phase:'day', myRole:{roleId:'Artist', faction:'good'}, dayAbilities:[{role:'artist', epoch:'artist-1', remaining:1}]});
  const send = vi.fn(() => true);
  render(<PrivateVisit snapshot={snapshot} send={send} />);
  expect(screen.getByText(/是非问题/)).toBeTruthy();
  fireEvent.change(screen.getByRole('textbox', {name:'提问内容'}), {target:{value:'  2号是恶魔吗？  '}});
  fireEvent.click(screen.getByRole('button', {name:'向说书人提问'}));
  expect(send).toHaveBeenCalledExactlyOnceWith({type:'privateVisit', key:'artist', text:'2号是恶魔吗？', intentId:expect.any(String)});
  expect(screen.getByText('2号是恶魔吗？')).toBeTruthy();
  expect(screen.queryByRole('textbox')).toBeNull();
  expect(screen.getByRole('status').textContent).toBe('等说书人回复');
});

it('requests Fisherman advice without targets and reads remaining uses only from authorized metadata', () => {
  const snapshot = playerSnapshot({phase:'day', myRole:{roleId:'Fisherman', faction:'evil'}, dayAbilities:[{role:'fisherman', epoch:'fisherman-1', remaining:1}]});
  const send = vi.fn(() => true);
  const view = render(<PrivateVisit snapshot={snapshot} send={send} />);
  expect(screen.getByText(/帮助你所在阵营获胜/)).toBeTruthy();
  fireEvent.click(screen.getByRole('button', {name:'请求建议'}));
  expect(send).toHaveBeenCalledExactlyOnceWith({type:'privateVisit', key:'fisherman', intentId:expect.any(String)});
  expect(screen.getByRole('status').textContent).toBe('等说书人回复');
  const help = screen.getByRole('button', {name:'技能说明', expanded:false});
  expect(screen.getAllByRole('button')).toEqual([help]);
  fireEvent.click(help);
  expect(screen.getByRole('region', {name:'渔夫技能说明'})).toBeTruthy();
  expect(send).toHaveBeenCalledOnce();
  fireEvent.click(screen.getByRole('button', {name:'关闭技能说明'}));
  view.rerender(<PrivateVisit snapshot={{...snapshot, dayAbilities:[{role:'fisherman', epoch:'fisherman-1', remaining:0}]}} send={send} />);
  expect(screen.getByRole('status').textContent).toBe('本局已使用这项能力');
  expect(screen.queryByRole('button', {name:'请求建议'})).toBeNull();
});

function open(role: string, form: NonNullable<DecisionDto['subjectiveInformation']>) {
  const action = targetAction(role);
  action.decision = {...action.decision!, kind:'storyteller', ownerSeat:undefined, type:'subjectiveInformation', subjectiveInformation:form};
  const send = vi.fn(() => true);
  render(<ActionCard action={action} snapshot={hostSnapshot()} host begin={() => {}} send={send} now={0} />);
  return {action, send};
}

it('只需为涡流选择错数时，数学家的确定人数只读并随消息提交', () => {
  const reference = { type: 'abilityMalfunctionCount' as const, count: 1 };
  const message = { type: 'abilityMalfunctionCount' as const, count: 0 };
  const { action, send } = open('Mathematician', { type: 'subjectiveInformation', references: [reference],
    messages: [reference, message], defaultReference: reference, policy: 'false' });
  expect(screen.getByText('已核定异常人数为 1 人。')).toBeTruthy();
  expect(screen.queryByRole('group', { name: '你认为的异常人数' })).toBeNull();
  fireEvent.click(screen.getByRole('radio', { name: '0 人' }));
  fireEvent.click(screen.getByRole('button', { name: '确认发送' }));
  expect(send).toHaveBeenCalledExactlyOnceWith({ type: 'answer', actionId: action.id, answer: { reference, message } });
});

it('labels Mathematician judgment separately and submits the selected reference and permitted false count together', () => {
  const reference = {type:'abilityMalfunctionCount' as const, count:1};
  const message = {type:'abilityMalfunctionCount' as const, count:0};
  const {action, send} = open('Mathematician', {type:'subjectiveInformation', references:[reference, message], messages:[reference, message], defaultReference:reference, policy:'false'});
  expect(document.querySelector('.action-shell__prompt')?.textContent).toContain('有几名其他玩家的能力因其他角色而未正常生效');
  const referenceGroup = screen.getByRole('group', {name:'你认为的异常人数'});
  expect(screen.queryByRole('group', {name:'告诉数学家的人数'})).toBeNull();
  expect((screen.getByRole('button', {name:'确认发送'}) as HTMLButtonElement).disabled).toBe(true);
  fireEvent.click(within(referenceGroup).getByRole('radio', {name:'1 人'}));
  fireEvent.click(within(screen.getByRole('group', {name:'告诉数学家的人数'})).getByRole('radio'));
  fireEvent.click(screen.getByRole('button', {name:'确认发送'}));
  expect(send).toHaveBeenCalledExactlyOnceWith({type:'answer', actionId:action.id, answer:{reference, message}});
});

it('shows the fixed Artist question and keeps unknown available only as an authorized reference under Vortox', () => {
  const reference = {type:'artistAnswer' as const, question:'2号是恶魔吗？', answer:'unknown' as const};
  const yes = {...reference, answer:'yes' as const}, no = {...reference, answer:'no' as const};
  const {action, send} = open('Artist', {type:'subjectiveInformation', references:[yes, no, reference], messages:[yes, no], policy:'false'});
  expect(screen.getByText('2号是恶魔吗？')).toBeTruthy();
  const truth = screen.getByRole('group', {name:'你认为的答案'});
  fireEvent.click(within(truth).getByRole('radio', {name:'我不知道'}));
  const actual = screen.getByRole('group', {name:'告诉艺术家的答案'});
  expect(within(actual).queryByRole('radio', {name:'我不知道'})).toBeNull();
  fireEvent.click(within(actual).getByRole('radio', {name:'否'}));
  fireEvent.click(screen.getByRole('button', {name:'确认发送'}));
  expect(send).toHaveBeenCalledExactlyOnceWith({type:'answer', actionId:action.id, answer:{reference, message:no}});
});

function declaration(role: 'Gossip' | 'Juggler') {
  const snapshot = playerSnapshot({phase:'day', dayStage:'chat'});
  snapshot.script!.roles.push(role);
  const send = vi.fn(() => true);
  let selection: Parameters<BeginSelection>[0] | undefined;
  const props = {snapshot, room, send, begin:(value:Parameters<BeginSelection>[0]) => {selection=value;}, now:0};
  const view = render(<DeclarationPanel {...props} />);
  fireEvent.click(screen.getByRole('button', {name:'公开声明角色'}));
  expect(selection!.eligible).toContain(role);
  act(() => selection!.complete([role]));
  return {snapshot, send, view, props, pick:(name:string, value:string) => {fireEvent.click(screen.getByRole('button', {name})); act(() => selection!.complete([value]));}};
}

it.each(['Gossip','Juggler'] as const)('blocks %s declarations during debate while retaining the public actor entry', role => {
  const {snapshot, view, props, pick} = declaration(role);
  if (role === 'Gossip') fireEvent.change(screen.getByRole('textbox', {name:'造谣者声明'}), {target:{value:'2号是邪恶的。'}});
  else { pick('第1次猜测玩家', 's2'); pick('第1次猜测角色', 'Imp'); }
  view.rerender(<DeclarationPanel {...props} snapshot={{...snapshot, dayStage:'debate'}} />);
  const button = screen.getByRole('button', {name:role === 'Gossip' ? '提交声明' : '确认选择'}) as HTMLButtonElement;
  expect(button.disabled).toBe(true);
  expect(screen.getByRole('button', {name:'公开声明角色'})).toBeTruthy();
});

it('retains the exact Gossip statement after submitting the public claim', () => {
  const {send} = declaration('Gossip');
  fireEvent.change(screen.getByRole('textbox', {name:'造谣者声明'}), {target:{value:'2号是邪恶的。'}});
  fireEvent.click(screen.getByRole('button', {name:'提交声明'}));
  expect(send).toHaveBeenCalledExactlyOnceWith({type:'publicClaim', text:'2号是邪恶的。', intentId:expect.any(String)});
  expect(screen.getByText('你今天提交了这条声明：')).toBeTruthy();
  expect(screen.getByText('2号是邪恶的。')).toBeTruthy();
  expect(screen.getByText('内容已提交')).toBeTruthy();
});

it('keeps repeated Juggler guesses and freezes both submitted groups without revealing correctness', () => {
  const {send, pick} = declaration('Juggler');
  pick('第1次猜测玩家', 's2'); pick('第1次猜测角色', 'Imp');
  fireEvent.click(screen.getByRole('button', {name:'增加一次猜测'}));
  pick('第2次猜测玩家', 's2'); pick('第2次猜测角色', 'Imp');
  fireEvent.click(screen.getByRole('button', {name:'确认选择'}));
  expect(send).toHaveBeenCalledExactlyOnceWith({type:'jugglerClaim', ids:['s2','s2'], roleIds:['Imp','Imp'], intentId:expect.any(String)});
  expect(screen.getByText('你本次提交了以下公开猜测：')).toBeTruthy();
  expect(screen.getAllByText('2号 玩家2是小恶魔')).toHaveLength(2);
  expect(screen.getByText('内容已提交')).toBeTruthy();
});

it('allows a bluffing Juggler to submit the remaining groups after an earlier public batch', () => {
  const snapshot = playerSnapshot({phase:'day', usedDeclarationsToday:['roleGuess'], journal:[journalEntry(1,
    {type:'public.claim', seat:1, claim:{type:'roleGuess', guesses:[{target:{seat:2}, role:'imp'}, {target:{seat:2}, role:'imp'}]}}, {day:1, phase:'day'})]});
  snapshot.script!.roles.push('Juggler');
  let selection: Parameters<BeginSelection>[0] | undefined;
  render(<DeclarationPanel snapshot={snapshot} room={room} send={() => true} begin={value => {selection=value;}} now={0} />);
  fireEvent.click(screen.getByRole('button', {name:'公开声明角色'}));
  expect(selection!.eligible).toContain('Juggler');
  act(() => selection!.complete(['Juggler']));
  expect(screen.getByText('本次 1 组；当前可提交 3 组。')).toBeTruthy();
});

it('sends one General opinion without manufacturing a reference', () => {
  const good = {type:'generalAdvantage' as const, advantage:'good' as const};
  const evil = {...good, advantage:'evil' as const};
  const {action, send} = open('General', {type:'subjectiveInformation', references:[good, evil], policy:'truthful'});
  fireEvent.click(screen.getByRole('button', {name:'邪恶'}));
  expect(screen.queryByText('你认为的答案')).toBeNull();
  fireEvent.click(screen.getByRole('button', {name:'确认发送'}));
  expect(send).toHaveBeenCalledExactlyOnceWith({type:'answer', actionId:action.id, answer:{message:evil}});
});

it('uses both authorized High Priestess player slots without excluding herself or a dead player', () => {
  const self = {type:'highPriestessPlayer' as const, player:{seat:1}};
  const dead = {...self, player:{seat:2}};
  const action = targetAction('Highpriestess');
  action.decision = {...action.decision!, kind:'storyteller', ownerSeat:undefined, type:'subjectiveInformation', subjectiveInformation:{type:'subjectiveInformation', references:[self,dead], policy:'false'}};
  const snapshot = hostSnapshot(); snapshot.seats[1]!.alive = false;
  let selection: Parameters<BeginSelection>[0] | undefined;
  const send = vi.fn(() => true);
  render(<ActionCard action={action} snapshot={snapshot} host begin={value => {selection=value;}} send={send} now={0} />);
  fireEvent.click(screen.getByRole('button', {name:'选择你建议交谈的玩家'}));
  expect(selection!.eligible).toEqual(['s1','s2']);
  act(() => selection!.complete(['s1']));
  fireEvent.click(screen.getByRole('button', {name:'选择告诉女祭司的玩家'}));
  expect(selection!.eligible).toEqual(['s2']);
  act(() => selection!.complete(['s2']));
  fireEvent.click(screen.getByRole('button', {name:'确认发送'}));
  expect(send).toHaveBeenCalledExactlyOnceWith({type:'answer', actionId:action.id, answer:{reference:self, message:dead}});
});
