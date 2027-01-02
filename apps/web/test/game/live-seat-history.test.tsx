// @vitest-environment jsdom
import { StrictMode } from 'react';
import { act, fireEvent, render, screen, within } from '@testing-library/react';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import type { SimulationOperation, SimulationState } from '@ticktale/protocol';
import { GameRoom } from '../../src/features/game/GameRoom';
import { GuestExit } from '../../src/features/single-player/guest';
import { LiveProvider } from '../../src/features/single-player/live-storytelling/context';
import { SimulationSession } from '../../src/features/single-player/session';
import { cleanupGameRoom, mockGameRoomBrowser } from '../fixtures/gameRoom';
import { hostSnapshot, networkSnapshot, room, snapshotStore, targetAction } from '../fixtures/snapshots';

const hint = '点击座位，可查看和展示该玩家的历史信息。';
const button = (name: string | RegExp) => screen.getByRole('button', { name });
const hintKey = 'ticktale.guest.seatHistoryHintSeen';
beforeEach(() => { mockGameRoomBrowser(); localStorage.setItem('ticktale.live.presentation', 'hold'); localStorage.removeItem(hintKey); });
afterEach(() => { cleanupGameRoom(); localStorage.removeItem('ticktale.live.presentation'); localStorage.removeItem(hintKey); });

function mount(guest = true, phone = false, phase: 'night' | 'day' = 'night') {
  vi.stubGlobal('matchMedia', (query: string) => ({
    matches: phone && query === '(max-width: 900px)', addEventListener() {}, removeEventListener() {},
  }));
  const state: SimulationState = { id: 'live', mode: 'live-storytelling', hostId: 'host', actors: [],
    clockNow: 0, tasks: [], snapshot: { ...networkSnapshot(), game: { id: 'game', phase, dayStage: 'chat', dayNumber: 1,
      lifecycle: 'running', busy: false, players: [], actions: [], journalHead: 0, journalEpoch: 'epoch', decisions: [],
      nominations: [], pendingExecution: null, executionResolved: false, voting: null, verdict: null } } };
  const operations: SimulationOperation[] = [];
  const session = new SimulationSession(state, async (_, operation) => {
    operations.push(operation);
    if (operation.type !== 'reveal') return { state };
    const seat = operation.seat;
    const actionCards = [true, false].map((yes, i) => ({
      actionId: 'action', groupId: 'N1', phaseKey: 'N1', cardId: 'card' + i, stepIndex: i, revision: 1,
      family: 'result', viewer: 'player', actorSeat: seat, stage: 'delivered', canSubmit: false,
      content: { type: 'information', message: { type: 'demonAmongTwo', players: [{ seat: 1 }, { seat: 4 }], yes } },
    }));
    return { state, result: { seat, identity: { role: 'fortuneteller', alignment: 'good' }, actionCards } };
  });
  const snapshot = hostSnapshot({ phase, dayStage: 'chat', rolesDealt: true, round: 1, gameId: 'game',
    queue: phase === 'night' ? [targetAction()] : [] });
  const store = snapshotStore(snapshot);
  const view = render(<StrictMode><GuestExit.Provider value={guest ? () => {} : undefined}>
    <LiveProvider session={session} state={state}>
      <GameRoom simulation room={room} adapterFactory={() => store.adapter} onLeave={() => {}} onProfile={() => {}} />
    </LiveProvider>
  </GuestExit.Provider></StrictMode>);
  return { ...store, snapshot, operations, ...view };
}

it('游客首夜提示引导到圆桌，选人后读取该席，关闭回到原夜间卡且不重复提示', async () => {
  const first = mount(true, true);
  expect(button('选择 2 名玩家')).toBeTruthy();
  fireEvent.click(button(hint));
  expect(screen.getByText('选择要查看信息的玩家')).toBeTruthy();
  fireEvent.click(button(/^2号，/));
  const panel = within(await screen.findByRole('dialog', { name: /2号 玩家2/ }));
  expect(await panel.findByRole('heading', { name: '占卜师' })).toBeTruthy();
  expect(first.operations).toEqual([{ type: 'reveal', seat: 2 }]);
  fireEvent.click(button('关闭弹窗'));
  expect(button('选择 2 名玩家')).toBeTruthy();
  expect(screen.queryByText(hint)).toBeNull();
  first.unmount();
  mount();
  expect(screen.queryByText(hint)).toBeNull();
});

it('关闭提示不影响角色选人，隐藏后不再提示', () => {
  const { operations, unmount } = mount();
  fireEvent.click(button('关闭座位信息提示'));
  fireEvent.click(button('选择 2 名玩家'));
  fireEvent.click(button(/^2号，/));
  expect(operations).toEqual([]);
  expect(button(/^2号，/).getAttribute('aria-pressed')).toBe('true');
  unmount();
  mount();
  expect(screen.queryByText(hint)).toBeNull();
});

it('手机顶栏展示选定后才读取本席信息，关闭回看后可继续选人', async () => {
  const { operations } = mount(false, true);
  fireEvent.click(button('展示'));
  const picker = screen.getByRole('dialog', { name: '选择玩家' });
  const seats = within(picker).getAllByRole('button', { name: /^\d+号$/ });
  expect(seats.map(seat => seat.textContent)).toEqual(['1', '2', '3', '4', '5', '6', '7']);
  expect(within(picker).queryByText(/玩家\d|图书管理员|小恶魔|占卜师/)).toBeNull();
  expect(operations).toEqual([]);
  fireEvent.click(within(picker).getByRole('button', { name: '2号' }));
  const panel = within(await screen.findByRole('dialog', { name: '2号 玩家2 · 信息回看' }));
  const hold = await panel.findByRole('button', { name: '按住展示身份' });
  expect(operations).toEqual([{ type: 'reveal', seat: 2 }]);
  expect(panel.queryByRole('button', { name: /交由玩家/ })).toBeNull();
  expect(panel.queryByText(/每个夜晚，选择两名玩家/)).toBeNull();
  fireEvent.keyDown(hold, { key: 'Enter' });
  const shown = within(await screen.findByRole('dialog', { name: '持机展示' }));
  await shown.findByText('占卜师');
  expect(shown.queryByText(/每个夜晚，选择两名玩家|他们当中/)).toBeNull();
  fireEvent.keyUp(window, { key: 'Enter' });
  expect(shown.getByText('已遮屏')).toBeTruthy();
  fireEvent.click(shown.getByRole('button', { name: '返回主持' }));
  fireEvent.click(panel.getByRole('button', { name: '关闭弹窗' }));
  const list = within(screen.getByRole('dialog', { name: '选择玩家' }));
  expect(list.queryByText(/占卜师|善良阵营/)).toBeNull();
  fireEvent.click(list.getByRole('button', { name: '3号' }));
  const next = within(screen.getByRole('dialog', { name: '3号 玩家3 · 信息回看' }));
  await next.findByRole('button', { name: '按住给 3 号看' });
  expect(operations.at(-1)).toEqual({ type: 'reveal', seat: 3 });
  fireEvent.click(button('关闭弹窗'));
  fireEvent.click(within(screen.getByRole('dialog', { name: '选择玩家' })).getByRole('button', { name: '关闭弹窗' }));
  expect(screen.queryByRole('dialog', { name: '选择玩家' })).toBeNull();
});

it.each(['圆桌', '顶栏'])('发牌时从%s选座后仅在按住期间读取并展示认知身份', async entry => {
  const { snapshot, replace, operations } = mount(false);
  act(() => replace({ ...snapshot, phase: 'setup', queue: [], rolesDealt: false }));
  expect(screen.queryByRole('button', { name: '展示' })).toBeNull();
  act(() => replace({ ...snapshot, phase: 'setup', queue: [], rolesDealt: true }));
  expect(button('展示')).toBeTruthy();
  if (entry === '顶栏') {
    fireEvent.click(button('展示'));
    fireEvent.click(button('2号'));
  } else {
    fireEvent.click(button(/^2号，/));
  }
  const panel = within(await screen.findByRole('dialog', { name: '2号 玩家2' }));
  expect(panel.queryByText(/占卜师|善良阵营/)).toBeNull();
  expect(panel.queryByRole('img')).toBeNull();
  const hold = panel.getByRole('button', { name: '按住展示身份' });
  expect(panel.queryByRole('tablist')).toBeNull();
  expect(panel.queryByRole('button', { name: /交由玩家/ })).toBeNull();
  expect(operations).toEqual([]);
  fireEvent.keyDown(hold, { key: 'Enter' });
  const shown = within(await screen.findByRole('dialog', { name: '持机展示' }));
  await shown.findByText('占卜师');
  expect(operations).toEqual([{ type: 'reveal', seat: 2 }]);
  expect(shown.getByText(/善良阵营.*镇民/)).toBeTruthy();
  expect(shown.getByText(/每个夜晚，选择两名玩家/)).toBeTruthy();
  fireEvent.keyUp(window, { key: 'Enter' });
  expect(shown.queryByText(/每个夜晚/)).toBeNull();
  fireEvent.click(shown.getByRole('button', { name: '返回主持' }));
  expect(panel.queryByText(/占卜师|善良阵营|每个夜晚/)).toBeNull();
  expect(panel.getByRole('button', { name: '按住展示身份' })).toBe(hold);
  fireEvent.click(button('关闭弹窗'));
  expect(!!screen.queryByRole('dialog', { name: '选择玩家' })).toBe(entry === '顶栏');
  act(() => replace({ ...snapshot, phase: 'finished', queue: [] }));
  expect(screen.queryByRole('button', { name: '展示' })).toBeNull();
});

it('登录说书人点击圆桌直接按昼夜回看，按住只展示所选信息，松手遮屏', async () => {
  const { operations, snapshot, replace } = mount(false);
  expect(screen.queryByText(hint)).toBeNull();
  expect(screen.queryByRole('button', { name: '玩家信息' })).toBeNull();
  act(() => replace({ ...snapshot, phase: 'day', queue: [] }));
  fireEvent.click(button(/^2号，/));
  const panel = within(await screen.findByRole('dialog', { name: /2号 玩家2/ }));
  await panel.findByText('占卜师');
  expect(panel.getByRole('tab', { name: '第1天' }).getAttribute('aria-selected')).toBe('true');
  expect(panel.getByRole('tab', { name: '第2夜' })).toHaveProperty('disabled', true);
  fireEvent.click(panel.getByRole('tab', { name: '第1夜' }));
  fireEvent.click(panel.getByRole('button', { name: /下一张/ }));
  expect(panel.getByText('2 / 2')).toBeTruthy();
  fireEvent.keyDown(within(panel.getByRole('tabpanel')).getByRole('button', { name: '按住给 2 号看' }), { key: 'Enter' });
  const held = within(await screen.findByRole('dialog', { name: '持机展示' }));
  await held.findByText(/他们当中没有恶魔/);
  expect(held.getByText(/查验/)).toBeTruthy();
  expect(held.getByRole('list').textContent).toMatch(/1号.*4号/);
  expect(held.queryByText(/当中有恶魔|占卜师|每个夜晚/)).toBeNull();
  fireEvent.keyUp(window, { key: 'Enter' });
  expect(held.getByText('已遮屏')).toBeTruthy();
  expect(operations).toEqual([{ type: 'reveal', seat: 2 }, { type: 'reveal', seat: 2 }]);
});

it('游客先打开白天不消耗夜间提示，天黑再引导', () => {
  const { snapshot, replace } = mount(true, false, 'day');
  expect(screen.queryByText(hint)).toBeNull();
  expect(screen.queryByText(/讨论时按座号/)).toBeNull();
  act(() => replace({ ...snapshot, phase: 'night', round: 2, queue: [targetAction()] }));
  expect(button(hint)).toBeTruthy();
});
