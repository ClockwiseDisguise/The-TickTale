// @vitest-environment jsdom
import { Profiler } from 'react';
import { act, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { cleanupGameRoom, mockGameRoomBrowser } from '../fixtures/gameRoom';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { GameRoom } from '../../src/features/game/GameRoom';
import type { RoomSnapshot } from '../../src/features/game/model';
import { hostSnapshot, playerSnapshot, room, snapshotStore, targetAction } from '../fixtures/snapshots';

let compact = true;
const mediaListeners = new Set<() => void>();
const now = () => 1_000;
beforeEach(() => {
  compact = true;
  mediaListeners.clear();
  sessionStorage.clear();
  localStorage.clear();
  vi.stubGlobal('matchMedia', (query: string) => ({
    get matches() { return query === '(max-width: 900px)' && compact; },
    media: query,
    addEventListener(_type: string, listener: () => void) { mediaListeners.add(listener); },
    removeEventListener(_type: string, listener: () => void) { mediaListeners.delete(listener); },
  }));
  mockGameRoomBrowser();
  vi.spyOn(globalThis, 'fetch').mockResolvedValue(Response.json({}));
});
afterEach(cleanupGameRoom);

function mount(snapshot: RoomSnapshot = playerSnapshot({ deadline: 43_000 }), clock = now) {
  const store = snapshotStore(snapshot);
  store.adapter.chat = {
    history: async () => ({ channel: 'public', entries: [], head: 0, hasMore: false }),
    send: async () => {},
    subscribe: () => () => {},
  };
  const view = render(<GameRoom room={{ ...room, viewer: snapshot.viewer }} adapterFactory={() => store.adapter}
    onLeave={() => {}} onProfile={() => {}} now={clock} />);
  return { ...view, ...store };
}
function navigation() { return within(screen.getByRole('navigation', { name: '房间主导航' })); }
function navigate(name: string) { fireEvent.click(navigation().getByRole('button', { name })); }

it.each([true, false])('offers separate end actions in the mobile menu or desktop management tab (compact=%s)', small => {
  compact = small;
  const store = mount(hostSnapshot({ phase: small ? 'night' : 'day', gameId: 'game-1', rolesDealt: true,
    roomMembers: [{ id: 'host', name: '房主', seat: null, host: true, storyteller: true, self: true }],
  }));
  expect(screen.queryByRole('button', { name: /结束对局|解散房间/ })).toBeNull();
  fireEvent.click(small ? screen.getByRole('button', { name: '菜单' }) : screen.getByRole('tab', { name: '房间管理' }));
  const panel = within(small ? screen.getByRole('group', { name: '房间选项' }) : screen.getByRole('tabpanel', { name: '房间管理' }));
  const info = panel.getByRole('button', { name: '房间与对局操作说明' });
  fireEvent.click(info);
  expect(panel.getByText(/说书人.*提前结算并保留房间/)).toBeTruthy();
  expect(panel.getByText(/房主.*所有成员返回大厅/)).toBeTruthy();
  fireEvent.keyDown(info, { key: 'Escape' });
  expect(info.getAttribute('aria-expanded')).toBe('false');
  expect(panel.getByRole<HTMLButtonElement>('button', { name: '中止并解散' }).disabled).toBe(false);
  const finish = panel.getByRole('button', { name: '结束对局' });
  fireEvent.click(finish);
  if (small) expect(screen.queryByRole('group', { name: '房间选项' })).toBeNull();
  const dialog = within(screen.getByRole('dialog', { name: '结束对局' }));
  expect(dialog.getByRole<HTMLButtonElement>('button', { name: '确认结束' }).disabled).toBe(true);
  fireEvent.click(dialog.getByRole('radio', { name: '邪恶获胜' }));
  expect(store.commands.some(command => command.type === 'forceFinish')).toBe(false);
  fireEvent.click(dialog.getByRole('button', { name: '确认结束' }));
  expect(store.commands).toContainEqual(expect.objectContaining({ type: 'forceFinish', faction: 'evil' }));
});

it('switches the room host between disbanding and aborting and drops stale confirmations', () => {
  const initial = playerSnapshot({ phase: 'setup', isRoomHost: true });
  initial.roomMembers[0] = { ...initial.roomMembers[0]!, host: true };
  const store = mount(initial);
  const menu = screen.getByRole('button', { name: '菜单' });
  fireEvent.click(menu);
  expect(screen.queryByRole('button', { name: '结束对局' })).toBeNull();
  fireEvent.click(screen.getByRole('button', { name: '解散房间' }));
  const dealt = { ...initial, gameId: 'one', rolesDealt: true, lifecycle: 'ready' as const };
  act(() => store.replace(dealt));
  expect(screen.queryByRole('dialog', { name: '解散房间' })).toBeNull();
  fireEvent.click(menu);
  fireEvent.click(screen.getByRole('button', { name: '中止并解散' }));
  expect(screen.getByRole('dialog', { name: '中止对局并解散房间' })).toBeTruthy();
  act(() => store.replace({ ...dealt, gameId: 'two' }));
  expect(screen.queryByRole('dialog', { name: '中止对局并解散房间' })).toBeNull();
  fireEvent.click(menu);
  fireEvent.click(screen.getByRole('button', { name: '中止并解散' }));
  act(() => store.replace({ ...initial, phase: 'finished', winner: 'good' }));
  expect(screen.queryByRole('dialog', { name: '中止对局并解散房间' })).toBeNull();
  fireEvent.click(menu);
  expect(screen.getByRole('button', { name: '解散房间' })).toBeTruthy();
  expect(screen.queryByRole('dialog', { name: '解散房间' })).toBeNull();
  expect(store.commands).toEqual([]);
});

it.each([true, false])('lets a non-storyteller host abort without selecting a winner even while waiting (compact=%s)', small => {
  compact = small;
  const snapshot = playerSnapshot({ phase: small ? 'night' : 'day', storytellerKind: small ? 'ai' : 'human',
    isRoomHost: true, gameId: 'current', rolesDealt: true, paused: true });
  snapshot.roomMembers[0] = { ...snapshot.roomMembers[0]!, host: true };
  snapshot.roomMembers[1] = { ...snapshot.roomMembers[1]!, guest: true };
  const store = mount({ ...snapshot, network: { ...snapshot.network, busy: true } });
  function open() {
    fireEvent.click(small ? screen.getByRole('button', { name: '菜单' }) : screen.getByRole('tab', { name: '房间管理' }));
    expect(screen.queryByRole('button', { name: '结束对局' })).toBeNull();
    fireEvent.click(screen.getByRole('button', { name: '中止并解散' }));
    return within(screen.getByRole('dialog', { name: '中止对局并解散房间' }));
  }
  fireEvent.click(open().getByRole('button', { name: '取消' }));
  const dialog = open();
  expect(dialog.getByText(/不判定胜负，不计入战绩/)).toBeTruthy();
  expect(dialog.queryByRole('radio')).toBeNull();
  expect(store.commands).toEqual([]);
  fireEvent.click(dialog.getByRole('button', { name: '确认中止并解散' }));
  expect(store.commands).toEqual([{ type: 'abortRoom', gameId: 'current' }]);
});

it('retains Dreamer role selection through mobile panel switches and live snapshots', () => {
  const base = targetAction('Dreamer');
  const action = { ...base, stage: 'decision' as const, eligiblePlayers: [], decision: {
    ...base.decision!, roleId: 'dreamer', type: 'dreamerInformation' as const, kind: 'storyteller' as const, ownerSeat: undefined, min: 1, max: 1,
    dreamerInformation: { type: 'dreamerInformation' as const, targetSeat: 2, goodRoles: ['empath', 'librarian'],
      evilRoles: ['imp', 'poisoner'], pairs: [
        { goodRole: 'empath', evilRole: 'imp' }, { goodRole: 'empath', evilRole: 'poisoner' },
        { goodRole: 'librarian', evilRole: 'imp' },
      ] },
  } };
  const snapshot = hostSnapshot({ queue: [action] });
  const store = mount(snapshot);
  navigate('决策');
  fireEvent.click(screen.getByRole('button', { name: '选择善良角色' }));
  act(() => store.replace({ ...snapshot }));
  const good = screen.getByRole<HTMLButtonElement>('button', { name: /^共情者：/ });
  expect(good.disabled).toBe(false);
  fireEvent.click(good);
  fireEvent.click(screen.getByRole('button', { name: '完成返回' }));
  fireEvent.click(screen.getByRole('button', { name: '选择邪恶角色' }));
  act(() => store.replace({ ...snapshot }));
  fireEvent.click(screen.getByRole('button', { name: /^小恶魔：/ }));
  fireEvent.click(screen.getByRole('button', { name: '完成返回' }));
  fireEvent.click(screen.getByRole('button', { name: '确认发送' }));
  expect(store.commands.filter(command => command.type === 'answer')).toEqual([{ type: 'answer', actionId: action.id,
    answer: { type: 'dreamerRoles', player: { seat: 2 }, goodRole: 'empath', evilRole: 'imp' } }]);
});

it('updates the mobile countdown between snapshots and keeps simulation ticks running', () => {
  vi.useFakeTimers();
  try {
    vi.setSystemTime(1_000);
    const view = mount(playerSnapshot({ deadline: 3_000 }), Date.now);
    const header = view.container.querySelector('.mobile-room-header')!;
    expect(header.textContent).toContain('00:02');
    act(() => { vi.advanceTimersByTime(1_000); });
    expect(header.textContent).toContain('00:01');
    act(() => { vi.advanceTimersByTime(1_500); });
    expect(header.textContent).toContain('00:00');
    expect(view.commands.filter(command => command.type === 'tick')).toHaveLength(5);
    act(() => { view.replace(playerSnapshot({ deadline: 8_500 })); });
    expect(header.textContent).toContain('00:05');
    view.unmount();
  } finally {
    vi.useRealTimers();
  }
});

it('keeps ticks running without rendering a hidden action and stops them for inactive or unmounted rooms', () => {
  vi.useFakeTimers();
  try {
    vi.setSystemTime(1_000);
    const store = snapshotStore(playerSnapshot({ manualProgression: true, myAction: { ...targetAction(), deadline: 6_000 } }));
    const adapterFactory = () => store.adapter;
    const commits = vi.fn();
    const workspace = (active: boolean) => <Profiler id="room" onRender={commits}>
      <GameRoom room={{ ...room, viewer: 'player' }} adapterFactory={adapterFactory} active={active}
        onLeave={() => {}} onProfile={() => {}} now={Date.now} />
    </Profiler>;
    const view = render(workspace(true));
    const ticks = () => store.commands.filter(command => command.type === 'tick').length;
    expect(screen.getByText('00:05')).toBeTruthy();
    navigate('圆桌');
    commits.mockClear();
    act(() => { vi.advanceTimersByTime(1_000); });
    expect(ticks()).toBe(2);
    expect(commits).not.toHaveBeenCalled();
    navigate('角色');
    expect(screen.getByText('00:04')).toBeTruthy();
    view.rerender(workspace(false));
    act(() => { vi.advanceTimersByTime(1_000); });
    expect(ticks()).toBe(2);
    view.rerender(workspace(true));
    expect(screen.getByText('00:03')).toBeTruthy();
    act(() => { vi.advanceTimersByTime(500); });
    expect(ticks()).toBe(3);
    view.unmount();
    act(() => { vi.advanceTimersByTime(1_000); });
    expect(ticks()).toBe(3);
  } finally {
    vi.useRealTimers();
  }
});

it('offers five fixed player destinations and keeps phase/countdown visible while changing panels', async () => {
  const view = mount();
  expect(navigation().getAllByRole('button').map(button => button.textContent)).toEqual(['圆桌', '角色', '投票', '聊天', '日志']);
  const header = view.container.querySelector('.mobile-room-header')!;
  expect(header.textContent?.replace(/\s/g, '')).toContain('第1夜');
  expect(header.textContent).toContain('00:42');
  navigate('圆桌');
  expect(screen.getByRole('tab', { name: '座位' })).toBeTruthy();
  expect(screen.getByRole('tab', { name: '剧本' })).toBeTruthy();
  expect(screen.getByRole('tab', { name: '房间管理' })).toBeTruthy();
  navigate('聊天');
  fireEvent.click(within(screen.getByRole('navigation', { name: '对话列表' })).getByRole('button', { name: '进入对话：大群聊' }));
  expect(await screen.findByRole('textbox', { name: '发给大群聊' })).toBeTruthy();
  expect(header.textContent).toContain('00:42');
  expect(view.container.querySelectorAll('.game-box--mobile-active')).toHaveLength(1);
});

it('maps storyteller and spectator destinations to their permitted operations', () => {
  const host = mount(hostSnapshot());
  expect(navigation().getAllByRole('button').map(button => button.textContent)).toEqual(['圆桌', '决策', '投票', '聊天', '日志']);
  const menu = screen.getByRole('button', { name: '菜单' });
  expect(screen.queryByRole('button', { name: '对局设置' })).toBeNull();
  fireEvent.click(menu);
  expect(screen.getByRole('button', { name: '对局设置' })).toBeTruthy();
  expect(screen.getByRole('switch', { name: '显示玩家头像' })).toBeTruthy();
  fireEvent.keyDown(menu, { key: 'Escape' });
  expect(menu.getAttribute('aria-expanded')).toBe('false');
  host.unmount();
  mount(playerSnapshot({ viewer: 'spectator', myRole: undefined, selfSeatId: undefined }));
  expect(navigation().getAllByRole('button').map(button => button.textContent)).toEqual(['圆桌', '投票', '聊天', '日志']);
  fireEvent.click(screen.getByRole('button', { name: '菜单' }));
  expect(screen.queryByRole('button', { name: '对局设置' })).toBeNull();
  expect(screen.queryByRole('button', { name: '邀请与准入' })).toBeNull();
  fireEvent.pointerDown(document.body);
  expect(screen.getByRole('button', { name: '菜单' }).getAttribute('aria-expanded')).toBe('false');
});

it('applies a drunk disguise from the seat marker and returns to the table without a dock', () => {
  const store = mount(hostSnapshot({ phase: 'setup', secretSeats: [{ id: 's1', presetRole: 'Drunk', trueFaction: 'good', drunk: false, poisoned: false }],
    setupChoices: [{ seat: 1, id: 'disguise', prompt: '酒鬼伪装', candidates: ['Washerwoman', 'Librarian'] }] }));
  navigate('圆桌');
  fireEvent.click(screen.getByRole('button', { name: '设置1号酒鬼认知角色' }));
  expect(screen.queryByRole('button', { name: '完成返回' })).toBeNull();
  fireEvent.click(screen.getByRole('button', { name: /^洗衣妇：/ }));
  expect(store.commands.filter(command => command.type !== 'tick')).toEqual([{ type: 'roleChoice', id: 's1', key: 'disguise', text: 'Washerwoman' }]);
  expect(screen.getByRole('tab', { name: '座位' }).getAttribute('aria-selected')).toBe('true');
});

it.each([
  ['Lunatic', '疯子', 'Imp', /^小恶魔：/],
  ['Marionette', '提线木偶', 'Washerwoman', /^洗衣妇：/],
  ['Wudaozhe', '悟道者', 'Butler', /^管家：/],
] as const)('sets the %s disguise only from its seat marker', (presetRole, name, disguise, option) => {
  const prompt = name + '的认知身份';
  const store = mount(hostSnapshot({ phase: 'setup', secretSeats: [{ id: 's1', presetRole, trueFaction: presetRole === 'Marionette' ? 'evil' : 'good', drunk: false, poisoned: false }],
    setupChoices: [{ seat: 1, id: 'disguise', prompt, candidates: [disguise] }] }));
  fireEvent.click(screen.getByRole('button', { name: '菜单' }));
  fireEvent.click(screen.getByRole('button', { name: '对局设置' }));
  expect(screen.getByRole('button', { name: '随机预设角色' })).toBeTruthy();
  expect(screen.queryByRole('button', { name: new RegExp(prompt) })).toBeNull();
  navigate('圆桌');
  fireEvent.click(screen.getByRole('button', { name: `设置1号${name}认知角色` }));
  fireEvent.click(screen.getByRole('button', { name: option }));
  expect(store.commands.filter(command => command.type !== 'tick')).toEqual([{ type: 'roleChoice', id: 's1', key: 'disguise', text: disguise }]);
});

it.each([true, false])('sets the Alchemist ability from the seat corner (compact=%s)', small => {
  compact = small;
  const store = mount(hostSnapshot({ phase: 'setup', secretSeats: [{ id: 's1', presetRole: 'Alchemist', trueFaction: 'good', drunk: false, poisoned: false }],
    setupChoices: [{ seat: 1, id: 'ability', prompt: '炼金术士能力', candidates: ['Poisoner'] }] }));
  if (small) navigate('圆桌');
  fireEvent.click(screen.getByRole('button', { name: '设置1号炼金术士能力' }));
  fireEvent.click(screen.getByRole('button', { name: /^投毒者：/ }));
  expect(store.commands.filter(command => command.type !== 'tick')).toEqual([{ type: 'roleChoice', id: 's1', key: 'ability', text: 'Poisoner' }]);
  expect(screen.getByRole('tab', { name: small ? '座位' : '对局状态' }).getAttribute('aria-selected')).toBe('true');
});

it('maps AI-host preparation to five fixed destinations without a More drawer', () => {
  mount(playerSnapshot({ phase: 'setup', storytellerKind: 'ai', isRoomHost: true, rolesDealt: false }));
  expect(navigation().getAllByRole('button').map(button => button.textContent)).toEqual(['圆桌', 'AI 主持', '角色', '聊天', '日志']);
  fireEvent.click(screen.getByRole('button', { name: '菜单' }));
  expect(screen.getByRole('button', { name: 'AI 主持设置' })).toBeTruthy();
});

it('opens AI seat management without filling seats, including when all seats are occupied', () => {
  const state = playerSnapshot({ phase: 'setup', storytellerKind: 'ai', isRoomHost: true, rolesDealt: false });
  state.roomMembers[0]!.host = true;
  state.roomMembers[1]!.aiControlled = true;
  const store = mount(state);
  fireEvent.click(screen.getByRole('button', { name: '配置 AI 玩家' }));
  expect(screen.getByRole('tab', { name: '房间管理' }).getAttribute('aria-selected')).toBe('true');
  expect(screen.getByRole<HTMLButtonElement>('button', { name: '清除全部 AI' }).disabled).toBe(false);
  expect(store.commands.some(command => command.type === 'fillAiSeats')).toBe(false);

  act(() => store.replace({ ...state, seats: state.seats.map(seat => seat.number === 7 ? { ...seat, playerId: undefined, name: undefined } : seat),
    roomMembers: state.roomMembers.filter(member => member.seat !== 7) }));
  fireEvent.click(screen.getByRole('button', { name: '选择空座位添加 AI' }));
  fireEvent.click(screen.getByRole('button', { name: '7号，空座位' }));
  expect(store.commands.filter(command => command.type !== 'tick')).toEqual([{ type: 'addAiAtSeat', id: 's7' }]);
});

it('lets the AI host manage a single AI from the table and preserves tap to sit', () => {
  const state = playerSnapshot({ phase: 'setup', storytellerKind: 'ai', isRoomHost: true, rolesDealt: false });
  state.roomMembers[1]!.aiControlled = true;
  state.roomMembers.pop();
  state.seats[6] = { ...state.seats[6]!, playerId: undefined, name: undefined };
  const store = mount(state);
  navigate('圆桌');
  fireEvent.click(screen.getByRole('button', { name: '7号 空座位' }));
  fireEvent.click(screen.getByRole('button', { name: '在此座位添加 AI 玩家' }));
  expect(store.commands).toContainEqual({ type: 'addAiAtSeat', id: 's7' });
  fireEvent.click(screen.getByRole('button', { name: '7号，空座位' }));
  expect(store.commands).toContainEqual({ type: 'sit', id: 's7' });
  fireEvent.click(screen.getByRole('button', { name: '2号，玩家2' }));
  fireEvent.click(screen.getByRole('button', { name: '移除 AI 玩家' }));
  expect(store.commands.some(command => command.type === 'kick')).toBe(false);
  fireEvent.click(within(screen.getByRole('dialog')).getByRole('button', { name: '确认' }));
  expect(store.commands).toContainEqual({ type: 'kick', id: 'p2' });
});

it('only finishes a mobile optional pair at an allowed count and respects refreshed bounds', () => {
  const action = targetAction('Seamstress');
  const decision = { ...action.decision!, min: 0, max: 2, allowedCounts: [0, 2] };
  const snapshot = playerSnapshot({ myRole: { roleId: 'Seamstress', faction: 'good' }, myAction: { ...action, decision } });
  const store = mount(snapshot);
  navigate('角色');
  fireEvent.click(screen.getByRole('button', { name: '选择 2 名玩家' }));
  const finish = screen.getByRole<HTMLButtonElement>('button', { name: '完成返回' });
  expect(finish.disabled).toBe(false);
  fireEvent.click(screen.getByRole('button', { name: /^2号，/ }));
  expect(finish.disabled).toBe(true);
  act(() => store.replace({ ...snapshot, myAction: { ...action, decision: { ...decision, allowedCounts: undefined } } }));
  expect(finish.disabled).toBe(false);
});

it('returns a completed player selection to the retained action card and submits only there', async () => {
  const store = mount(playerSnapshot({ myRole: { roleId: 'Fortuneteller', faction: 'good' }, myAction: targetAction() }));
  navigate('角色');
  const choice = screen.getByRole('button', { name: '选择 2 名玩家' });
  fireEvent.click(choice);
  const finish = screen.getByRole<HTMLButtonElement>('button', { name: '完成返回' });
  expect(finish.disabled).toBe(true);
  fireEvent.click(screen.getByRole('button', { name: '1号，玩家1' }));
  expect(finish.disabled).toBe(true);
  navigate('日志');
  const journal = screen.getByRole('dialog', { name: '全局日志' });
  fireEvent.click(within(journal).getByRole('button', { name: '返回选择' }));
  expect(screen.getByRole('button', { name: '1号，玩家1', pressed: true })).toBeTruthy();
  fireEvent.click(screen.getByRole('button', { name: /^2号，玩家2/ }));
  expect(finish.disabled).toBe(false);
  fireEvent.click(finish);
  expect(screen.getByRole('button', { name: '选择 2 名玩家' })).toBe(choice);
  expect(choice.textContent).toMatch(/1号 玩家1.*2号 玩家2/);
  expect(store.commands.filter(command => command.type !== 'tick')).toEqual([]);
  const submit = screen.getByRole('button', { name: '确认选择' });
  await waitFor(() => expect(document.activeElement).toBe(submit));
  fireEvent.click(submit);
  expect(store.commands.filter(command => command.type !== 'tick')).toEqual([
    { type: 'submitAction', actionId: 'target-1', ids: ['s1', 's2'], roleIds: [] },
  ]);
  expect(screen.getByRole('region', { name: '已提交选择' }).textContent).toMatch(/玩家1.*玩家2/);
  expect(screen.queryByRole('button', { name: '选择 2 名玩家' })).toBeNull();
});

it('cancels a selection back to its origin and restores the original draft', () => {
  mount(playerSnapshot({ myRole: { roleId: 'Fortuneteller', faction: 'good' }, myAction: { ...targetAction(), targets: ['s3'] } }));
  navigate('角色');
  const choice = screen.getByRole('button', { name: '选择 2 名玩家' });
  fireEvent.click(choice);
  fireEvent.click(screen.getByRole('button', { name: '1号，玩家1' }));
  const dock = document.querySelector('.mobile-selection-dock')!;
  fireEvent.click(within(dock as HTMLElement).getByRole('button', { name: '取消' }));
  expect(screen.getByRole('button', { name: '选择 2 名玩家' })).toBe(choice);
  expect(choice.textContent).toContain('3号 玩家3');
  expect(choice.textContent).not.toContain('1号 玩家1');
  expect(screen.queryByRole('button', { name: '完成返回' })).toBeNull();
});

it('returns focus to the Yaggababble kill submission after picking its player in the daytime deck', async () => {
  mount(hostSnapshot({
    phase: 'day',
    dayStage: 'chat',
    storytellerPhraseTools: [{
      kind: 'yaggababble',
      seatId: 's7',
      phraseKey: 'yaggababble.phrase:今天天气真好',
      text: '今天天气真好',
      triggeredToday: 1,
      killsUsedToday: 0,
    }],
  }));
  navigate('决策');
  fireEvent.click(screen.getByRole('tab', { name: /牙噶巴卜/ }));
  fireEvent.click(screen.getByRole('button', { name: '选择牙噶巴卜死亡目标' }));
  fireEvent.click(screen.getByRole('button', { name: /^2号，玩家2/ }));
  fireEvent.click(screen.getByRole('button', { name: '完成返回' }));
  const submit = screen.getByRole<HTMLButtonElement>('button', { name: /确认死亡（1）/ });
  expect(submit.disabled).toBe(false);
  await waitFor(() => expect(document.activeElement).toBe(submit));
});

it('preserves an unsent chat draft through navigation and the desktop breakpoint', async () => {
  mount();
  navigate('聊天');
  fireEvent.click(within(screen.getByRole('navigation', { name: '对话列表' })).getByRole('button', { name: '进入对话：大群聊' }));
  const input = await screen.findByRole<HTMLTextAreaElement>('textbox', { name: '发给大群聊' });
  fireEvent.change(input, { target: { value: '尚未发送的线索' } });
  navigate('圆桌');
  navigate('聊天');
  expect(screen.getByRole('textbox', { name: '发给大群聊' })).toBe(input);
  act(() => { compact = false; mediaListeners.forEach(listener => listener()); });
  expect(screen.getByRole<HTMLTextAreaElement>('textbox', { name: '发给大群聊' }).value).toBe('尚未发送的线索');
  act(() => { compact = true; mediaListeners.forEach(listener => listener()); });
  expect(screen.getByRole<HTMLTextAreaElement>('textbox', { name: '发给大群聊' }).value).toBe('尚未发送的线索');
});

it('returns to the previous panel and keeps unsent text after opening game settings from the menu', async () => {
  mount(hostSnapshot({ phase: 'night', rolesDealt: true }));
  navigate('聊天');
  fireEvent.click(within(screen.getByRole('navigation', { name: '对话列表' })).getByRole('button', { name: '进入对话：大群聊' }));
  const draft = await screen.findByRole<HTMLTextAreaElement>('textbox', { name: '发给大群聊' });
  fireEvent.change(draft, { target: { value: '待确认' } });
  fireEvent.click(screen.getByRole('button', { name: '菜单' }));
  fireEvent.click(screen.getByRole('button', { name: '对局设置' }));
  fireEvent.click(screen.getByRole('button', { name: '关闭对局设置' }));
  expect(screen.getByRole('textbox', { name: '发给大群聊' })).toHaveProperty('value', '待确认');
});

it('keeps seat edits local until confirmed and sends a single time change from the dialog', () => {
  const snapshot = hostSnapshot({ phase: 'setup', rolesDealt: false });
  const { commands } = mount(snapshot);
  fireEvent.click(screen.getByRole('button', { name: '菜单' }));
  fireEvent.click(screen.getByRole('button', { name: '对局设置' }));
  expect(screen.getByRole('button', { name: '菜单' }).getAttribute('aria-expanded')).toBe('false');
  fireEvent.change(screen.getByRole('spinbutton', { name: '座位人数' }), { target: { value: String(snapshot.seats.length + 1) } });
  expect(commands.some(command => command.type === 'setSeatCount')).toBe(false);
  fireEvent.click(screen.getByRole('button', { name: '确认座位人数' }));
  expect(commands).toContainEqual({ type: 'setSeatCount', value: snapshot.seats.length + 1 });
  expect(screen.queryByRole('spinbutton', { name: '白天公聊' })).toBeNull();
  fireEvent.click(screen.getByRole('button', { name: '时间配置' }));
  const dialog = within(screen.getByRole('dialog', { name: '时间配置' }));
  fireEvent.click(dialog.getByRole('button', { name: '增加白天公聊' }));
  fireEvent.click(dialog.getByRole('button', { name: '关闭弹窗' }));
  expect(screen.queryByRole('dialog', { name: '时间配置' })).toBeNull();
  expect(commands.filter(command => command.type === 'time')).toEqual([{ type: 'time', key: 'chat', value: snapshot.times.chat + 30 }]);
});
