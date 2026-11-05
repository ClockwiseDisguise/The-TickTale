// @vitest-environment jsdom
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { act, cleanup, fireEvent, render, screen } from '@testing-library/react';
import { GameRoom } from '../src/features/game/GameRoom';
import { MyRolePanel } from '../src/features/game/GamePanels';
import { VotingPanel } from '../src/features/game/VotingPanel';
import { DirectTargetAction } from '../src/features/game/night/DirectTargetAction';
import { createDemoAdapter } from '../src/features/game/demoAdapter';
import type { GameAdapter, NightAction, StorytellerSnapshot } from '../src/features/game/model';
import type { RoomEntry } from '../src/shared/types';

const mocks = vi.hoisted(() => ({ remote: vi.fn(), notify: vi.fn() }));
vi.mock('../src/features/game/remoteAdapter', () => ({ createRemoteAdapter: mocks.remote }));
vi.mock('../src/shared/ui', async importOriginal => ({ ...await importOriginal<typeof import('../src/shared/ui')>(), useToast: () => ({ notify: mocks.notify, toast: null }) }));

const room: RoomEntry = { id: '654321', title: '原工作台联机', viewer: 'storyteller', demo: false, mode: 'created', profile: { id: 'online-host', username: 'traveler', displayName: '旅人', email: '', createdAt: 1 } };
const remote = { connection: 'connected' as const, busy: false, enabledRoleIds: ['Washerwoman', 'Librarian', 'Investigator', 'Poisoner', 'Imp'] };
function hostSnapshot(): StorytellerSnapshot {
  return { ...createDemoAdapter({ ...room, demo: true, mode: 'preview', scenario: 'night' }).getSnapshot(), viewer: 'storyteller', remote, secretSeats: [], queue: [], decisions: [], publishLogs: false };
}
function information(): NightAction {
  return { id: 'server-information', actorId: 's1', roleId: 'Washerwoman', mode: 'M1', stage: 'decision', status: 'active', canAnswer: true, targets: [], roleTargets: [], targetCount: 0, roleCount: 0, eligiblePlayers: [], eligibleRoles: [], informationChoice: { players: ['s2', 's4'], roleId: 'Librarian', eligiblePlayers: [['s2'], ['s4']], eligibleRoles: ['Librarian'], ready: true } };
}
beforeEach(() => {
  sessionStorage.clear(); mocks.remote.mockReset(); mocks.notify.mockReset();
  vi.stubGlobal('ResizeObserver', class { observe() {} disconnect() {} });
  Object.defineProperty(HTMLElement.prototype, 'scrollIntoView', { configurable: true, value: vi.fn() });
  Object.defineProperty(HTMLDialogElement.prototype, 'showModal', { configurable: true, value() { this.setAttribute('open', ''); } });
  Object.defineProperty(HTMLDialogElement.prototype, 'close', { configurable: true, value() { this.removeAttribute('open'); } });
  vi.spyOn(window, 'scrollTo').mockImplementation(() => {});
});
afterEach(() => { cleanup(); vi.restoreAllMocks(); vi.unstubAllGlobals(); });

it('mounts the original remote workbench tabs, queue and three-token card with linked selection and response-based success', async () => {
  const snapshot = { ...hostSnapshot(), queue: [information()] };
  let resolve: (() => void) | undefined;
  const dispatch = vi.fn((command: { type: string }) => command.type === 'resolve' ? new Promise<void>(done => { resolve = done; }) : undefined);
  const adapter: GameAdapter = { getSnapshot: () => snapshot, subscribe: () => () => {}, dispatch, clear: vi.fn(), dispose: vi.fn() };
  mocks.remote.mockReturnValue(adapter);
  render(<GameRoom room={room} onLeave={() => {}} onProfile={() => {}} />);
  expect(mocks.remote).toHaveBeenCalledWith(room);
  for (const name of ['对局状态', '剧本信息', '对局设置', '能力决策', '全局日志', '聊天室']) expect(screen.getByRole('tab', { name })).toBeTruthy();
  fireEvent.click(screen.getByRole('tab', { name: '能力决策' }));
  expect(screen.getByText('夜晚行动队列')).toBeTruthy();
  expect(document.querySelectorAll('.pair-information-action .information-slot')).toHaveLength(3);
  fireEvent.click(screen.getByRole('button', { name: /选择第一名玩家/ }));
  fireEvent.click(screen.getByRole('button', { name: /^2号，/ }));
  expect(dispatch).toHaveBeenLastCalledWith(expect.objectContaining({ type: 'selectInformation', actionId: 'server-information', key: 'player1', id: 's2' }));
  expect(screen.getByRole('tab', { name: '对局状态' }).getAttribute('aria-selected')).toBe('true');
  fireEvent.click(screen.getByRole('button', { name: '发送信息' }));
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
  mocks.remote.mockReturnValue({ getSnapshot: () => snapshot, subscribe: (listener: () => void) => { listeners.add(listener); return () => listeners.delete(listener); }, dispatch, clear: vi.fn(), dispose: vi.fn() });
  render(<GameRoom room={{ ...room, viewer: 'spectator' }} onLeave={() => {}} onProfile={() => {}} />);
  fireEvent.click(screen.getByRole('button', { name: /^2号，空座位/ }));
  expect(dispatch).toHaveBeenCalledWith(expect.objectContaining({ type: 'sit', id: 's2' }));
  act(() => { snapshot = { ...snapshot, viewer: 'player', phase: 'night', selfSeatId: 's2', myRole: { roleId: 'Washerwoman', faction: 'good' } }; listeners.forEach(listener => listener()); });
  expect(screen.getByRole('tab', { name: '我的角色' })).toBeTruthy();
  expect(screen.queryByText('观众席')).toBeNull();
  expect(document.querySelector('.identity-badge')?.textContent).toBe('玩家');
});

it('lets the storyteller seat a waiting member from an empty seat before the game starts', () => {
  const base = hostSnapshot();
  const snapshot = { ...base, phase: 'setup' as const, seats: base.seats.map((seat, index) => index === 1 ? { ...seat, playerId: undefined, name: undefined } : seat), unseatedPlayers: [{ id: 'late', name: '迟到玩家' }] };
  const dispatch = vi.fn();
  mocks.remote.mockReturnValue({ getSnapshot: () => snapshot, subscribe: () => () => {}, dispatch, clear: vi.fn(), dispose: vi.fn() });
  render(<GameRoom room={room} onLeave={() => {}} onProfile={() => {}} />);
  fireEvent.click(screen.getByTitle('2号 · 空座位'));
  fireEvent.click(screen.getByRole('button', { name: '安排迟到玩家入座' }));
  expect(dispatch).toHaveBeenCalledWith({ type: 'assignSeat', id: 'late', value: 2 });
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
