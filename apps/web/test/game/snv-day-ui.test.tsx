// @vitest-environment jsdom
import { act, cleanup, fireEvent, render, screen } from '@testing-library/react';
import { afterEach, expect, it, vi } from 'vitest';
import { DeclarationPanel } from '../../src/features/game/day/DeclarationPanel';
import { DecisionsPanel } from '../../src/features/game/panels/DecisionsPanel';
import { hostSnapshot, playerSnapshot, room } from '../fixtures/snapshots';
import type { BeginSelection } from '../../src/features/game/selection/types';
afterEach(() => { cleanup(); sessionStorage.clear(); });
it('艺术家私访提交问题并在重连后保留同一重试intent', () => {
  const snapshot = playerSnapshot({ phase: 'day', myRole: { roleId: 'Artist', faction: 'good' } });
  const send = vi.fn(() => true);
  const props = { snapshot, room, send, begin() {}, now: 0 };
  const view = render(<DeclarationPanel {...props} />);
  const visit = screen.getByRole('heading', { name: '艺术家私访' });
  expect(visit.compareDocumentPosition(screen.getByRole('heading', { name: '公开声明' })) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
  fireEvent.change(screen.getByRole('textbox', { name: '艺术家的问题' }), { target: { value: '2号是恶魔吗？' } });
  fireEvent.click(screen.getByRole('button', { name: '私下询问说书人' }));
  expect(send).toHaveBeenCalledWith({ type: 'privateVisit', key: 'artist', text: '2号是恶魔吗？', intentId: expect.any(String) });
  const command = send.mock.calls[0];
  view.unmount(); render(<DeclarationPanel {...props} />);
  fireEvent.click(screen.getByRole('button', { name: '重试同一私访' }));
  expect(send.mock.calls.at(-1)).toEqual(command);
});
it('selects an available public role in place without opening the script picker', () => {
  const snapshot = playerSnapshot({ phase: 'day', dayStage: 'chat' });
  const begin = vi.fn();
  render(<DeclarationPanel snapshot={snapshot} room={room} send={() => true} begin={begin} now={0} />);
  fireEvent.click(screen.getByRole('button', { name: '猎手' }));
  expect(begin).not.toHaveBeenCalled();
  expect(screen.getByRole('button', { name: '猎手' }).getAttribute('aria-pressed')).toBe('true');
  expect(screen.getByRole('button', { name: '猎手声明目标' })).toBeTruthy();
});
it('杂耍艺人可在角色声明中选择玩家与角色后公开猜测', () => {
  const snapshot = playerSnapshot({ phase: 'day', dayStage: 'chat' });
  snapshot.script!.roles.push('Juggler');
  const send = vi.fn(() => true);
  let choice: Parameters<BeginSelection>[0] | undefined;
  render(<DeclarationPanel snapshot={snapshot} room={room} send={send} begin={value => { choice = value; }} now={0} />);
  fireEvent.click(screen.getByRole('button', { name: '公开声明角色' }));
  expect(choice?.eligible).toContain('Juggler');
  act(() => choice!.complete(['Juggler']));
  fireEvent.click(screen.getByRole('button', { name: '第1次猜测玩家' })); act(() => choice!.complete(['s2']));
  fireEvent.click(screen.getByRole('button', { name: '第1次猜测角色' })); act(() => choice!.complete(['Imp']));
  fireEvent.click(screen.getByRole('button', { name: '确认公开猜测' }));
  expect(send).toHaveBeenCalledWith({ type: 'jugglerClaim', ids: ['s2'], roleIds: ['Imp'], intentId: expect.any(String) });
});
it('说书人可以通过目标与证据发起疯狂裁定', () => {
  const snapshot = hostSnapshot({ phase: 'night' });
  const send = vi.fn(() => true); let choice: Parameters<BeginSelection>[0] | undefined;
  render(<DecisionsPanel snapshot={snapshot} room={room} send={send} begin={value => { choice = value; }} now={0} confirm={(_title, _body, action) => action()} />);
  fireEvent.click(screen.getByText('疯狂判定'));
  fireEvent.click(screen.getByRole('button', { name: '选择疯狂裁定对象' })); act(() => choice!.complete(['s2']));
  fireEvent.change(screen.getByRole('textbox', { name: '疯狂行为证据' }), { target: { value: '公开否认指定身份' } });
  fireEvent.click(screen.getByRole('button', { name: '提交疯狂判定' }));
  expect(send).toHaveBeenCalledWith({ type: 'judgeMadness', id: 's2', text: '公开否认指定身份', intentId: expect.any(String) });
});

it('公开得知死亡的呆瓜可选择存活目标并用稳定intent提交',()=>{
  const snapshot=playerSnapshot({phase:'day',dayStage:'complete',myRole:{roleId:'Klutz',faction:'good'},dayAbilities:[{role:'klutz',epoch:'death-1',remaining:1,publiclyDead:true}],dawn:{day:1,deathIds:['s1']}});
  snapshot.seats[0]!.alive=false;snapshot.script!.roles.push('Klutz');
  const send=vi.fn(()=>true);let selection:Parameters<BeginSelection>[0]|undefined;
  render(<DeclarationPanel snapshot={snapshot} room={room} send={send} begin={value=>{selection=value;}} now={0}/>);
  fireEvent.click(screen.getByRole('button',{name:'公开声明角色'}));expect(selection?.eligible).toContain('Klutz');act(()=>selection!.complete(['Klutz']));
  fireEvent.click(screen.getByRole('button',{name:'呆瓜选择目标'}));expect(selection?.eligible).not.toContain('s1');act(()=>selection!.complete(['s2']));
  fireEvent.click(screen.getByRole('button',{name:'确认呆瓜选择'}));expect(send).toHaveBeenCalledWith({type:'klutzClaim',id:'s2',intentId:expect.any(String)});
});

it('哲学家获取的私访能力使用本席元数据和新能力epoch',()=>{
  const snapshot=playerSnapshot({phase:'day',myRole:{roleId:'Philosopher',abilityRoleId:'Savant',faction:'good'},dayAbilities:[{role:'savant',epoch:'chosen-savant',remaining:1,usedToday:false}]});
  const send=vi.fn(()=>true);render(<DeclarationPanel snapshot={snapshot} room={room} send={send} begin={()=>{}} now={0}/>);
  fireEvent.click(screen.getByRole('button',{name:'私下询问信息'}));expect(send).toHaveBeenCalledWith({type:'privateVisit',key:'savant',intentId:expect.any(String)});
});
