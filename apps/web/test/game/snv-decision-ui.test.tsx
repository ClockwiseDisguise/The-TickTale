// @vitest-environment jsdom
import { act, cleanup, fireEvent, render, screen } from '@testing-library/react';
import { afterEach, expect, it, vi } from 'vitest';
import { ActionCard } from '../../src/features/game/night/ActionCard';
import { hostSnapshot, targetAction } from '../fixtures/snapshots';
import type { DecisionDto } from '@ticktale/protocol';
import type { BeginSelection } from '../../src/features/game/selection/types';
import type { GameInformation } from '@ticktale/core';
afterEach(cleanup);
function open(patch: Partial<DecisionDto>) {
  const action = targetAction();
  action.decision = { ...action.decision!, kind: 'storyteller', ownerSeat: undefined, ...patch };
  const send = vi.fn(() => true);
  render(<ActionCard action={action} snapshot={hostSnapshot()} host begin={() => {}} send={send} now={0} />);
  return send;
}
it('艺术家只展示服务器允许的是非答案，直接提交标准信息而非JSON', () => {
  const send = open({ type: 'artistInformation', artistInformation: { type: 'artistInformation', question: '2号是恶魔吗？', answers: ['no', 'unknown'] } });
  fireEvent.click(screen.getByRole('button', { name: '否' }));
  fireEvent.click(screen.getByRole('button', { name: '确认发送' }));
  expect(send).toHaveBeenCalledWith({ type: 'answer', actionId: 'target-1', answer: { type: 'artistAnswer', question: '2号是恶魔吗？', answer: 'no' } });
  expect(screen.queryByRole('textbox')).toBeNull();
});
it('博学者以两条文本及说书人专用真假标记提交，校验一真一假', () => {
  const send = open({ type: 'savantInformation', savantInformation: { type: 'savantInformation', truthPolicy: 'oneTrue' } });
  fireEvent.change(screen.getByRole('textbox', { name: '第一条信息' }), { target: { value: '1号善良' } });
  fireEvent.change(screen.getByRole('textbox', { name: '第二条信息' }), { target: { value: '1号邪恶' } });
  fireEvent.click(screen.getByRole('button', { name: '确认发送' }));
  expect(send).toHaveBeenCalledWith({ type: 'answer', actionId: 'target-1', answer: { type: 'savantStatements', statements: ['1号善良', '1号邪恶'], truths: [true, false] } });
});
it('疯狂裁定呈现能力对象及处决选项，隐藏旧证据文案', () => {
  const send = open({ type: 'madness', madness: { type: 'madness', player: { seat: 2, alive: true }, evidence: '公开承认外来者' } });
  expect(screen.getByRole('region', { name: '能力选择的对象' }).textContent).toContain('2号');
  expect(screen.queryByText('公开承认外来者')).toBeNull();
  fireEvent.click(screen.getByRole('button', { name: '不处决' }));
  fireEvent.click(screen.getByRole('button', { name: '确认行动' }));
  expect(send).toHaveBeenCalledWith({ type: 'answer', actionId: 'target-1', answer: { execute: false } });
  expect(screen.queryByRole('textbox')).toBeNull();
});
it('信息组合选择发送服务器列出的完整信息对象', () => {
  const message = { type: 'jugglerCount' as const, count: 3 };
  const send = open({ type: 'information', information: { type: 'information', editable: true, targets: [], value: message, shape: 'choice', choices: [message] } });
  fireEvent.click(screen.getByRole('button', { name: '3' }));
  fireEvent.click(screen.getByRole('button', { name: '确认发送' }));
  expect(send).toHaveBeenCalledWith({ type: 'answer', actionId: 'target-1', answer: message });
});

it('贤者从服务器完整两人组合折返选人，不接收不在组合内的两人', () => {
  const messages: Extract<GameInformation, { type: 'demonKillerAmongTwo' }>[] = [{ type: 'demonKillerAmongTwo', players: [{ seat: 1 }, { seat: 2 }] }, { type: 'demonKillerAmongTwo', players: [{ seat: 1 }, { seat: 3 }] }];
  const action = targetAction('Sage');
  action.decision = { ...action.decision!, kind: 'storyteller', type: 'information', information: { type: 'information', shape: 'choice', editable: true, targets: [], value: messages[0]!, choices: messages } };
  const send = vi.fn(() => true); let request: Parameters<BeginSelection>[0] | undefined;
  render(<ActionCard action={action} snapshot={hostSnapshot()} host begin={value => { request = value; }} send={send} now={0} />);
  const submit = screen.getByRole('button', { name: '确认发送' }) as HTMLButtonElement;
  expect(submit.disabled).toBe(true);
  fireEvent.click(screen.getByRole('button', { name: '选择 2 名玩家' }));
  expect(request?.allowedGroups).toEqual([['s1', 's2'], ['s1', 's3']]);
  act(() => request!.complete(['s2', 's3']));
  expect(submit.disabled).toBe(true);
  act(() => request!.complete(['s1', 's3']));
  fireEvent.click(submit);
  expect(send).toHaveBeenCalledExactlyOnceWith({ type: 'answer', actionId: action.id, answer: messages[1] });
});

it('筑梦师角色选择只允许服务器授权的一善一恶组合',()=>{
  const action=targetAction();action.decision={...action.decision!,kind:'storyteller',ownerSeat:undefined,type:'dreamerInformation',dreamerInformation:{type:'dreamerInformation',targetSeat:2,goodRoles:['empath','librarian'],evilRoles:['imp','poisoner'],pairs:[{goodRole:'empath',evilRole:'imp'},{goodRole:'librarian',evilRole:'poisoner'}]}};
  const send=vi.fn(()=>true);let selection:Parameters<BeginSelection>[0]|undefined;
  render(<ActionCard action={action} snapshot={hostSnapshot()} host send={send} begin={value=>{selection=value;}} now={0}/>);
  expect((screen.getByRole('button',{name:'确认发送'})as HTMLButtonElement).disabled).toBe(true);
  fireEvent.click(screen.getByRole('button',{name:'选择善良角色'}));act(()=>selection!.complete(['Empath']));
  fireEvent.click(screen.getByRole('button',{name:'选择邪恶角色'}));expect(selection?.eligible).toEqual(['Imp']);act(()=>selection!.complete(['Imp']));
  fireEvent.click(screen.getByRole('button',{name:'确认发送'}));
  expect(send).toHaveBeenCalledWith({type:'answer',actionId:'target-1',answer:{type:'dreamerRoles',player:{seat:2},goodRole:'empath',evilRole:'imp'}});
});

it('任意死亡之夜可直接允许或阻止原恶魔击杀',()=>{
  const send=open({type:'booleanRuling',booleanRuling:{type:'booleanRuling',yesLabel:'允许原恶魔击杀',noLabel:'阻止本次击杀'}});
  fireEvent.click(screen.getByRole('button',{name:'允许原恶魔击杀'}));fireEvent.click(screen.getByRole('button',{name:'确认行动'}));
  expect(send).toHaveBeenCalledWith({type:'answer',actionId:'target-1',answer:true});expect(screen.queryByRole('textbox')).toBeNull();
});
