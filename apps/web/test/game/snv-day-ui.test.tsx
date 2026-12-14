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
  fireEvent.change(screen.getByRole('textbox', { name: '提问内容' }), { target: { value: '2号是恶魔吗？' } });
  fireEvent.click(screen.getByRole('button', { name: '向说书人提问' }));
  expect(send).toHaveBeenCalledWith({ type: 'privateVisit', key: 'artist', text: '2号是恶魔吗？', intentId: expect.any(String) });
  const command = send.mock.calls[0];
  expect(screen.queryByRole('button', { name: '重新提交' })).toBeNull();
  view.rerender(<DeclarationPanel {...props} snapshot={{ ...snapshot, network: { ...snapshot.network, busy: true } }} />);
  view.rerender(<DeclarationPanel {...props} snapshot={{ ...snapshot, resolving: true }} />);
  view.rerender(<DeclarationPanel {...props} snapshot={{ ...snapshot, network: { ...snapshot.network, commandFailure: 1 } }} />);
  view.unmount(); render(<DeclarationPanel {...props} />);
  expect(screen.getByText('2号是恶魔吗？')).toBeTruthy();
  fireEvent.click(screen.getByRole('button', { name: '重新提交' }));
  expect(send.mock.calls.at(-1)).toEqual(command);
  expect(screen.getByText('等说书人回复')).toBeTruthy();
});

it('旧版私访回执只恢复同一能力的问题，收到答复后不再重试', () => {
  const snapshot = playerSnapshot({ phase: 'day', myRole: { roleId: 'Artist', faction: 'good' },
    dayAbilities: [{ role: 'artist', epoch: 'visit-1', remaining: 1 }] });
  const key = 'private-visit:1:s1:1:visit-1';
  sessionStorage.setItem(key, JSON.stringify({ type: 'privateVisit', key: 'artist', text: '2号是善良的吗？', intentId: 'old-visit' }));
  const props = { snapshot, room, send: vi.fn(() => true), begin() {}, now: 0 };
  const view = render(<DeclarationPanel {...props} />);
  expect(screen.getByText('2号是善良的吗？')).toBeTruthy();
  expect(screen.getByText('等说书人回复')).toBeTruthy();
  view.rerender(<DeclarationPanel {...props} snapshot={{ ...snapshot, dayAbilities: [{ role: 'artist', epoch: 'visit-1', remaining: 0 }] }} />);
  expect(sessionStorage.getItem(key)).toBeNull();
  expect(screen.queryByText('等说书人回复')).toBeNull();
  expect(screen.queryByRole('button', { name: '重新提交' })).toBeNull();
});
it('说书人可以通过施加者专属疯狂卡针对被洗脑玩家发起疯狂裁定', () => {
  const base = hostSnapshot({ phase: 'day', dayStage: 'chat', round: 1 });
  const snapshot = {
    ...base,
    secretSeats: base.secretSeats.map((s, i) => i === 5 ? { ...s, trueRole: 'Cerenovus' } : s),
    journal: [{
      id: 'j-mad-1', seq: 1, day: 1, phase: 'night' as const, category: 'ability' as const, audience: { kind: 'seat' as const, seat: 2 },
      event: { type: 'information.received' as const, channel: 'ability' as const, recipientSeat: 2, actualMessage: { type: 'madness' as const, source: 'cerenovus' as const, role: 'washerwoman', untilDawn: 2 } },
    }],
  };
  const send = vi.fn(() => true);
  render(<DecisionsPanel snapshot={snapshot} room={room} send={send} begin={() => {}} now={0} confirm={(_title, _body, action) => action()} />);
  expect(screen.getByRole('tab', { name: /洗脑师/ })).toBeTruthy();
  expect(screen.queryByRole('textbox', { name: '疯狂行为证据' })).toBeNull();
  fireEvent.click(screen.getByRole('button', { name: '裁定是否处决' }));
  expect(send).toHaveBeenCalledWith({ type: 'judgeMadness', id: 's2', intentId: expect.any(String) });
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
  fireEvent.click(screen.getByRole('button',{name:'私访说书人'}));expect(send).toHaveBeenCalledWith({type:'privateVisit',key:'savant',intentId:expect.any(String)});
  expect(screen.getByText('等说书人回复')).toBeTruthy();
});
