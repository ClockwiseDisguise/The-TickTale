// @vitest-environment jsdom
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { act, cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { GameRoom } from '../../src/features/game/GameRoom';
import * as network from '../../src/features/game/adapter/createRemoteAdapter';
import { mockResizeObserver, mockScrollIntoView } from '../fixtures/browser';
import { mockDialogMethods } from '../fixtures/dialog';
import { hostSnapshot, playerSnapshot, snapshotStore, targetAction } from '../fixtures/snapshots';
import type { RoomEntry } from '../../src/shared/types';
import type { RoomSnapshot } from '../../src/features/game/model';
import { ToastViewport } from '../../src/shared/ui/ToastViewport';
import { clearToasts } from '../../src/shared/ui/useToast';

const room: RoomEntry = {
  id: '123456', title: '导航测试', viewer: 'storyteller', mode: 'created',
  profile: { id: 'navigation-user', username: 'tester', displayName: '旅人', email: 'test@example.test', createdAt: 1 },
};
beforeEach(() => {
  sessionStorage.clear();
  vi.spyOn(network,'createRemoteAdapter').mockImplementation(entry=>snapshotStore(entry.viewer==='storyteller'?hostSnapshot({phase:'setup',secretSeats:[]}):playerSnapshot({myRole:{roleId:'Fortuneteller',faction:'good'},myAction:targetAction()})).adapter);
  mockResizeObserver();
  mockScrollIntoView();
  vi.spyOn(window, 'scrollTo').mockImplementation(() => {});
});
afterEach(() => { cleanup(); clearToasts(); vi.restoreAllMocks(); vi.unstubAllGlobals(); });

it('confirms feedback navigation during a game and allows cancellation', () => {
  mockDialogMethods();
  const open = vi.fn();
  const store = snapshotStore(hostSnapshot({ phase: 'day', storytellerKind: 'human' }));
  render(<GameRoom room={room} adapterFactory={() => store.adapter} onLeave={() => {}} onProfile={() => {}} onFeedback={open} />);
  for (const choice of ['取消', '确认']) {
    fireEvent.click(screen.getByLabelText(/个人菜单/));
    fireEvent.click(screen.getByText('反馈广场'));
    expect(open).not.toHaveBeenCalled();
    fireEvent.click(within(screen.getByRole('dialog', { name: '前往反馈广场' })).getByText(choice));
  }
  expect(open).toHaveBeenCalledTimes(1);
});

function mountCompact(snapshot: RoomSnapshot) {
  vi.stubGlobal('matchMedia', (query: string) => ({ matches: query === '(max-width: 900px)', addEventListener() {}, removeEventListener() {} }));
  const store = snapshotStore(snapshot);
  vi.mocked(network.createRemoteAdapter).mockReturnValue(store.adapter);
  const view = render(<GameRoom room={{ ...room, viewer: snapshot.viewer }} onLeave={() => {}} onProfile={() => {}} />);
  const nav = within(screen.getByRole('navigation', { name: '房间主导航' }));
  return { ...store, ...view, nav };
}

it('reopens an ongoing night on decisions and restores the selected panel after closing menu settings', () => {
  const store = snapshotStore(hostSnapshot({ phase: 'night', rolesDealt: true }));
  render(<GameRoom room={room} adapterFactory={() => store.adapter} onLeave={() => {}} onProfile={() => {}} />);
  expect(screen.getByRole('tab', { name: '能力决策' }).getAttribute('aria-selected')).toBe('true');
  fireEvent.click(screen.getByRole('tab', { name: '全局日志' }));
  fireEvent.click(screen.getByRole('button', { name: '菜单' }));
  fireEvent.click(screen.getByRole('button', { name: '对局设置' }));
  fireEvent.click(screen.getByRole('button', { name: '关闭对局设置' }));
  expect(screen.getByRole('tab', { name: '全局日志' }).getAttribute('aria-selected')).toBe('true');
});

it('leaves the settings tab after losing storyteller authority instead of rendering a blank panel', () => {
  const store = snapshotStore(hostSnapshot({ phase: 'setup', storytellerKind: 'human', isRoomHost: true }));
  render(<GameRoom room={room} adapterFactory={() => store.adapter} onLeave={() => {}} onProfile={() => {}} />);
  expect(screen.getByRole('tab', { name: '对局设置' }).getAttribute('aria-selected')).toBe('true');

  act(() => store.replace(playerSnapshot({ phase: 'setup', storytellerKind: 'human', isRoomHost: false })));

  expect(screen.queryByRole('tab', { name: '对局设置' })).toBeNull();
  expect(screen.getByRole('tab', { name: '我的角色' }).getAttribute('aria-selected')).toBe('true');
  expect(screen.getByRole('heading', { name: '洗衣妇', level: 2 })).toBeTruthy();
});

it('opens the compact seats tab from the preset guide even after browsing the script', () => {
  const initial = hostSnapshot({ phase: 'setup', canRandomize: false });
  const store = mountCompact(initial);
  fireEvent.click(store.nav.getByRole('button', { name: '圆桌' }));
  fireEvent.click(screen.getByRole('tab', { name: '剧本' }));
  fireEvent.click(store.nav.getByRole('button', { name: '设置' }));
  const guide = { name: '点击座位预设角色' };
  fireEvent.click(screen.getByRole('button', guide));
  expect(screen.getByRole('tab', { name: '座位', selected: true })).toBeTruthy();
  expect(screen.getByRole('button', { name: /^1号，/ })).toBeTruthy();
  expect(store.commands.filter(command => command.type !== 'tick')).toEqual([]);

  fireEvent.click(store.nav.getByRole('button', { name: '设置' }));
  act(() => store.replace({ ...initial, rolesDealt: true }));
  expect(screen.queryByRole('button', guide)).toBeNull();
});

it.each([
  [/^洗衣妇：/, ''],
  [/^图书管理员：/, 'Librarian'],
] as const)('手机端重选当前角色清除预设，选其他角色直接替换（%s）', (name, text) => {
  const snapshot = hostSnapshot({ phase: 'setup', presetCandidates: [{ seat: 1, roles: ['Washerwoman', 'Librarian'] }] });
  snapshot.secretSeats[0]!.presetRole = 'Washerwoman';
  const store = mountCompact(snapshot);
  fireEvent.click(store.nav.getByRole('button', { name: '圆桌' }));
  fireEvent.click(screen.getByRole('button', { name: /^1号，/ }));
  fireEvent.click(screen.getByRole('button', { name }));
  expect(store.commands.filter(command => command.type === 'preset')).toEqual([{ type: 'preset', id: 's1', text }]);
  expect(screen.getByRole('tab', { name: '座位', selected: true })).toBeTruthy();
});

it('drops a compact preset picker when the storyteller authority is revoked', () => {
  const store = mountCompact(hostSnapshot({ phase: 'setup', presetCandidates: [{ seat: 1, roles: ['Washerwoman'] }] }));
  fireEvent.click(store.nav.getByRole('button', { name: '圆桌' }));
  fireEvent.click(screen.getByRole('button', { name: /^1号，/ }));
  expect(store.container.querySelector('.mobile-selection-banner')?.textContent).toContain('预设角色');
  act(() => store.replace(playerSnapshot({ phase: 'setup', isRoomHost: false, selfSeatId: undefined })));
  const stalePreset = store.container.querySelector('button.script-role:not(:disabled)');
  if (stalePreset) fireEvent.click(stalePreset);
  expect(store.commands.some(command => command.type === 'preset')).toBe(false);
  expect(store.container.querySelector('.mobile-selection-banner')).toBeNull();
  expect(store.nav.getByRole<HTMLButtonElement>('button', { name: '角色' }).disabled).toBe(false);
});

it('drops a compact AI seat picker when the AI room host authority is revoked', () => {
  const initial = playerSnapshot({ phase: 'setup', storytellerKind: 'ai', isRoomHost: true });
  initial.roomMembers[0] = { ...initial.roomMembers[0]!, host: true };
  initial.seats[1] = { ...initial.seats[1]!, playerId: undefined, name: undefined };
  const store = mountCompact(initial);
  fireEvent.click(store.nav.getByRole('button', { name: '圆桌' }));
  fireEvent.click(screen.getByRole('tab', { name: '房间管理' }));
  fireEvent.click(screen.getByRole('button', { name: '选择空座位添加 AI' }));
  expect(store.container.querySelector('.mobile-selection-banner')?.textContent).toContain('选择 AI 玩家的空座位');
  act(() => store.replace({ ...initial, isRoomHost: false, roomMembers: initial.roomMembers.map(member => ({ ...member, host: !member.self && member.seat === 3 })) }));
  const staleSeat = store.container.querySelector('button.game-seat--eligible');
  if (staleSeat) fireEvent.click(staleSeat);
  expect(store.commands.some(command => command.type === 'addAiAtSeat')).toBe(false);
  expect(store.container.querySelector('.mobile-selection-banner')).toBeNull();
  expect(store.nav.getByRole<HTMLButtonElement>('button', { name: '角色' }).disabled).toBe(false);
});

it('returns to voting when a compact nomination picker loses its source form', () => {
  const initial = playerSnapshot({ phase: 'day', dayStage: 'nominations' });
  const store = mountCompact(initial);
  fireEvent.click(store.nav.getByRole('button', { name: '投票' }));
  const source = screen.getByRole('button', { name: '你想提名谁？' });
  fireEvent.click(source);
  fireEvent.click(screen.getByRole('button', { name: /^2号，/ }));
  expect(screen.getByRole('button', { name: '完成返回' })).toBeTruthy();
  act(() => store.replace({ ...initial, dayStage: 'vote', nomination: { actorId: 's3', targetId: 's4', order: ['s1', 's2'], cursor: 0, votes: {} } }));
  expect(source.isConnected).toBe(false);
  expect(screen.queryByRole('button', { name: '完成返回' })).toBeNull();
  expect(store.nav.getByRole('button', { name: '投票' }).getAttribute('aria-current')).toBe('page');
  fireEvent.click(screen.getByRole('button', { name: '举手' }));
  expect(store.commands.filter(command => command.type !== 'tick').map(command => command.type)).toEqual(['vote']);
});

it('天亮后说书人先看白天决策，引导只切页，主持自行开放提名', () => {
  const initial = hostSnapshot({ phase: 'night' });
  const store = snapshotStore(initial);
  vi.mocked(network.createRemoteAdapter).mockReturnValue(store.adapter);
  render(<GameRoom room={room} onLeave={() => {}} onProfile={() => {}} />);
  const day = { ...initial, phase: 'day' as const, dayStage: 'chat' as const };
  act(() => store.replace(day));
  expect(screen.getByRole('tab', { name: '能力决策' }).getAttribute('aria-selected')).toBe('true');
  fireEvent.click(screen.getByRole('button', { name: '前往提名' }));
  expect(screen.getByRole('tab', { name: '提名投票' }).getAttribute('aria-selected')).toBe('true');
  expect(screen.getByRole('button', { name: '开放提名' })).toBeTruthy();
  expect(store.commands.filter(command => command.type !== 'tick')).toEqual([]);
  fireEvent.click(screen.getByRole('tab', { name: '能力决策' }));
  act(() => store.replace({ ...day, dayStage: 'nominations' }));
  expect(screen.getByRole('tab', { name: '提名投票' }).getAttribute('aria-selected')).toBe('true');
  fireEvent.click(screen.getByRole('tab', { name: '能力决策' }));
  expect(screen.queryByRole('button', { name: '前往提名' })).toBeNull();
});

it('窄屏重新进入白天讨论时显示决策，手动选中的投票页在刷新时保持不变', () => {
  const day = hostSnapshot({ phase: 'day', dayStage: 'chat', rolesDealt: true });
  const store = mountCompact(day);
  expect(store.nav.getByRole('button', { name: '决策' }).getAttribute('aria-current')).toBe('page');
  fireEvent.click(screen.getByRole('button', { name: '前往提名' }));
  act(() => store.replace({ ...day, deadline: 1000 }));
  expect(store.nav.getByRole('button', { name: '投票' }).getAttribute('aria-current')).toBe('page');
});

it('requires an explicit pick for the sole required player and keeps that draft synchronized', () => {
  const base = targetAction('Poisoner');
  const action = { ...base, targetCount: 1, eligiblePlayers: ['s2'], decision: { ...base.decision!, min: 1, max: 1, candidates: [2] } };
  const store = snapshotStore(playerSnapshot({ myAction: action }));
  vi.mocked(network.createRemoteAdapter).mockReturnValue(store.adapter);
  render(<GameRoom room={{ ...room, viewer: 'player' }} onLeave={() => {}} onProfile={() => {}} />);
  const choice = screen.getByRole('button', { name: '选择一名玩家' });
  expect(choice.querySelector('.game-seat--empty')).toBeTruthy();
  expect((screen.getByRole('button', { name: '确认选择' }) as HTMLButtonElement).disabled).toBe(true);
  fireEvent.click(choice);
  fireEvent.click(screen.getByRole('button', { name: /^2号，/ }));
  expect(choice.textContent).toContain('2号 玩家2');
  expect(screen.getByRole('button', { name: /^2号，/ }).getAttribute('aria-pressed')).toBe('true');
  expect(store.commands.filter(command => command.type !== 'tick')).toEqual([]);
});

it('restores the pre-edit local draft when cancellation happens while disconnected', () => {
  const action = { ...targetAction(), targets: ['s1'] };
  const initial = playerSnapshot({ myAction: action });
  const store = snapshotStore(initial);
  vi.mocked(network.createRemoteAdapter).mockReturnValue(store.adapter);
  render(<GameRoom room={{ ...room, viewer: 'player' }} onLeave={() => {}} onProfile={() => {}} />);
  const choice = screen.getByRole('button', { name: '选择 2 名玩家' });
  fireEvent.click(choice);
  fireEvent.click(screen.getByRole('button', { name: /^2号，/ }));
  expect(choice.textContent).toContain('2号 玩家2');
  act(() => store.replace({ ...initial, network: { ...initial.network, connection: 'disconnected' } }));
  expect(screen.queryByRole('button', { name: '取消' })).toBeNull();
  expect(choice.textContent).toContain('1号 玩家1');
  expect(choice.textContent).not.toContain('2号 玩家2');
  expect(choice.querySelectorAll('.game-seat--empty')).toHaveLength(1);
  expect(store.commands.filter(command => command.type !== 'tick')).toEqual([]);
});

it('confirms a Tinker death ruling directly from the daytime Tinker card', () => {
  mockDialogMethods();
  const base = hostSnapshot({ phase: 'day', dayStage: 'chat' });
  const withTinker = { ...base, secretSeats: base.secretSeats.map((s, i) => i === 2 ? { ...s, trueRole: 'Tinker' } : s) };
  const store = snapshotStore(withTinker);
  vi.mocked(network.createRemoteAdapter).mockReturnValue(store.adapter);
  render(<GameRoom room={room} onLeave={() => {}} onProfile={() => {}} />);
  fireEvent.click(screen.getByRole('tab', { name: '能力决策' }));
  fireEvent.click(screen.getByRole('button', { name: '裁定修补匠死亡' }));
  fireEvent.click(within(screen.getByRole('dialog')).getByRole('button', { name: '确认' }));
  expect(store.commands.filter(command => command.type !== 'tick')).toEqual([{ type: 'storytellerKill', id: 's3' }]);
});

it('updates the action draft on every seat click and submits only from the right panel', () => {
  const store = snapshotStore(playerSnapshot({ myRole: { roleId: 'Fortuneteller', faction: 'good' }, myAction: targetAction() }));
  vi.mocked(network.createRemoteAdapter).mockReturnValue(store.adapter);
  render(<GameRoom room={{ ...room, viewer: 'player', mode: 'joined' }} onLeave={() => {}} onProfile={() => {}} />);
  const choice = screen.getByRole('button', { name: '选择 2 名玩家' });
  const submit = within(screen.getByRole('tabpanel', { name: '我的角色' })).getByRole<HTMLButtonElement>('button', { name: '确认选择' });
  fireEvent.click(choice);
  fireEvent.click(screen.getByRole('button', { name: '1号，玩家1' }));
  expect(choice.textContent).toContain('1号 玩家1');
  expect(choice.querySelectorAll('.game-seat--empty')).toHaveLength(1);
  expect(submit.disabled).toBe(true);
  expect(screen.queryByRole('button', { name: '确定' })).toBeNull();
  fireEvent.click(screen.getByRole('button', { name: '2号，玩家2' }));
  expect(choice.textContent).toContain('2号 玩家2');
  expect(submit.disabled).toBe(false);
  expect(store.commands.filter(command => command.type !== 'tick')).toEqual([]);
  fireEvent.click(submit);
  expect(store.commands.filter(command => command.type !== 'tick')).toEqual([
    { type: 'submitAction', actionId: 'target-1', ids: ['s1', 's2'], roleIds: [] },
  ]);
  expect(screen.queryByRole('button', { name: '取消' })).toBeNull();
});

it('removes stale draft targets and closes a picker when decision permission is revoked',async()=>{
 render(<ToastViewport />);
 const action=targetAction();const store=snapshotStore(playerSnapshot({myAction:action,myRole:{roleId:'Fortuneteller',faction:'good'}}));vi.mocked(network.createRemoteAdapter).mockReturnValue(store.adapter);
 render(<GameRoom room={{...room,viewer:'player'}} onLeave={()=>{}} onProfile={()=>{}}/>);
 fireEvent.click(screen.getByRole('button',{name:'选择 2 名玩家'}));
 fireEvent.click(screen.getByRole('button',{name:/^1号，/}));
 fireEvent.click(screen.getByRole('button',{name:/^2号，/}));
 expect(screen.getByRole('button',{name:'选择 2 名玩家'}).textContent).toMatch(/1号 玩家1.*2号 玩家2/);
 act(()=>store.replace(playerSnapshot({myAction:{...action,eligiblePlayers:['s2','s3']},myRole:{roleId:'Fortuneteller',faction:'good'}})));
 expect(screen.getByRole('button',{name:'选择 2 名玩家'}).textContent).not.toContain('1号 玩家1');
 expect((screen.getByRole('button',{name:'确认选择'}) as HTMLButtonElement).disabled).toBe(true);
 expect((screen.getByRole('button',{name:'1号，玩家1，不可选择'}) as HTMLButtonElement).disabled).toBe(true);
 expect(await within(document.querySelector('.toast-viewport')!).findByText('可选范围已更新，已清除失效的选择。')).toBeTruthy();
 expect(within(screen.getByRole('tabpanel',{name:'我的角色'})).queryByText(/可选范围已更新/)).toBeNull();
 act(()=>store.replace(playerSnapshot({myAction:{...action,canAnswer:false},myRole:{roleId:'Fortuneteller',faction:'good'}})));
 expect(screen.queryByRole('button',{name:'取消'})).toBeNull();
 expect(store.commands.filter(command=>command.type!=='tick')).toEqual([]);
});

it('turns avatars off when the room confirms storyteller access after the initial player snapshot', () => {
  const store = snapshotStore(playerSnapshot({ phase: 'setup' }));
  vi.mocked(network.createRemoteAdapter).mockReturnValue(store.adapter);
  render(<GameRoom room={{ ...room, viewer: 'player' }} onLeave={() => {}} onProfile={() => {}} />);
  fireEvent.click(screen.getByRole('button', { name: '菜单' }));
  const toggle = () => screen.getByRole('switch', { name: '显示玩家头像' });
  expect(toggle().getAttribute('aria-checked')).toBe('true');
  act(() => store.replace(hostSnapshot({ phase: 'setup' })));
  expect(toggle().getAttribute('aria-checked')).toBe('false');
});

it.each([
  { viewer: 'storyteller', simulation: false },
  { viewer: 'player', simulation: true },
] as const)('places the common menu in the right-hand room controls and retains the avatar choice across tabs ($viewer, simulation=$simulation)', ({ viewer, simulation }) => {
  render(<GameRoom room={{ ...room, viewer, mode: 'joined' }} simulation={simulation} onLeave={() => {}} onProfile={() => {}} />);
  const trigger = screen.getByRole('button', { name: '菜单' });
  expect(trigger.closest('.room-heading__meta')).not.toBeNull();
  expect(document.querySelector('.room-heading__status')?.textContent).toBe('已连接');
  expect(screen.getByRole('region', { name: '对局静态展示' }).querySelector('[aria-label="菜单"]')).toBeNull();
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

it('presets a role on selection and immediately returns to the seat view', async () => {
  const store=snapshotStore(hostSnapshot({phase:'setup',secretSeats:[]}));vi.mocked(network.createRemoteAdapter).mockReturnValue(store.adapter);
  render(<GameRoom room={room} onLeave={() => {}} onProfile={() => {}} />);
  const seat = screen.getByRole('button', { name: '1号，玩家1' });
  seat.focus();
  fireEvent.click(seat);
  expect(screen.getByRole('tab', { name: '剧本信息' }).getAttribute('aria-selected')).toBe('true');
  fireEvent.click(screen.getByRole('button', { name: /^图书管理员：/ }));
  expect(store.commands).toEqual([{type:'preset',id:'s1',text:'Librarian'}]);
  expect(screen.getByRole('tab', { name: '对局状态' }).getAttribute('aria-selected')).toBe('true');
  expect(screen.queryByRole('region', { name: '待提交的选择' })).toBeNull();
  expect(screen.getByRole('button',{name:'1号，玩家1'})).toBeTruthy();
  act(()=>store.replace(hostSnapshot({phase:'setup',secretSeats:[{id:'s1',trueRole:'Librarian',perceivedRole:'Librarian',trueFaction:'good',drunk:false,poisoned:false}]})));
  expect(screen.getByRole('button',{name:'1号，玩家1，图书管理员'})).toBeTruthy();
  await waitFor(() => expect(document.activeElement).toBe(screen.getByRole('region', { name: '对局静态展示' })));
});

it('returns immediately when choosing the existing preset again', () => {
  const snapshot=hostSnapshot({phase:'setup'});
  snapshot.secretSeats[0]!.presetRole='Librarian';
  const store=snapshotStore(snapshot);vi.mocked(network.createRemoteAdapter).mockReturnValue(store.adapter);
  render(<GameRoom room={room} onLeave={() => {}} onProfile={() => {}} />);
  fireEvent.click(screen.getByRole('button', { name: /^1号，/ }));
  fireEvent.click(screen.getByRole('button', { name: /^图书管理员：/ }));
  expect(store.commands).toEqual([{type:'preset',id:'s1',text:'Librarian'}]);
  expect(screen.getByRole('tab', { name: '对局状态' }).getAttribute('aria-selected')).toBe('true');
});

it('keeps selecting targets in the locked tab until the action panel submits and restores the tab', async () => {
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
  for (const name of ['剧本信息', '房间管理']) {
    const otherTab = screen.getByRole('tab', { name });
    fireEvent.click(otherTab);
    expect(screen.getByRole('tab', { name: '对局状态' }).getAttribute('aria-selected')).toBe('true');
  }
  const first = screen.getByRole('button', { name: '1号，玩家1' });
  fireEvent.click(first);
  const submit = within(actionContent).getByRole<HTMLButtonElement>('button', { name: '确认选择' });
  expect(submit.disabled).toBe(true);
  expect(trigger.textContent).toContain('1号 玩家1');
  fireEvent.click(screen.getByRole('button', { name: '2号，玩家2' }));
  fireEvent.click(first);
  expect(submit.disabled).toBe(true);
  fireEvent.click(screen.getByRole('button', { name: '3号，玩家3' }));
  expect(submit.disabled).toBe(false);
  expect(store.commands.filter(command => command.type !== 'tick')).toEqual([]);
  expect(trigger.textContent).toContain('2号 玩家2');
  expect(trigger.textContent).toContain('3号 玩家3');
  expect(screen.getByRole('tab', { name: '对局状态' }).getAttribute('aria-selected')).toBe('true');
  expect(originalContent.scrollTop).toBe(230);
  expect(actionContent.scrollTop).toBe(140);
  fireEvent.click(submit);
  expect(store.commands.filter(command => command.type !== 'tick')).toEqual([{ type: 'submitAction', actionId: 'target-1', ids: ['s2', 's3'], roleIds: [] }]);
  expect(screen.getByRole('tab', { name: '剧本信息' }).getAttribute('aria-selected')).toBe('true');
  await waitFor(() => expect(document.activeElement).toBe(screen.getByRole('region', { name: '角色与对局操作' })));
});

it.each(['players', 'roles'] as const)('cancels an unfinished %s selection without leaving navigation locked', async kind => {
  const store = snapshotStore(kind === 'players'
    ? playerSnapshot({ myRole: { roleId: 'Fortuneteller', faction: 'good' }, myAction: targetAction() })
    : hostSnapshot({ phase: 'setup', presetCandidates: [{ seat: 1, roles: ['Washerwoman'] }] }));
  vi.mocked(network.createRemoteAdapter).mockReturnValue(store.adapter);
  render(<GameRoom room={kind === 'players' ? { ...room, viewer: 'player', mode: 'joined' } : room} onLeave={() => {}} onProfile={() => {}} />);
  if (kind === 'players') {
    fireEvent.click(screen.getByRole('button', { name: '选择 2 名玩家' }));
    fireEvent.click(screen.getByRole('button', { name: /^1号，/ }));
  } else fireEvent.click(screen.getByRole('button', { name: /^1号，/ }));
  fireEvent.click(screen.getByRole('button', { name: '取消' }));
  expect(screen.queryByRole('button', { name: '取消' })).toBeNull();
  expect(store.commands.filter(command => command.type !== 'tick')).toEqual([]);
  if (kind === 'players') {
    expect(screen.getByRole('button', { name: '选择 2 名玩家' }).querySelectorAll('.game-seat--empty')).toHaveLength(2);
    expect(document.querySelector('.game-seat--selected')).toBeNull();
  } else expect(screen.getByRole('tab', { name: '剧本信息' }).getAttribute('aria-selected')).toBe('true');
  await waitFor(() => expect(document.querySelector('.selection-banner')).toBeNull());
  fireEvent.click(screen.getByRole('tab', { name: '房间管理' }));
  expect(screen.getByRole('tab', { name: '房间管理' }).getAttribute('aria-selected')).toBe('true');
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
  expect(trigger.textContent).toContain('洗衣妇');
  expect(trigger.textContent).not.toContain('图书管理员');
  fireEvent.click(screen.getByRole('button', { name: /^图书管理员：/ }));
  fireEvent.click(screen.getByRole('button', { name: /^调查员：/ }));
  fireEvent.click(screen.getByRole('button', { name: /^共情者：/ }));
  expect(store.commands.filter(command => command.type !== 'tick')).toEqual([]);
  expect(trigger.textContent).toMatch(/洗衣妇.*图书管理员.*调查员/);
  fireEvent.click(within(screen.getByRole('tabpanel', { name: '能力决策' })).getByRole('button', { name: '确认发送' }));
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
 const trigger=screen.getByRole('button',{name:kind==='information'?/选择告知角色/:/选择视作的角色/});trigger.focus();fireEvent.click(trigger);
 expect(screen.getByRole('tab',{name:'剧本信息'}).getAttribute('aria-selected')).toBe('true');
 expect((screen.getByRole('button',{name:/^图书管理员：/}) as HTMLButtonElement).disabled).toBe(true);
 fireEvent.click(screen.getByRole('button',{name:/^小恶魔：/}));
 expect(store.commands.filter(command=>command.type!=='tick')).toEqual([]);
 expect(trigger.textContent).toContain('小恶魔');
 expect(screen.getByRole('tab',{name:'剧本信息'}).getAttribute('aria-selected')).toBe('true');
 expect(screen.getByRole('tab',{name:'能力决策'}).getAttribute('aria-selected')).toBe('true');
 expect(store.commands.filter(command=>command.type!=='tick')).toEqual([]);
 fireEvent.click(within(screen.getByRole('tabpanel',{name:'能力决策'})).getByRole('button',{name:kind === 'information' ? '确认发送' : '确认行动'}));
 expect(screen.queryByRole('button',{name:'取消'})).toBeNull();
 expect(store.commands.filter(command=>command.type!=='tick')).toEqual([{type:'answer',actionId:action.id,answer:kind==='information'?{...value,role:'imp'}:allowed[0]}]);
});
