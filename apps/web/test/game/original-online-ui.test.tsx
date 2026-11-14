// @vitest-environment jsdom
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { act, cleanup, fireEvent, render, screen, within } from '@testing-library/react';
import { GameRoom } from '../../src/features/game/GameRoom';
import { MyRolePanel } from '../../src/features/game/panels/MyRolePanel';
import { VotingPanel } from '../../src/features/game/day/VotingPanel';
import { DirectTargetAction } from '../../src/features/game/night/DirectTargetAction';
import { hostSnapshot as fixtureHost, pairAction, snapshotStore } from '../fixtures/snapshots';
import type { GameAdapter, NightAction, RoomMember, StorytellerSnapshot } from '../../src/features/game/model';
import type { RoomEntry } from '../../src/shared/types';
import { ACTIVE_ROOM_KEY } from '../../src/shared/types';

const mocks = vi.hoisted(() => ({ network: vi.fn(), notify: vi.fn() }));
vi.mock('../../src/features/game/adapter/createRemoteAdapter', () => ({ createRemoteAdapter: mocks.network }));
vi.mock('../../src/shared/ui/useToast', async importOriginal => ({ ...await importOriginal<typeof import('../../src/shared/ui/useToast')>(), useToast: () => ({ notify: mocks.notify, toast: null }) }));

const room: RoomEntry = { id: '654321', title: '原工作台联机', viewer: 'storyteller', mode: 'created', profile: { id: 'online-host', username: 'traveler', displayName: '旅人', email: '', createdAt: 1 } };
const network = { connection: 'connected' as const, busy: false, enabledRoleIds: ['Washerwoman', 'Librarian', 'Investigator', 'Poisoner', 'Imp'] };
function hostSnapshot(): StorytellerSnapshot {
  return { ...fixtureHost(), viewer: 'storyteller', network, secretSeats: [], queue: [],  };
}
function information(): NightAction {
  return { id: 'server-information', actorId: 's1', roleId: 'Washerwoman', mode: 'M1', stage: 'decision', status: 'active', canAnswer: true, targets: [], roleTargets: [], targetCount: 0, roleCount: 0, eligiblePlayers: [], eligibleRoles: [], decision: { ...pairAction().decision!, id: 'server-information' }, informationChoice: { players: ['s2', 's4'], roleId: 'Librarian', eligiblePlayers: [['s2'], ['s4']], eligiblePairs: [['s2', 's4']], eligibleRoles: ['Librarian'], ready: true } };
}
beforeEach(() => {
  sessionStorage.clear(); mocks.network.mockReset(); mocks.notify.mockReset();
  vi.stubGlobal('ResizeObserver', class { observe() {} disconnect() {} });
  Object.defineProperty(HTMLElement.prototype, 'scrollIntoView', { configurable: true, value: vi.fn() });
  Object.defineProperty(HTMLDialogElement.prototype, 'showModal', { configurable: true, value() { this.setAttribute('open', ''); } });
  Object.defineProperty(HTMLDialogElement.prototype, 'close', { configurable: true, value() { this.removeAttribute('open'); } });
  vi.spyOn(window, 'scrollTo').mockImplementation(() => {});
});
afterEach(() => { cleanup(); vi.restoreAllMocks(); vi.unstubAllGlobals(); });

it('uses the server preset candidates instead of offering duplicate or full-category roles', () => {
  const store = snapshotStore(fixtureHost({ phase: 'setup', presetCandidates: [{ seat: 1, roles: ['Imp'] }] }));
  mocks.network.mockReturnValue(store.adapter);
  render(<GameRoom room={room} onLeave={() => {}} onProfile={() => {}} />);
  fireEvent.click(screen.getByRole('button', { name: /^1号，/ }));
  expect((screen.getByRole('button', { name: /^小恶魔：/ }) as HTMLButtonElement).disabled).toBe(false);
  expect(screen.queryByRole('button', { name: /^洗衣妇：/ })).toBeNull();
  fireEvent.click(screen.getByRole('button', { name: /^小恶魔：/ }));
  const panel = within(screen.getByRole('region', { name: '角色与对局操作' }));
  expect(panel.getByRole<HTMLButtonElement>('button', { name: '提交' }).disabled).toBe(false);
  act(() => store.replace(fixtureHost({ phase: 'setup', presetCandidates: [{ seat: 1, roles: ['Librarian'] }] })));
  const submit = panel.queryByRole<HTMLButtonElement>('button', { name: '提交' });
  expect(submit === null || submit.disabled).toBe(true);
  if (submit) fireEvent.click(submit);
  expect(store.commands).toEqual([]);
});

it('revalidates the open distribution review after another room update', () => {
  const initial = fixtureHost({ phase: 'setup' });
  const store = snapshotStore(initial); mocks.network.mockReturnValue(store.adapter);
  render(<GameRoom room={room} onLeave={() => {}} onProfile={() => {}} />);
  fireEvent.click(screen.getByRole('button', { name: /核对并分发角色/ }));
  act(() => store.replace({ ...initial, checklist: [{ text: '玩家已全部入座', done: false }] }));
  expect((screen.getByRole('button', { name: '确认分发' }) as HTMLButtonElement).disabled).toBe(true);
  fireEvent.click(screen.getByRole('button', { name: '确认分发' }));
  expect(store.commands).toEqual([]);
});

it.each([
  { name: 'the selected role is removed', candidates: [{ seat: 1, roles: ['Librarian'] }] },
  { name: 'the seat is no longer eligible for presets', candidates: [] },
])('invalidates the confirmed preset before submission when $name', ({ candidates }) => {
  const initial = fixtureHost({ phase: 'setup', presetCandidates: [{ seat: 1, roles: ['Imp'] }] });
  const store = snapshotStore(initial);
  mocks.network.mockReturnValue(store.adapter);
  render(<GameRoom room={room} onLeave={() => {}} onProfile={() => {}} />);
  fireEvent.click(screen.getByRole('button', { name: /^1号，/ }));
  fireEvent.click(screen.getByRole('button', { name: /^小恶魔：/ }));
  const panel = within(screen.getByRole('region', { name: '角色与对局操作' }));
  expect((panel.getByRole('button', { name: '提交' }) as HTMLButtonElement).disabled).toBe(false);
  act(() => store.replace({ ...initial, presetCandidates: candidates }));
  const submit = panel.queryByRole<HTMLButtonElement>('button', { name: '提交' });
  expect(submit === null || submit.disabled).toBe(true);
  expect(store.commands).toEqual([]);
});

it('closes the review on the dealt snapshot and never shows provisional role information as a popup', () => {
  const initial = fixtureHost({ phase: 'setup' });
  const store = snapshotStore(initial); mocks.network.mockReturnValue(store.adapter);
  render(<GameRoom room={room} onLeave={() => {}} onProfile={() => {}} />);
  fireEvent.click(screen.getByRole('button', { name: /核对并分发角色/ }));
  act(() => store.replace({ ...initial, rolesDealt: true, lifecycle: 'ready' }));
  expect(screen.queryByRole('dialog')).toBeNull();
  expect(screen.getByRole('button', { name: /进入首夜/ })).toBeTruthy();
});

it('mounts the original remote workbench tabs, queue and three-token card with linked selection and response-based success', async () => {
  const store = snapshotStore({ ...hostSnapshot(), queue: [information()] });
  let resolve: (() => void) | undefined;
  const dispatch = vi.fn<GameAdapter['dispatch']>(command => {
    if (command.type === 'resolve') return new Promise<void>(done => { resolve = done; });
    if (command.type !== 'selectInformation' || command.key !== 'players') return;
    const snapshot = store.adapter.getSnapshot();
    if (!('queue' in snapshot)) return;
    const current = snapshot.queue[0]!;
    const players: [string | null, string | null] = [command.ids?.[0] ?? null, command.ids?.[1] ?? null];
    store.replace({ ...snapshot, queue: [{ ...current, informationChoice: { ...current.informationChoice!, players,
      ready: players.every(Boolean) && !!current.informationChoice?.roleId,
    } }] });
  });
  const adapter: GameAdapter = { ...store.adapter, dispatch };
  mocks.network.mockReturnValue(adapter);
  render(<GameRoom room={room} onLeave={() => {}} onProfile={() => {}} />);
  expect(mocks.network).toHaveBeenCalledWith(room, expect.any(Function));
  for (const name of ['对局状态', '房间成员', '剧本信息', '对局设置', '能力决策', '全局日志', '聊天室']) expect(screen.getByRole('tab', { name })).toBeTruthy();
  fireEvent.click(screen.getByRole('tab', { name: '能力决策' }));
  expect(screen.getByText('夜晚行动队列')).toBeTruthy();
  fireEvent.click(screen.getByRole('button', { name: '选择 2 名玩家' }));
  expect(screen.getByRole('button', { name: '选择 2 名玩家' }).textContent).toMatch(/2号 · 玩家2.*4号 · 玩家4/);
  fireEvent.click(screen.getByRole('button', { name: /^2号，/ }));
  expect(dispatch).toHaveBeenLastCalledWith({ type: 'selectInformation', actionId: 'server-information', key: 'players', ids: ['s4'] });
  fireEvent.click(screen.getByRole('button', { name: /^2号，/ }));
  expect(dispatch).toHaveBeenLastCalledWith(expect.objectContaining({ type: 'selectInformation', actionId: 'server-information', key: 'players', ids: expect.arrayContaining(['s2', 's4']) }));
  expect(dispatch).not.toHaveBeenCalledWith(expect.objectContaining({ type: 'resolve' }));
  expect(screen.getByRole('tab', { name: '对局状态' }).getAttribute('aria-selected')).toBe('true');
  fireEvent.click(screen.getByRole('button', { name: '发送信息' }));
  expect(dispatch).toHaveBeenCalledWith({ type: 'resolve', actionId: 'server-information' });
  const submitted = screen.getByRole('region', { name: '已提交信息' });
  expect(within(submitted).getAllByRole('listitem')).toHaveLength(3);
  expect(within(submitted).getByText('图书管理员')).toBeTruthy();
  expect(screen.queryByRole('button', { name: '发送信息' })).toBeNull();
  expect(mocks.notify).not.toHaveBeenCalledWith('信息已发送', 'success');
  await act(async () => { resolve!(); });
  expect(mocks.notify).toHaveBeenCalledWith('信息已发送', 'success');
  expect(screen.queryByText(/演示：/)).toBeNull();
});

it('keeps online setup and waiting role views free of local demo progression controls', () => {
  const snapshot = { ...hostSnapshot(), viewer: 'player' as const, phase: 'setup' as const, myRole: undefined, selfSeatId: 's1' };
  const props = { room: { ...room, viewer: 'player' as const }, snapshot, send: vi.fn(() => true), begin: vi.fn(), now: 1 };
  const view = render(<MyRolePanel {...props} />);
  expect(screen.getByText('角色尚未分发')).toBeTruthy();
  expect(screen.queryByText('演示：由说书人完成准备')).toBeNull();
  view.rerender(<MyRolePanel {...props} snapshot={{ ...snapshot, phase: 'night', myRole: { roleId: 'Washerwoman', faction: 'good' } }} />);
  expect(screen.queryByText(/演示：/)).toBeNull();
  expect(screen.queryByText('本地演示：体验其他技能交互')).toBeNull();
});

it('allows an unseated online member to sit and follows the server viewer after seating', () => {
  let snapshot = { ...hostSnapshot(), viewer: 'spectator' as 'spectator' | 'player', phase: 'setup' as 'setup' | 'night', selfSeatId: undefined as string | undefined, myRole: undefined as { roleId: string; faction: 'good' } | undefined };
  snapshot.seats = snapshot.seats.map((seat, index) => index === 1 ? { ...seat, playerId: undefined, name: undefined } : seat);
  const listeners = new Set<() => void>(); const dispatch = vi.fn();
  mocks.network.mockReturnValue({ getSnapshot: () => snapshot, subscribe: (listener: () => void) => { listeners.add(listener); return () => listeners.delete(listener); }, dispatch, clear: vi.fn(), dispose: vi.fn() });
  render(<GameRoom room={{ ...room, viewer: 'spectator' }} onLeave={() => {}} onProfile={() => {}} />);
  fireEvent.click(screen.getByRole('button', { name: /^2号，空座位/ }));
  expect(dispatch).toHaveBeenCalledWith(expect.objectContaining({ type: 'sit', id: 's2' }));
  act(() => { snapshot = { ...snapshot, viewer: 'player', phase: 'night', selfSeatId: 's2', myRole: { roleId: 'Washerwoman', faction: 'good' } }; listeners.forEach(listener => listener()); });
  expect(screen.getByRole('tab', { name: '我的角色' })).toBeTruthy();
  expect(screen.queryByText('观众席')).toBeNull();
  expect(document.querySelector('.identity-badge')?.textContent).toBe('玩家');
});

function setupMembers(): RoomMember[] {
  return [
    { id: 'online-host', name: '旅人', seat: null, host: true, storyteller: true, self: true },
    { id: 'p2', name: '玩家2', seat: 2, host: false, storyteller: false, self: false },
    { id: 'late', name: '迟到玩家', seat: null, host: false, storyteller: false, self: false },
  ];
}
function setupSnapshot(members = setupMembers()) {
  const base = hostSnapshot();
  return { ...base, phase: 'setup' as const, roomMembers: members, seats: base.seats.map((seat, index) => index === 2 ? { ...seat, playerId: undefined, name: undefined } : seat) };
}
function mountOnline(snapshot: ReturnType<typeof setupSnapshot>, viewer: 'storyteller' | 'player' = 'storyteller') {
  const state = viewer === 'storyteller' ? snapshot : { ...snapshot, viewer: 'player' as const };
  const dispatch = vi.fn();
  mocks.network.mockReturnValue({ getSnapshot: () => state, subscribe: () => () => {}, dispatch, clear: vi.fn(), dispose: vi.fn() });
  render(<GameRoom room={{ ...room, viewer }} onLeave={() => {}} onProfile={() => {}} />);
  return dispatch;
}

it('lets the storyteller arrange and unseat members from the room members tab', () => {
  const dispatch = mountOnline(setupSnapshot());
  fireEvent.click(screen.getByRole('tab', { name: '房间成员' }));
  expect(screen.getByText('迟到玩家')).toBeTruthy();
  fireEvent.click(screen.getByRole('button', { name: '安排迟到玩家入座' }));
  expect(screen.getByRole('tab', { name: '对局状态' }).getAttribute('aria-selected')).toBe('true');
  expect(screen.getByText('为「迟到玩家」选择座位')).toBeTruthy();
  fireEvent.click(screen.getByRole('button', { name: /^3号，空座位/ }));
  expect(dispatch).not.toHaveBeenCalledWith(expect.objectContaining({ type: 'assignSeat' }));
  expect(screen.queryByRole('button', { name: '确定' })).toBeNull();
  fireEvent.click(within(screen.getByRole('region', { name: '角色与对局操作' })).getByRole('button', { name: '提交' }));
  expect(dispatch).toHaveBeenCalledWith({ type: 'assignSeat', id: 'late', value: 3 });
  expect(screen.getByRole('tab', { name: '房间成员' }).getAttribute('aria-selected')).toBe('true');
  fireEvent.click(screen.getByRole('button', { name: '将玩家2移出座位' }));
  fireEvent.click(screen.getByRole('button', { name: '确认' }));
  expect(dispatch).toHaveBeenCalledWith({ type: 'removePlayer', id: '2' });
});

it('shows the room member list to players without management controls', () => {
  mountOnline(setupSnapshot([
    { id: 'online-host', name: '旅人', seat: null, host: true, storyteller: true, self: false },
    { id: 'p2', name: '玩家2', seat: 2, host: false, storyteller: false, self: true },
    { id: 'late', name: '迟到玩家', seat: null, host: false, storyteller: false, self: false },
  ]), 'player');
  fireEvent.click(screen.getByRole('tab', { name: '房间成员' }));
  expect(screen.getByText('迟到玩家')).toBeTruthy();
  expect(screen.queryByRole('button', { name: /安排.*入座/ })).toBeNull();
  expect(screen.queryByRole('button', { name: /移出/ })).toBeNull();
  expect(screen.queryByRole('button', { name: '解散房间' })).toBeNull();
});

it('lets the room host dissolve the room from the members tab', () => {
  const dispatch = mountOnline(setupSnapshot());
  fireEvent.click(screen.getByRole('tab', { name: '房间成员' }));
  fireEvent.click(screen.getByRole('button', { name: '解散房间' }));
  const dialog = document.querySelector('dialog[open]') as HTMLElement;
  expect(within(dialog).getByText('解散后所有成员将回到大厅，房间不再可用。')).toBeTruthy();
  fireEvent.click(within(dialog).getByRole('button', { name: '确认' }));
  expect(dispatch).toHaveBeenCalledWith({ type: 'close' });
});

it('lets a non-storyteller room host kick a member but not manage seats', () => {
  const dispatch = mountOnline(setupSnapshot([
    { id: 'online-host', name: '旅人', seat: null, host: true, storyteller: false, self: true },
    { id: 'storyteller', name: '说书人', seat: null, host: false, storyteller: true, self: false },
    { id: 'p2', name: '玩家2', seat: 2, host: false, storyteller: false, self: false },
  ]), 'player');
  fireEvent.click(screen.getByRole('tab', { name: '房间成员' }));
  expect(screen.queryByRole('button', { name: /安排.*入座/ })).toBeNull();
  expect(screen.queryByRole('button', { name: '将玩家2移出座位' })).toBeNull();
  fireEvent.click(screen.getByRole('button', { name: '将玩家2移出房间' }));
  fireEvent.click(screen.getByRole('button', { name: '确认' }));
  expect(dispatch).toHaveBeenCalledWith({ type: 'kick', id: 'p2' });
});

it('does not offer leave to the host or storyteller', () => {
  mountOnline(setupSnapshot());
  fireEvent.click(screen.getByRole('tab', { name: '房间成员' }));
  expect(screen.queryByRole('button', { name: '离开房间' })).toBeNull();
});

it('lets a member leave the room without reporting it as a removal', () => {
  const onLeave = vi.fn(); const onRemoved = vi.fn(); const dispatch = vi.fn();
  const snapshot = { ...setupSnapshot([
    { id: 'online-host', name: '旅人', seat: null, host: true, storyteller: true, self: false },
    { id: 'p2', name: '玩家2', seat: 2, host: false, storyteller: false, self: true },
  ]), viewer: 'player' as const };
  mocks.network.mockReturnValue({ getSnapshot: () => snapshot, subscribe: () => () => {}, dispatch, clear: vi.fn(), dispose: vi.fn() });
  sessionStorage.setItem(ACTIVE_ROOM_KEY, JSON.stringify(room));
  render(<GameRoom room={{ ...room, viewer: 'player' }} onLeave={onLeave} onProfile={() => {}} onRemoved={onRemoved} />);
  fireEvent.click(screen.getByRole('tab', { name: '房间成员' }));
  fireEvent.click(screen.getByRole('button', { name: '离开房间' }));
  const dialog = document.querySelector('dialog[open]') as HTMLElement;
  fireEvent.click(within(dialog).getByRole('button', { name: '确认' }));
  expect(dispatch).toHaveBeenCalledWith({ type: 'leave' });
  const removal = mocks.network.mock.calls.at(-1)![1] as (reason: 'kicked') => void;
  removal('kicked');
  expect(onLeave).toHaveBeenCalled();
  expect(onRemoved).not.toHaveBeenCalled();
  expect(sessionStorage.getItem(ACTIVE_ROOM_KEY)).toBeNull();
});

it('lets the backend determine execution without exposing a manual no-death override', () => {
  const send = vi.fn(() => true);
  render(<VotingPanel room={room} snapshot={{ ...hostSnapshot(), phase: 'day', dayStage: 'execution' }} send={send} begin={vi.fn()} now={1} />);
  expect(screen.queryByRole('button', { name: '处决，但未死亡' })).toBeNull();
  fireEvent.click(screen.getByRole('button', { name: '结算处决' }));
  expect(send).toHaveBeenCalledWith({ type: 'execute' });
});

it('keeps player-owned target decisions waiting on the storyteller and allows explicit storyteller-owned successors', () => {
  const snapshot = hostSnapshot();
  const action: NightAction = { ...information(), roleId: 'Poisoner', mode: 'M3', stage: 'choose', targetCount: 1, eligiblePlayers: ['s1'], canAnswer: false };
  const props = { action, snapshot, host: true, send: vi.fn(() => true), begin: vi.fn(), now: 1 };
  const view = render(<DirectTargetAction {...props} />);
  expect(screen.queryByRole('button', { name: '选择一名玩家' })).toBeNull();
  view.rerender(<DirectTargetAction {...props} action={{ ...action, canAnswer: true }} />);
  expect(screen.getByRole('button', { name: '选择一名玩家' })).toBeTruthy();
});
