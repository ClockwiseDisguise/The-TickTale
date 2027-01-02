// @vitest-environment jsdom
import { act, fireEvent, render, screen, within } from '@testing-library/react';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import type { SimulationState } from '@ticktale/protocol';
import { GameRoom } from '../../src/features/game/GameRoom';
import type { StorytellerSnapshot } from '../../src/features/game/model';
import { LiveProvider } from '../../src/features/single-player/live-storytelling/context';
import { SimulationSession } from '../../src/features/single-player/session';
import { cleanupGameRoom, mockGameRoomBrowser } from '../fixtures/gameRoom';
import { journalEntry } from '../fixtures/journal';
import { hostSnapshot, networkSnapshot, room, snapshotStore, targetAction } from '../fixtures/snapshots';

beforeEach(mockGameRoomBrowser);
afterEach(cleanupGameRoom);

function mount(patch: Partial<StorytellerSnapshot>, compact = false) {
  vi.stubGlobal('matchMedia', (query: string) => ({
    matches: compact && query === '(max-width: 900px)', addEventListener() {}, removeEventListener() {},
  }));
  const state: SimulationState = { id: 'live', mode: 'live-storytelling', hostId: 'host', actors: [],
    clockNow: 0, tasks: [], snapshot: networkSnapshot() };
  if (patch.phase === 'day') {
    state.snapshot.game = { id: 'game', phase: 'day', dayStage: 'chat', dayNumber: 1, lifecycle: 'running',
      busy: false, players: [], actions: [], journalHead: 0, journalEpoch: 'epoch', decisions: [],
      nominations: [], pendingExecution: null, executionResolved: false, voting: null, verdict: null };
    state.liveDay = [{ self: { seat: 1, role: 'savant', alignment: 'good' } },
      { self: { seat: 2, role: 'artist', alignment: 'good' } }];
  }
  const snapshot = hostSnapshot({ ...patch, rolesDealt: true, journalStatus: { loading: false, hasEarlier: true },
    journal: [journalEntry(2, { type: 'public.claim', seat: 2, claim: { type: 'statement', text: '钟楼记录' } })] });
  const store = snapshotStore(snapshot);
  const workspace = (state: SimulationState) => <LiveProvider session={new SimulationSession(state, async () => ({ state }))} state={state}>
    <GameRoom simulation room={room} adapterFactory={() => store.adapter} onLeave={() => {}} onProfile={() => {}} />
  </LiveProvider>;
  const { rerender } = render(workspace(state));
  return { ...store, snapshot, game: state.snapshot.game, setLocked: (liveLocked: boolean) => rerender(workspace({ ...state, liveLocked })) };
}

const button = (name: string | RegExp) => screen.getByRole('button', { name });
const journal = () => screen.getByRole('dialog', { name: '全局日志' });

it('线下守鸦人选择告知角色时可查阅历史，返回保留角色、滚动和未提交的裁定', () => {
  const base = targetAction('Ravenkeeper');
  const { commands, snapshot, replace } = mount({ queue: [{ ...base, stage: 'decision', decision: {
    ...base.decision!, kind: 'storyteller', ownerSeat: undefined, roleId: 'ravenkeeper',
    type: 'information', reference: { poisoned: true }, information: { type: 'information', shape: 'role',
      field: 'role', editable: true, targets: [3], roles: ['imp', 'empath'], value: { type: 'playerRole', player: { seat: 3 }, role: 'empath' } },
  } }] });
  fireEvent.click(button('选择告知角色'));
  fireEvent.click(button(/^小恶魔：/));
  const script = screen.getByRole('tabpanel', { name: '剧本信息' });
  script.scrollTop = 240;
  const tab = screen.getByRole('tab', { name: '全局日志' });
  expect(screen.getByRole('tab', { name: '提名投票' })).toHaveProperty('disabled', true);
  fireEvent(window, new Event('resize'));
  expect(tab.tabIndex).toBe(0);
  tab.focus();
  fireEvent.click(tab);
  expect(journal().textContent).toContain('钟楼记录');
  fireEvent.click(within(journal()).getByRole('button', { name: '加载更早记录' }));
  act(() => replace({ ...snapshot, journal: [journalEntry(1, { type: 'game.started' }), ...snapshot.journal] }));
  fireEvent.click(button('返回选择'));
  expect(document.activeElement).toBe(tab);
  expect(screen.getByRole('tabpanel', { name: '剧本信息' }).scrollTop).toBe(240);
  expect(button(/^小恶魔：/).getAttribute('aria-pressed')).toBe('true');
  expect(button('确认信息')).toHaveProperty('disabled', false);
  expect(commands.filter(command => command.type !== 'tick')).toEqual([{ type: 'loadHistory' }]);
});

it('手机底栏在选人时只放行日志，关闭后可继续选满并回到原草稿', () => {
  const { commands } = mount({ queue: [targetAction()] }, true);
  fireEvent.click(button('选择 2 名玩家'));
  fireEvent.click(button(/^2号，/));
  const nav = within(screen.getByRole('navigation', { name: '房间主导航' }));
  expect(nav.getByRole('button', { name: '投票' })).toHaveProperty('disabled', true);
  fireEvent.click(nav.getByRole('button', { name: '日志' }));
  expect(journal().textContent).toContain('钟楼记录');
  fireEvent(journal(), new Event('cancel', { cancelable: true }));
  expect(screen.queryByRole('dialog', { name: '全局日志' })).toBeNull();
  expect(button(/^2号，/).getAttribute('aria-pressed')).toBe('true');
  fireEvent.click(button(/^3号，/));
  fireEvent.click(button('完成返回'));
  expect(button('记录选择')).toHaveProperty('disabled', false);
  expect(commands.filter(command => command.type !== 'tick')).toEqual([]);
});

it('代录公开声明时查阅日志不关闭猜测角色弹窗，也不清空已选择的玩家', () => {
  const { commands } = mount({ phase: 'day', script: { ...hostSnapshot().script!, roles: ['Juggler', 'Imp'] } });
  fireEvent.click(button('假跳声明'));
  fireEvent.click(button(/^1号，/));
  const claim = within(screen.getByRole('dialog', { name: /公开声明/ }));
  fireEvent.click(claim.getByRole('button', { name: '选择玩家' }));
  fireEvent.click(within(screen.getByRole('dialog', { name: '选择玩家' })).getByRole('button', { name: /2号/ }));
  fireEvent.click(claim.getByRole('button', { name: '猜测角色' }));
  const picker = within(screen.getByRole('dialog', { name: '猜测角色' }));
  fireEvent.click(picker.getByRole('button', { name: '全局日志' }));
  fireEvent.click(within(journal()).getByRole('button', { name: '返回选择' }));
  fireEvent.click(picker.getByRole('button', { name: '小恶魔' }));
  expect(claim.getByRole('button', { name: /记录声明/ })).toHaveProperty('disabled', false);
  expect(commands.filter(command => command.type !== 'tick')).toEqual([]);
});

it('代录、裁定和结果共用一个弹窗，保留当前行动卡和私访草稿', () => {
  const { game, snapshot, replace } = mount({ phase: 'day', gameId: 'live-claim',
    script: { ...hostSnapshot().script!, roles: ['Savant', 'Artist', 'Slayer', 'Imp'] } });
  const artist = screen.getByRole('tab', { name: /2号 艺术家/ });
  fireEvent.click(artist);
  fireEvent.change(screen.getByLabelText('提问内容'), { target: { value: '今天有人中毒吗？' } });
  fireEvent.click(button('假跳声明'));
  fireEvent.click(button(/^1号，/));
  const dialog = screen.getByRole('dialog', { name: /公开声明/ });
  const currentStep = () => dialog.querySelector('[aria-current="step"]')?.textContent;
  const title = within(dialog).getByRole('heading', { level: 2 }).textContent;
  expect(title).toContain('1号 玩家1');
  expect(currentStep()).toBe('代录');
  const review = { id: 'bluff', actor: 1, day: 1, claim: { type: 'slayer' as const, target: 3, intentId: 'bluff' } };
  game!.pendingDeclarationReview = review;
  act(() => replace({ ...snapshot, pendingDeclarationReview: review, declarationReviewDetails: {
    id: review.id, actor: 1, day: 1, stage: 'review', actualRole: 'savant', alive: true, drunk: false, poisoned: false, eligible: false,
  } }));
  expect(artist.getAttribute('aria-selected')).toBe('true');
  expect(screen.queryByRole('tab', { name: /猎手/ })).toBeNull();
  expect(currentStep()).toBe('裁定');
  expect(within(dialog).getByRole('heading', { level: 2 }).textContent).toBe(title);
  const target = within(dialog).getByText('玩家3');
  expect(within(dialog).getByText(/不具备猎手能力/)).toBeTruthy();
  fireEvent.click(within(dialog).getByRole('button', { name: '确认射击' }));
  game!.pendingDeclarationReview = undefined;
  act(() => replace({ ...snapshot, declarationPresentation: { ...review, stage: 'revealed',
    startedAt: 1, revealAt: 1, resultText: '没有发生任何事' } }));
  expect(currentStep()).toBe('结果');
  expect(within(dialog).getByRole('heading', { level: 2 }).textContent).toBe(title);
  expect(within(dialog).getByText('玩家3')).toBe(target);
  expect(within(dialog).queryByText(/不具备猎手能力/)).toBeNull();
  expect(within(dialog).getByRole('status').textContent).toBe('没有发生任何事');
  fireEvent.click(within(dialog).getByRole('button', { name: '继续' }));
  expect(screen.queryByRole('dialog')).toBeNull();
  expect(screen.getByRole('tab', { name: /2号 艺术家/, selected: true })).toBe(artist);
  expect(screen.getByLabelText('提问内容')).toHaveProperty('value', '今天有人中毒吗？');
});

it('交接锁定时不显示主持日志，解锁后仍停留在原选择', () => {
  const { setLocked } = mount({ queue: [targetAction()] });
  fireEvent.click(button('选择 2 名玩家'));
  fireEvent.click(screen.getByRole('tab', { name: '全局日志' }));
  expect(journal().textContent).toContain('钟楼记录');
  setLocked(true);
  expect(screen.getByRole('dialog', { name: '已遮屏' }).textContent).not.toContain('钟楼记录');
  setLocked(false);
  expect(screen.queryByRole('dialog', { name: '全局日志' })).toBeNull();
  expect(button(/^2号，/)).toHaveProperty('disabled', false);
});
