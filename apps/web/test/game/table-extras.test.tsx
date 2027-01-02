// @vitest-environment jsdom
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { act, cleanup, fireEvent, render, screen, within } from '@testing-library/react';
import type { TravelerView } from '@ticktale/core';
import { GameRoom } from '../../src/features/game/GameRoom';
import type { RoomSnapshot } from '../../src/features/game/model';
import { tableDayActions } from '../../src/features/game/table-extras/DayActions';
import { mockResizeObserver, mockScrollIntoView } from '../fixtures/browser';
import { mockDialogMethods } from '../fixtures/dialog';
import { hostSnapshot, playerSnapshot, room, snapshotStore } from '../fixtures/snapshots';

beforeEach(() => {
  mockResizeObserver();
  mockScrollIntoView();
  mockDialogMethods();
  vi.spyOn(window, 'scrollTo').mockImplementation(() => {});
});
afterEach(() => { cleanup(); vi.restoreAllMocks(); vi.unstubAllGlobals(); });

function host() {
  const base = hostSnapshot({ rolesDealt: true });
  const travelers: TravelerView[] = [
    { id: 'traveler-13', seat: 8, name: '阿宁', role: 'beggar', alignment: 'evil' },
    { id: 'traveler-18', seat: 9, name: '小叶', role: 'gangster', alignment: 'good' },
  ];
  const seats = [...base.seats];
  seats.splice(2, 0, ...travelers.map(({ seat, id, name, role }) =>
    ({ ...base.seats[1]!, number: seat, id, playerId: id, name, publicRole: role })));
  return hostSnapshot({
    rolesDealt: true, seats,
    roomMembers: [...base.roomMembers, { id: 'late', name: '新朋友', seat: null, self: false, host: false, storyteller: false }],
    extras: { order: seats.map(seat => seat.number), travelers, nextSeat: 10, fabled: ['sentinel'], canManage: true, requests: ['late'] },
  });
}
function mount(snapshot: RoomSnapshot, roomManagement = false) {
  const store = snapshotStore(snapshot);
  render(<GameRoom room={{ ...room, viewer: snapshot.viewer }} adapterFactory={() => store.adapter}
    onLeave={() => {}} onProfile={() => {}} roomManagement={roomManagement} />);
  return store;
}
const button = (name: string | RegExp) => screen.getByRole('button', { name }) as HTMLButtonElement;
const click = (name: string | RegExp) => fireEvent.click(button(name));

it.each(['长桌', '方桌'])('旅行者补到第 13 席时自动切为%s，同一人数区间保留手动选择', large => {
  const compact = large === '长桌';
  vi.stubGlobal('matchMedia', () => ({ matches: compact, addEventListener() {}, removeEventListener() {} }));
  const base = hostSnapshot({ rolesDealt: true });
  const seats = Array.from({ length: 12 }, (_, i) => ({
    ...base.seats[0]!, id: `s${i + 1}`, number: i + 1, playerId: `p${i + 1}`, name: `玩家${i + 1}`,
  }));
  const ordinary = { ...base, seats };
  const traveler: TravelerView = { id: 't13', seat: 13, name: '阿宁', role: 'beggar', alignment: 'good' };
  const expanded = [...seats, { ...seats[0]!, id: traveler.id, number: 13, playerId: 'p13', name: traveler.name, publicRole: traveler.role }];
  const full = { ...base, seats: expanded, extras: { order: expanded.map(s => s.number), travelers: [traveler], fabled: [] } };
  const store = mount(ordinary);
  const nav = () => within(screen.getByRole('navigation', { name: '房间主导航' }));
  if (compact) fireEvent.click(nav().getByRole('button', { name: '圆桌' }));
  const toggle = within(screen.getByRole('group', { name: '座位布局快捷切换' }));
  const circle = toggle.getByRole('button', { name: '圆桌' });
  fireEvent.click(circle);
  act(() => store.replace(full));
  expect(toggle.getByRole('button', { pressed: true }).textContent).toBe(large);
  expect(document.querySelector(compact ? '.table-view--mobile-list' : '.table-view--square')).toBeTruthy();
  if (compact) expect(nav().getByRole('button', { name: large })).toBeTruthy();
  fireEvent.click(toggle.getByRole('button', { name: large }));
  act(() => store.replace({ ...ordinary, seats: seats.slice(0, 11) }));
  expect(circle.getAttribute('aria-pressed')).toBe('true');
  fireEvent.click(toggle.getByRole('button', { name: large }));
  act(() => store.replace(ordinary));
  expect(toggle.getByRole('button', { pressed: true }).textContent).toBe(large);
  act(() => store.replace(full));
  fireEvent.click(circle);
  act(() => store.replace({ ...full, round: 2 }));
  expect(circle.getAttribute('aria-pressed')).toBe('true');
  act(() => store.replace(ordinary));
  act(() => store.replace(full));
  expect(toggle.getByRole('button', { pressed: true }).textContent).toBe(large);
});

function startPlacement() {
  click(/^旅行者与传奇/);
  click(/新朋友 申请入座/);
  const slider = screen.getByRole('slider', { name: '入座阵营' });
  expect(slider.getAttribute('aria-valuetext')).toBe('善良');
  fireEvent.change(slider, { target: { value: '1' } });
  expect(button('乞丐，已在场').disabled).toBe(true);
  click('官员');
  click('下一步 · 选座');
}

it('可反向点选两名相邻旅行者之间的位置，直到确认才发送入座请求', () => {
  const store = mount(host());
  const order = () => Array.from(document.querySelectorAll<HTMLElement>('[data-seat-id]'), el => el.dataset.seatId);
  const before = order();
  startPlacement();
  expect(button('确认入座').disabled).toBe(true);
  click(/^9号，/);
  click(/^8号，/);
  expect(screen.getByText('8 号与 9 号之间')).toBeTruthy();
  expect(order()).toEqual(before);
  expect(store.commands).toHaveLength(0);
  click('确认入座');
  expect(store.commands).toEqual([{ type: 'tableAction', action: {
    kind: 'admit', role: 'bureaucrat', accountId: 'late', alignment: 'evil', after: 8,
  } }]);
  expect(screen.queryByText('撤销')).toBeNull();
});

it('夜间锁定时仅开放预约入座，确认选座前不发送操作', () => {
  const snapshot = host();
  const store = mount({ ...snapshot, phase: 'night', extras: { ...snapshot.extras!, locked: true, canReserveTraveler: true } });
  click(/^旅行者与传奇/);
  expect(button('选择传奇').disabled).toBe(true);
  expect(screen.getByText(/当前行动结束后自动入座/)).toBeTruthy();
  click(/新朋友 申请入座/);
  click('官员');
  click('下一步 · 选座');
  click(/^8号，/);
  expect(store.commands).toEqual([]);
  click('确认预约');
  expect(store.commands).toEqual([{ type: 'tableAction', action: {
    kind: 'admit', afterAction: true, role: 'bureaucrat', accountId: 'late', alignment: 'good', after: 8,
  } }]);
});

it('申请撤回会使尚未提交的座次无效，锁定后仍看得见新申请', () => {
  const snapshot = host();
  const store = mount(snapshot);
  startPlacement();
  click(/^8号，/);
  act(() => store.replace({ ...snapshot, extras: { ...snapshot.extras!, requests: [] } }));
  expect(screen.queryByRole('button', { name: '确认入座' })).toBeNull();
  act(() => store.replace({ ...snapshot, extras: { ...snapshot.extras!, locked: true } }));
  click(/^旅行者与传奇/);
  expect(button(/新朋友 申请入座/).disabled).toBe(true);
  expect(store.commands).toHaveLength(0);
});

it('开局时只能从未落座的成员中选择，取消排座会保留人选和角色', () => {
  const snapshot = host();
  const store = mount({ ...snapshot, phase: 'setup', rolesDealt: false, extras: { ...snapshot.extras!, requests: [] } });
  click('旅行者与传奇');
  click('选择旅行者');
  const members = screen.getByLabelText('未落座成员');
  expect(within(members).getAllByRole('option').map(option => option.textContent)).toEqual(['选择未落座成员', '新朋友']);
  fireEvent.change(members, { target: { value: 'late' } });
  click('官员');
  click('下一步 · 选座');
  click(/^9号，/);
  click(/^9号，/);
  expect(screen.getByText('8 号与 9 号之间')).toBeTruthy();
  fireEvent.click(within(screen.getByLabelText('确认座次')).getByText('取消'));
  expect((screen.getByLabelText('未落座成员') as HTMLSelectElement).value).toBe('late');
  expect(button('官员').getAttribute('aria-pressed')).toBe('true');
  expect(store.commands).toHaveLength(0);
});

it('选择传奇等待权威快照后才能撤销，撤销不会影响已在场的传奇', () => {
  const snapshot = host();
  const store = mount(snapshot);
  click(/^旅行者与传奇/);
  click('选择传奇');
  fireEvent.change(screen.getByLabelText('搜索角色或能力'), { target: { value: '死亡标记' } });
  expect(screen.getByText('没有匹配的角色')).toBeTruthy();
  click('清除筛选');
  click('天使');
  click('完成 · 已选 2');
  expect(store.commands).toEqual([{ type: 'tableAction', action: { kind: 'fabled', roles: ['sentinel', 'angel'] } }]);
  expect(screen.queryByText('撤销')).toBeNull();
  act(() => store.replace({ ...snapshot, extras: { ...snapshot.extras!, fabled: ['sentinel', 'angel'] } }));
  click('撤销');
  expect(store.commands.at(-1)).toEqual({ type: 'tableAction', action: { kind: 'fabled', roles: ['sentinel'] } });
});

it('旅行者入座后只允许更换角色，离席需要再次确认', () => {
  const store = mount(host());
  click(/^8号，/);
  click('编辑角色');
  expect(screen.queryByRole('slider')).toBeNull();
  expect(within(screen.getByRole('dialog')).getByText('邪恶')).toBeTruthy();
  click('法官');
  click('保存修改');
  expect(store.commands).toEqual([{ type: 'tableAction', action: { kind: 'edit', id: 'traveler-13', role: 'judge' } }]);
  click('安排离席');
  expect(store.commands).toHaveLength(1);
  click('确认离席');
  expect(store.commands.at(-1)).toEqual({ type: 'tableAction', action: { kind: 'depart', id: 'traveler-13' } });
});

it('在公开角色旁保留玩家的私密备注，并隐藏说书人操作和真实阵营', () => {
  const { seats, extras } = host();
  mount(playerSnapshot({ seats, extras: { ...extras!, canManage: undefined } }));
  expect(document.querySelector('[data-seat-id="traveler-13"]')?.getAttribute('data-visitor')).toBe('public');
  expect(screen.queryByRole('button', { name: /^旅行者与传奇/ })).toBeNull();
  click(/^8号，/);
  expect(screen.getByLabelText('公开角色').textContent).toContain('乞丐');
  expect(screen.queryByLabelText('推测角色')).toBeNull();
  expect(within(screen.getByRole('dialog')).getByRole('textbox')).toBeTruthy();
  expect(screen.queryByRole('button', { name: '编辑角色' })).toBeNull();
});

it('旁观者可以申请和撤回，且能查看已启用的传奇', () => {
  const extras = { order: [1, 2, 3, 4, 5, 6, 7], fabled: ['sentinel'], travelers: [], canRequest: true };
  const spectator = playerSnapshot({ viewer: 'spectator', selfSeatId: undefined, myRole: undefined, phase: 'day', extras });
  const store = mount(spectator);
  click('申请成为旅行者');
  act(() => store.replace({ ...spectator, extras: { ...extras, requested: true, canRequest: false } }));
  click(/撤回申请/);
  expect(store.commands.map(command => command.type === 'tableAction' && command.action.kind)).toEqual(['request', 'withdraw']);
  click('查看传奇 · 哨兵');
  expect(screen.getByRole('dialog').textContent).toContain('初始外来者人数');
  expect(screen.queryByRole('button', { name: '移除此传奇' })).toBeNull();
});

it('允许已开局且可申请旅行者的无座旁观者离开，房主仍不得离开', () => {
  const spectator = playerSnapshot({
    viewer: 'spectator', selfSeatId: undefined, myRole: undefined, phase: 'night',
    extras: { order: [1, 2, 3, 4, 5, 6, 7], travelers: [], fabled: [], canRequest: true },
  });
  const store = mount({ ...spectator, isRoomHost: true }, true);
  fireEvent.click(screen.getByRole('tab', { name: '房间管理' }));
  expect(screen.queryByRole('button', { name: '离开房间' })).toBeNull();
  act(() => store.replace({ ...spectator, isRoomHost: false }));
  click('离开房间');
  click('确认');
  expect(store.commands).toEqual([{ type: 'leave' }]);
});

it('玩家从座位备注发起流放，经确认后可以支持表决', () => {
  const { seats, extras } = host();
  const table = { ...extras!, canManage: undefined };
  const snapshot = playerSnapshot({ phase: 'day', seats, extras: table });
  const store = mount(snapshot);
  click(/^8号，/);
  click('发起流放');
  expect(store.commands).toHaveLength(0);
  click('发起表决');
  expect(store.commands).toEqual([{ type: 'tableAction', action: { kind: 'exile', id: 'traveler-13' } }]);
  const exile = { seat: 8, threshold: 5, proposer: 1, supporters: [3, 5] };
  act(() => store.replace({ ...snapshot, extras: { ...table, locked: true, exile } }));
  fireEvent.click(within(screen.getByRole('dialog')).getByRole('button', { name: /流放 8 号/ }));
  click('支持流放');
  expect(store.commands.at(-1)).toEqual({ type: 'tableAction', action: { kind: 'support', support: true } });
});

it('手动说书人可记录已用完死票的死者支持流放，达到半数后确认', () => {
  const { seats, extras } = host();
  const exile = { seat: 8, threshold: 5, proposer: 0, supporters: [1, 3, 5, 6] };
  const table = { ...extras!, locked: true, exile };
  const snapshot = hostSnapshot({
    phase: 'day', manualProgression: true, rolesDealt: true, extras: table,
    seats: seats.map(seat => seat.number === 2 ? { ...seat, alive: false, deadVoteUsed: true } : seat),
  });
  const store = mount(snapshot);
  click(/流放 8 号/);
  click('2 号');
  expect(store.commands.at(-1)).toEqual({ type: 'tableAction', action: { kind: 'support', seat: 2, support: true } });
  act(() => store.replace({ ...snapshot, extras: { ...table, exile: { ...exile, supporters: [...exile.supporters, 2] } } }));
  click('确认流放');
  expect(store.commands.at(-1)).toEqual({ type: 'tableAction', action: { kind: 'settleExile' } });
});

it('旅行者白天技能和传奇按存活、死票和本人的使用记录筛选', () => {
  const { seats, extras } = host();
  const snapshot = playerSnapshot({ phase: 'day', seats, extras: { ...extras!, fabled: ['duchess', 'doomsayer'] } });
  const actor = seats.find(seat => seat.publicRole === 'gangster')!;
  const owned = new Set(['gangster']);
  expect(tableDayActions(snapshot, actor, owned)).toEqual(['gangster', 'duchess', 'doomsayer']);
  expect(tableDayActions(snapshot, { ...actor, alive: false }, owned)).toEqual(['beggar', 'duchess']);
  expect(tableDayActions({ ...snapshot, usedDeclarationsToday: ['duchess'] },
    { ...actor, alive: false, deadVoteUsed: true }, owned)).toEqual([]);
});
