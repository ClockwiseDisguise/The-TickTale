// @vitest-environment jsdom
import { act, cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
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
  vi.stubGlobal('ResizeObserver', class { observe() {} disconnect() {} });
  vi.spyOn(window, 'scrollTo').mockImplementation(() => {});
  vi.spyOn(globalThis, 'fetch').mockResolvedValue(Response.json({}));
  Object.defineProperty(HTMLElement.prototype, 'scrollIntoView', { configurable: true, value: vi.fn() });
  Object.defineProperty(HTMLDialogElement.prototype, 'showModal', { configurable: true, value() { this.setAttribute('open', ''); } });
  Object.defineProperty(HTMLDialogElement.prototype, 'close', { configurable: true, value() { this.removeAttribute('open'); } });
});
afterEach(() => { cleanup(); vi.restoreAllMocks(); vi.unstubAllGlobals(); });

function mount(snapshot: RoomSnapshot = playerSnapshot({ deadline: 43_000 })) {
  const store = snapshotStore(snapshot);
  store.adapter.chat = {
    history: async () => ({ channel: 'public', entries: [], head: 0, hasMore: false }),
    send: async () => {},
    subscribe: () => () => {},
  };
  const view = render(<GameRoom room={{ ...room, viewer: snapshot.viewer }} adapterFactory={() => store.adapter}
    onLeave={() => {}} onProfile={() => {}} now={now} />);
  return { ...view, ...store };
}
function navigation() { return within(screen.getByRole('navigation', { name: '房间主导航' })); }
function navigate(name: string) { fireEvent.click(navigation().getByRole('button', { name })); }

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
  fireEvent.click(screen.getByRole('button', { name: '发送信息' }));
  expect(store.commands.filter(command => command.type === 'answer')).toEqual([{ type: 'answer', actionId: action.id,
    answer: { type: 'dreamerRoles', player: { seat: 2 }, goodRole: 'empath', evilRole: 'imp' } }]);
});

it('offers five player destinations and keeps phase/countdown visible while changing panels', async () => {
  const view = mount();
  expect(navigation().getAllByRole('button').map(button => button.textContent)).toEqual(['圆桌', '角色', '投票', '聊天', '更多']);
  const header = view.container.querySelector('.mobile-room-header')!;
  expect(header.textContent?.replace(/\s/g, '')).toContain('第1夜');
  expect(header.textContent).toContain('00:42');
  navigate('圆桌');
  expect(screen.getByRole('tab', { name: '座位' })).toBeTruthy();
  expect(screen.getByRole('tab', { name: '剧本' })).toBeTruthy();
  expect(screen.getByRole('tab', { name: '成员' })).toBeTruthy();
  navigate('聊天');
  fireEvent.click(within(screen.getByRole('navigation', { name: '对话列表' })).getByRole('button', { name: '进入对话：大群聊' }));
  expect(await screen.findByRole('textbox', { name: '发给大群聊' })).toBeTruthy();
  expect(header.textContent).toContain('00:42');
  expect(view.container.querySelectorAll('.game-box--mobile-active')).toHaveLength(1);
});

it('maps storyteller and spectator destinations to their permitted operations', () => {
  const host = mount(hostSnapshot());
  expect(navigation().getAllByRole('button').map(button => button.textContent)).toEqual(['圆桌', '决策', '设置', '聊天', '日志']);
  host.unmount();
  mount(playerSnapshot({ viewer: 'spectator', myRole: undefined, selfSeatId: undefined }));
  expect(navigation().getAllByRole('button').map(button => button.textContent)).toEqual(['圆桌', '投票', '聊天', '日志']);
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

it('applies a lunatic disguise from the seat marker without opening the settings panel', () => {
  const store = mount(hostSnapshot({ phase: 'setup', secretSeats: [{ id: 's1', presetRole: 'Lunatic', trueFaction: 'good', drunk: false, poisoned: false }],
    setupChoices: [{ seat: 1, id: 'disguise', prompt: '疯子：选择他自以为是的恶魔角色', candidates: ['Imp'] }] }));
  navigate('圆桌');
  fireEvent.click(screen.getByRole('button', { name: '设置1号疯子认知角色' }));
  fireEvent.click(screen.getByRole('button', { name: /^小恶魔：/ }));
  expect(store.commands.filter(command => command.type !== 'tick')).toEqual([{ type: 'roleChoice', id: 's1', key: 'disguise', text: 'Imp' }]);
});

it('maps AI-host preparation and reveals More destinations with Escape and current-item feedback', () => {
  mount(playerSnapshot({ phase: 'setup', storytellerKind: 'ai', isRoomHost: true, rolesDealt: false }));
  expect(navigation().getAllByRole('button').map(button => button.textContent)).toEqual(['圆桌', 'AI 主持', '角色', '聊天', '更多']);
  const more = navigation().getByRole('button', { name: '更多' });
  more.focus();
  fireEvent.click(more);
  const drawer = screen.getByRole('dialog');
  expect(within(drawer).getByRole('button', { name: '提名投票' })).toBeTruthy();
  expect(within(drawer).getByRole('button', { name: '公开声明' })).toBeTruthy();
  expect(within(drawer).getByRole('button', { name: '全局日志' })).toBeTruthy();
  fireEvent(drawer, new Event('cancel', { cancelable: true }));
  expect(screen.queryByRole('dialog')).toBeNull();
  expect(document.activeElement).toBe(more);
  fireEvent.click(more);
  fireEvent.click(within(screen.getByRole('dialog')).getByRole('button', { name: '全局日志' }));
  expect(screen.queryByRole('dialog')).toBeNull();
  const selected = navigation().getByRole('button', { name: '全局日志' });
  expect(selected.getAttribute('aria-current') === 'page' || selected.getAttribute('aria-pressed') === 'true').toBe(true);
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

it.each([
  ['说书人裁定死亡', '选择裁定死亡的玩家', '裁定死亡'],
  ['疯狂判定', '选择疯狂裁定对象', '提交疯狂判定'],
])('returns focus to the original %s submission after picking its player', async (section, picker, submitLabel) => {
  mount(hostSnapshot({ phase: 'day', dayStage: 'chat' }));
  navigate('决策');
  fireEvent.click(screen.getByText(section));
  if (section === '疯狂判定') fireEvent.change(screen.getByRole('textbox'), { target: { value: '公开声称的信息与疯狂要求不符' } });
  fireEvent.click(screen.getByRole('button', { name: picker }));
  fireEvent.click(screen.getByRole('button', { name: /^2号，玩家2/ }));
  fireEvent.click(screen.getByRole('button', { name: '完成返回' }));
  const submit = screen.getByRole<HTMLButtonElement>('button', { name: submitLabel });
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
