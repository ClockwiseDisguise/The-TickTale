// @vitest-environment jsdom
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { act, cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { GameRoom } from '../../src/features/game/GameRoom';
import * as network from '../../src/features/game/adapter/createRemoteAdapter';
import { hostSnapshot, playerSnapshot, snapshotStore, targetAction } from '../fixtures/snapshots';
import type { RoomEntry } from '../../src/shared/types';

const room: RoomEntry = {
  id: '123456', title: '导航测试', viewer: 'storyteller', mode: 'created',
  profile: { id: 'navigation-user', username: 'tester', displayName: '旅人', email: 'test@example.test', createdAt: 1 },
};
beforeEach(() => {
  sessionStorage.clear();
  vi.spyOn(network,'createRemoteAdapter').mockImplementation(entry=>snapshotStore(entry.viewer==='storyteller'?hostSnapshot({phase:'setup',secretSeats:[]}):playerSnapshot({myRole:{roleId:'Fortuneteller',faction:'good'},myAction:targetAction()})).adapter);
  vi.stubGlobal('ResizeObserver', class { observe() {} disconnect() {} });
  Object.defineProperty(HTMLElement.prototype, 'scrollIntoView', { configurable: true, value: vi.fn() });
  vi.spyOn(window, 'scrollTo').mockImplementation(() => {});
});
afterEach(() => { cleanup(); vi.restoreAllMocks(); vi.unstubAllGlobals(); });
it('removes stale draft targets and closes a picker when decision permission is revoked',async()=>{
 const action=targetAction();const store=snapshotStore(playerSnapshot({myAction:action,myRole:{roleId:'Fortuneteller',faction:'good'}}));vi.mocked(network.createRemoteAdapter).mockReturnValue(store.adapter);
 render(<GameRoom room={{...room,viewer:'player'}} onLeave={()=>{}} onProfile={()=>{}}/>);
 fireEvent.click(screen.getByRole('button',{name:'选择 2 名玩家'}));
 fireEvent.click(screen.getByRole('button',{name:/^1号，/}));
 fireEvent.click(screen.getByRole('button',{name:/^2号，/}));
 expect(screen.getByText(/待确定 2 \/ 2/)).toBeTruthy();
 act(()=>store.replace(playerSnapshot({myAction:{...action,eligiblePlayers:['s2','s3']},myRole:{roleId:'Fortuneteller',faction:'good'}})));
 expect(screen.getByText(/待确定 1 \/ 2/)).toBeTruthy();
 expect((screen.getByRole('button',{name:'确定'}) as HTMLButtonElement).disabled).toBe(true);
 expect((screen.getByRole('button',{name:'1号，玩家1，不可选择'}) as HTMLButtonElement).disabled).toBe(true);
 expect(await screen.findByText(/可选范围已更新/)).toBeTruthy();
 act(()=>store.replace(playerSnapshot({myAction:{...action,canAnswer:false},myRole:{roleId:'Fortuneteller',faction:'good'}})));
 expect(screen.queryByRole('button',{name:'取消'})).toBeNull();
 expect(store.commands.filter(command=>command.type!=='tick')).toEqual([]);
});

it('places display settings after the room status and retains the avatar choice across tabs', () => {
  render(<GameRoom room={{ ...room, mode: 'joined' }} onLeave={() => {}} onProfile={() => {}} />);
  const trigger = screen.getByRole('button', { name: '座位显示设置' });
  expect(trigger.closest('.room-heading__title')).not.toBeNull();
  expect(trigger.closest('.room-heading__status')?.firstElementChild?.textContent).toBe('已连接服务器');
  expect(screen.getByRole('region', { name: '对局静态展示' }).querySelector('[aria-label="座位显示设置"]')).toBeNull();
  fireEvent.click(trigger);
  const toggle = screen.getByRole('switch', { name: '显示玩家头像' });
  expect(toggle.getAttribute('aria-checked')).toBe('false');
  expect(screen.getByRole('button', { name: /^1号，/ }).querySelector('.seat-avatar-default')).toBeNull();
  fireEvent.click(toggle);
  fireEvent.click(screen.getByRole('tab', { name: '剧本信息' }));
  fireEvent.click(screen.getByRole('tab', { name: '对局状态' }));
  expect(screen.getByRole('switch', { name: '显示玩家头像' }).getAttribute('aria-checked')).toBe('true');
  expect(screen.getByRole('button', { name: /^1号，/ }).querySelector('.seat-avatar-default')).not.toBeNull();
});

it('replaces or removes a single role draft and presets only the confirmed role', async () => {
  const store=snapshotStore(hostSnapshot({phase:'setup',secretSeats:[]}));vi.mocked(network.createRemoteAdapter).mockReturnValue(store.adapter);
  render(<GameRoom room={room} onLeave={() => {}} onProfile={() => {}} />);
  const seat = screen.getByRole('button', { name: '1号，玩家1' });
  seat.focus();
  fireEvent.click(seat);
  expect(screen.getByRole('tab', { name: '剧本信息' }).getAttribute('aria-selected')).toBe('true');
  const librarian = screen.getByRole('button', { name: /^图书管理员：/ });
  const washerwoman = screen.getByRole('button', { name: /^洗衣妇：/ });
  fireEvent.click(washerwoman);
  fireEvent.click(librarian);
  expect(screen.getByText(/待确定 1 \/ 1/)).toBeTruthy();
  fireEvent.click(librarian);
  expect((screen.getByRole('button', { name: '确定' }) as HTMLButtonElement).disabled).toBe(true);
  fireEvent.click(washerwoman);
  fireEvent.click(librarian);
  expect(store.commands).toEqual([]);
  fireEvent.click(screen.getByRole('button', { name: '确定' }));
  expect(screen.getByRole('tab', { name: '对局状态' }).getAttribute('aria-selected')).toBe('true');
  expect(store.commands).toEqual([]);
  const review = screen.getByRole('region', { name: '角色与对局操作' });
  expect(review.textContent).toContain('图书管理员');
  fireEvent.click(within(review).getByRole('button', { name: '提交' }));
  expect(store.commands).toEqual([{type:'preset',id:'s1',text:'Librarian'}]);
  expect(screen.getByRole('button',{name:'1号，玩家1'})).toBeTruthy();
  act(()=>store.replace(hostSnapshot({phase:'setup',secretSeats:[{id:'s1',trueRole:'Librarian',perceivedRole:'Librarian',trueFaction:'good',drunk:false,poisoned:false}]})));
  expect(screen.getByRole('button',{name:'1号，玩家1，图书管理员'})).toBeTruthy();
  await waitFor(() => expect(document.activeElement).toBe(screen.getByRole('region', { name: '对局静态展示' })));
});

it('restores the tab with two confirmed targets and submits them only from the action panel', async () => {
  const store = snapshotStore(playerSnapshot({ myRole: { roleId: 'Fortuneteller', faction: 'good' }, myAction: targetAction() }));
  vi.mocked(network.createRemoteAdapter).mockReturnValue(store.adapter);
  render(<GameRoom room={{ ...room, viewer: 'player', mode: 'joined' }} onLeave={() => {}} onProfile={() => {}} />);
  fireEvent.click(screen.getByRole('tab', { name: '剧本信息' }));
  const trigger = screen.getByRole('button', { name: '选择 2 名玩家' });
  const originalContent = screen.getByRole('tabpanel', { name: '剧本信息' });
  const actionContent = screen.getByRole('tabpanel', { name: '我的角色' });
  originalContent.scrollTop = 230;
  actionContent.scrollTop = 140;
  trigger.focus();
  fireEvent.click(trigger);
  for (const name of ['剧本信息', '房间成员']) {
    const otherTab = screen.getByRole('tab', { name });
    fireEvent.click(otherTab);
    expect(screen.getByRole('tab', { name: '对局状态' }).getAttribute('aria-selected')).toBe('true');
  }
  const first = screen.getByRole('button', { name: '1号，玩家1' });
  fireEvent.click(first);
  const confirm = screen.getByRole('button', { name: '确定' }) as HTMLButtonElement;
  expect(confirm.disabled).toBe(true);
  fireEvent.click(screen.getByRole('button', { name: '2号，玩家2' }));
  fireEvent.click(first);
  expect(confirm.disabled).toBe(true);
  fireEvent.click(screen.getByRole('button', { name: '3号，玩家3' }));
  expect(confirm.disabled).toBe(false);
  expect(store.commands.filter(command => command.type !== 'tick')).toEqual([]);
  fireEvent.click(confirm);
  expect(store.commands.filter(command => command.type !== 'tick')).toEqual([]);
  expect(trigger.textContent).toContain('2号 · 玩家2');
  expect(trigger.textContent).toContain('3号 · 玩家3');
  expect(screen.getByRole('tab', { name: '剧本信息' }).getAttribute('aria-selected')).toBe('true');
  await waitFor(() => expect(document.activeElement).toBe(trigger));
  expect(originalContent.scrollTop).toBe(230);
  expect(actionContent.scrollTop).toBe(140);
  fireEvent.click(within(actionContent).getByRole('button', { name: '确认选择' }));
  expect(store.commands.filter(command => command.type !== 'tick')).toEqual([{ type: 'submitAction', actionId: 'target-1', ids: ['s2', 's3'], roleIds: [] }]);
});

it.each(['players', 'roles'] as const)('fits the title mask and animates it out for an unfinished %s selection', async kind => {
  render(<GameRoom room={kind === 'players' ? { ...room, viewer: 'player', mode: 'joined' } : room} onLeave={() => {}} onProfile={() => {}} />);
  if (kind === 'players') {
    fireEvent.click(screen.getByRole('button', { name: '选择 2 名玩家' }));
    fireEvent.click(screen.getByRole('button', { name: /^1号，/ }));
    expect(screen.getByText(/待确定 1 \/ 2/)).toBeTruthy();
  } else {
    fireEvent.click(screen.getByRole('button', { name: '1号，玩家1' }));
    fireEvent.click(screen.getByRole('button', { name: /^图书管理员：/ }));
  }
  const prompt = screen.getByRole('button', { name: '取消' }).closest<HTMLElement>('.selection-banner')!;
  expect(prompt.classList.contains('selection-banner--inline')).toBe(false);
  await waitFor(() => expect(prompt.style.height).toBe('44px'));
  fireEvent.click(screen.getByRole('button', { name: '取消' }));
  expect(screen.queryByText(kind === 'players' ? '已取消玩家选择' : '已取消角色选择')).toBeNull();
  expect(screen.queryByRole('button', { name: '取消' })).toBeNull();
  const closingBanner = document.querySelector('.selection-banner--exiting');
  expect(closingBanner).toBeTruthy();
  if (kind === 'players') {
    expect(screen.getByRole('button', { name: '选择 2 名玩家' }).querySelectorAll('.game-seat--empty')).toHaveLength(2);
    expect(document.querySelector('.game-seat--selected')).toBeNull();
  } else expect(screen.getByRole('tab', { name: '剧本信息' }).getAttribute('aria-selected')).toBe('true');
  await waitFor(() => expect(document.querySelector('.selection-banner')).toBeNull());
  fireEvent.click(screen.getByRole('tab', { name: '房间成员' }));
  expect(screen.getByRole('tab', { name: '房间成员' }).getAttribute('aria-selected')).toBe('true');
});

it('preserves a prior bluff draft on cancel and submits only the three confirmed roles', () => {
  const action = targetAction();
  const eligibleRoles = ['Washerwoman', 'Librarian', 'Investigator', 'Empath'];
  const bluffs = {
    ...action, roleId: '__bluffs', roleCount: 3, targetCount: 0, eligibleRoles, eligiblePlayers: [],
    roleTargets: ['Washerwoman'],
    decision: { ...action.decision!, type: 'bluffs' as const, kind: 'storyteller' as const,
      ownerSeat: undefined, min: 3, max: 3, roles: ['washerwoman', 'librarian', 'investigator', 'empath'] },
  };
  const store = snapshotStore(hostSnapshot({ queue: [bluffs] }));
  vi.mocked(network.createRemoteAdapter).mockReturnValue(store.adapter);
  render(<GameRoom room={room} onLeave={() => {}} onProfile={() => {}} />);
  fireEvent.click(screen.getByRole('tab', { name: '能力决策' }));
  const trigger = screen.getByRole('button', { name: '选择 3 个角色' });
  fireEvent.click(trigger);
  fireEvent.click(screen.getByRole('button', { name: /^图书管理员：/ }));
  fireEvent.click(screen.getByRole('button', { name: '取消' }));
  fireEvent.click(trigger);
  expect(screen.getByText(/待确定 1 \/ 3/)).toBeTruthy();
  fireEvent.click(screen.getByRole('button', { name: /^图书管理员：/ }));
  fireEvent.click(screen.getByRole('button', { name: /^调查员：/ }));
  fireEvent.click(screen.getByRole('button', { name: /^共情者：/ }));
  expect(screen.getByText(/待确定 3 \/ 3/)).toBeTruthy();
  expect(store.commands.filter(command => command.type !== 'tick')).toEqual([]);
  fireEvent.click(screen.getByRole('button', { name: '确定' }));
  expect(store.commands.filter(command => command.type !== 'tick')).toEqual([]);
  expect(trigger.textContent).toMatch(/洗衣妇.*图书管理员.*调查员/);
  fireEvent.click(within(screen.getByRole('tabpanel', { name: '能力决策' })).getByRole('button', { name: '确认选择' }));
  expect(store.commands.filter(command => command.type !== 'tick')).toEqual([
    { type: 'submitAction', actionId: bluffs.id, roleIds: ['Washerwoman', 'Librarian', 'Investigator'] },
  ]);
});

it.each(['information','registration'] as const)('holds the typed %s role answer for submission from the right panel',async kind=>{
 const value={type:'playerRole',player:{seat:2,alive:true},role:'empath'};
 const allowed=[{role:'imp',team:'demon' as const},{role:'empath',team:'townsfolk' as const}];
 const action={...targetAction(),stage:'decision' as const,decision:{...targetAction().decision!,kind:'storyteller' as const,ownerSeat:undefined,...(kind==='information'?{type:'information' as const,information:{type:'information' as const,shape:'role' as const,field:'role' as const,editable:true,targets:[2],roles:['empath','imp'],value}}:{type:'registerPlayer' as const,registration:{player:2,allowed}})}};
 const store=snapshotStore(hostSnapshot({queue:[action]}));vi.mocked(network.createRemoteAdapter).mockReturnValue(store.adapter);
 render(<GameRoom room={room} onLeave={()=>{}} onProfile={()=>{}}/>);
 fireEvent.click(screen.getByRole('tab',{name:'能力决策'}));
 const trigger=screen.getByRole('button',{name:kind==='information'?/选择告知角色/:/选择登记角色/});trigger.focus();fireEvent.click(trigger);
 expect(screen.getByRole('tab',{name:'剧本信息'}).getAttribute('aria-selected')).toBe('true');
 expect((screen.getByRole('button',{name:/^图书管理员：/}) as HTMLButtonElement).disabled).toBe(true);
 fireEvent.click(screen.getByRole('button',{name:/^小恶魔：/}));
 expect(store.commands.filter(command=>command.type!=='tick')).toEqual([]);
 fireEvent.click(screen.getByRole('button',{name:'确定'}));
 expect(screen.getByRole('tab',{name:'对局状态'}).getAttribute('aria-selected')).toBe('true');
 expect(screen.getByRole('tab',{name:'能力决策'}).getAttribute('aria-selected')).toBe('true');
 expect(store.commands.filter(command=>command.type!=='tick')).toEqual([]);
 fireEvent.click(within(screen.getByRole('tabpanel',{name:'能力决策'})).getByRole('button',{name:kind === 'information' ? '发送信息' : '确认登记'}));
 expect(store.commands.filter(command=>command.type!=='tick')).toEqual([{type:'answer',actionId:action.id,answer:kind==='information'?{...value,role:'imp'}:allowed[0]}]);
});
