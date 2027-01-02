// @vitest-environment jsdom
import { StrictMode } from 'react';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { act, cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { networkSnapshot, profile } from '../fixtures/snapshots';
import { mockResizeObserver } from '../fixtures/browser';
import { mockDialogMethods } from '../fixtures/dialog';
import type { DecisionDto, GameDto, LiveSaveCommand, LiveSaveSummary, SimulationOperation, SimulationState } from '@ticktale/protocol';
import { SinglePlayerPage } from '../../src/features/single-player/SinglePlayerPage';
import { GuestStorytellerPage } from '../../src/features/single-player/GuestStorytellerPage';
import { removeLocalScript, saveLocalScript } from '../../src/features/scripts/localScripts';
import { openGuestTable } from '../../src/features/single-player/guestApi';
import { PrivacyScreen, type Presentation } from '../../src/features/single-player/live-storytelling/presentation';
import { createPreparationDraft } from '../../src/features/game/preparation/draft';
import { App } from '../../src/app/App';
import { ToastViewport } from '../../src/shared/ui/ToastViewport';
import { clearToasts } from '../../src/shared/ui/useToast';

let state: SimulationState;
let operations: SimulationOperation[];
let reads: string[];
const json = (data: unknown) => new Response(JSON.stringify(data), { status: 200, headers: { 'content-type': 'application/json' } });
const current: LiveSaveSummary = { id: 'save-a', name: '周末场', version: 3, scriptName: '暗流涌动', seatCount: 7, phase: '准备中', finished: false, createdAt: 1000, updatedAt: 2000 };
beforeEach(() => {
  sessionStorage.clear(); history.replaceState({}, '', '#single-player');
  state = { id: 'simulation-one', mode: 'manual', hostId: 'host', clockNow: 1_000, actors: [{ id: 'host', name: '说书人', seat: null, storyteller: true }, ...Array.from({ length: 7 }, (_, i) => ({ id: `p${i + 1}`, name: `玩家${i + 1}`, seat: i + 1, storyteller: false }))], snapshot: networkSnapshot(), tasks: [{ id: 'p1:vote', actorId: 'p1', label: '玩家1 待投票', panel: 'vote' }] };
  operations = []; reads = [];
  vi.stubGlobal('fetch', async (input: string, init?: RequestInit) => {
    reads.push(input);
    if (input === '/api/auth/me') return json({ ...profile, id: 'real-owner', displayName: '真实账号', avatar: null });
    if (input === '/api/rooms/mine') return json({ activeRoom: null });
    if (input === '/api/friends/pending-count') return json({ requests: 0, invitations: 0 });
    if (input === '/api/single-player') return json({ state });
    const operation = JSON.parse(String(init!.body)) as SimulationOperation;
    operations.push(operation);
    if (operation.type === 'advance') state = { ...state, clockNow: state.clockNow + operation.seconds * 1_000 };
    if (operation.type === 'restart') state = { ...state, id: 'simulation-two', clockNow: 1_000 };
    return json({ state, result: { accepted: true } });
  });
  mockResizeObserver();
  vi.spyOn(window, 'scrollTo').mockImplementation(() => {});
  mockDialogMethods();
});
afterEach(() => { cleanup(); clearToasts(); vi.useRealTimers(); vi.restoreAllMocks(); vi.unstubAllGlobals(); });

it('opens the manual simulator from the lobby, restores its route on refresh and returns to the lobby', async () => {
  history.replaceState({}, '', '#lobby');
  const first = render(<App />);
  await act(async () => { await vi.dynamicImportSettled(); });
  fireEvent.click(await screen.findByRole('tab', { name: '单人模拟' }));
  await screen.findByRole('button', { name: /打开单人模拟/ });
  expect(screen.getByRole('button', { name: /真实账号，个人菜单/ })).toBeTruthy();
  expect(reads.some(path => path.startsWith('/api/single-player'))).toBe(false);
  fireEvent.click(screen.getByRole('button', { name: /打开单人模拟/ }));
  await act(async () => { await vi.dynamicImportSettled(); });
  await screen.findByRole('button', { name: '切换到说书人' });
  await waitFor(() => expect(location.hash).toBe('#single-player/simulation-one'));
  first.unmount();
  render(<App />);
  await screen.findByRole('button', { name: '切换到说书人' });
  expect(location.hash).toBe('#single-player/simulation-one');
  const controls = screen.getByRole('complementary', { name: '单人模拟控制' });
  fireEvent.click(within(controls).getByRole('button', { name: '返回大厅' }));
  expect(await screen.findByRole('button', { name: /打开线下说书/ })).toBeTruthy();
  expect(location.hash).toBe('#lobby');
});

it('普通结果不能进入魔典交接屏，即使已设码锁定也不显示答案', () => {
  state.mode = 'live-storytelling';
  const content: Presentation = {
    seat: 1, seats: [], sessionId: state.id,
    info: {
      id: 'reading', channel: 'ability', round: 1, messageType: 'demonAmongTwo', sourceRoleId: 'fortuneteller',
      text: '1号和2号中有恶魔。', playerIds: ['1', '2'], value: true,
    },
  };
  const hide = vi.fn();
  const view = (patch: Partial<SimulationState>) => <PrivacyScreen state={{ ...state, ...patch }}
    content={content} hide={hide} onReturn={vi.fn()} />;
  const { rerender } = render(view({ liveLocked: false }));
  expect(screen.queryByText('按住查看')).toBeNull();
  rerender(view({ liveLocked: true }));
  expect(screen.queryByRole('button', { name: /按住/ })).toBeNull();
  expect(screen.getByRole('dialog').textContent).not.toMatch(/1号|2号|恶魔|有/);
  expect(screen.getByRole('button', { name: '返回说书人' })).toBeTruthy();
  fireEvent.blur(window);
  expect(hide).toHaveBeenCalled();
  rerender(view({ liveLocked: true, liveGrantId: 'expired' }));
  expect(screen.queryByText('有')).toBeNull();
  expect(screen.queryByText('按住查看')).toBeNull();
});

function openLiveOptions() {
  fireEvent.click(screen.getByRole('button', { name: '更多设置' }));
  return within(screen.getByRole('group', { name: '房间选项' }));
}

it.each([false, true])('线下说书从菜单遮屏，重开和退出需要确认（游客 %s）', async guest => {
  state = { ...state, mode: 'live-storytelling', liveSave: current };
  history.replaceState({}, '', guest ? '/storyteller/' : '#single-player/live-storytelling/simulation-one');
  const leave = vi.fn();
  render(guest ? <GuestStorytellerPage /> : <SinglePlayerPage initialMode="live-storytelling" onLeave={leave} />);
  await act(async () => { await vi.dynamicImportSettled(); });
  await screen.findByRole('button', { name: '更多设置' });
  expect(screen.queryByRole('button', { name: /^(暂停并遮屏|重新开始|退出对局|操作演示)$/ })).toBeNull();
  fireEvent.click(openLiveOptions().getByRole('button', { name: '暂停并遮屏' }));
  expect(screen.queryByRole('button', { name: '更多设置' })).toBeNull();
  fireEvent.click(screen.getByRole('button', { name: '返回说书人' }));
  const menu = openLiveOptions();
  expect(menu.getByRole('button', { name: '对局设置' })).toBeTruthy();
  expect(menu.getByRole('button', { name: '操作演示' })).toBeTruthy();
  expect(menu.getByRole('button', { name: '显示设置' })).toBeTruthy();
  expect(menu.queryByRole('group', { name: '座位布局' })).toBeNull();
  expect(menu.queryByRole('switch', { name: '显示玩家头像' })).toBeNull();
  expect(menu.queryByRole('radiogroup', { name: '界面主题' })).toBeNull();
  expect(menu.queryByRole('button', { name: '体验说明' })).toBeNull();
  fireEvent.click(menu.getByRole('button', { name: '重新开始' }));
  expect(screen.queryByRole('group', { name: '房间选项' })).toBeNull();
  fireEvent.click(screen.getByRole('button', { name: '继续当前对局' }));
  expect(operations.some(operation => operation.type === 'restart')).toBe(false);
  fireEvent.click(openLiveOptions().getByRole('button', { name: '退出对局' }));
  expect(screen.getByRole('dialog', { name: guest ? '结束游客体验？' : '返回大厅' })).toBeTruthy();
  expect(leave).not.toHaveBeenCalled();
  history.replaceState({}, '', '/');
});

it.each(['manual', 'live-storytelling'] as const)('注册账号在 %s 可独立查看对应演示，结束后仍是原局', async mode => {
  const live = mode === 'live-storytelling';
  state = { ...state, mode, ...(live && { liveSave: current }) };
  localStorage.setItem('ticktale.guest.hideTutorial', '1');
  try {
    render(<SinglePlayerPage initialMode={mode} onLeave={vi.fn()} />);
    await act(async () => { await vi.dynamicImportSettled(); });
    await screen.findByRole('button', { name: live ? '周末场 切换存档' : '切换到说书人' });
    if (live) openLiveOptions();
    const title = live ? '操作演示' : '新手教程';
    fireEvent.click(await screen.findByRole('button', { name: title }));
    const dialog = screen.getByRole('dialog', { name: title });
    const guide = within(dialog);
    const tips: string[] = [];
    for (let i = 0; i < 10; i++) {
      tips.push(dialog.textContent!);
      expect(document.querySelector('[data-guest-preview="dynamic"]')?.hasAttribute('inert')).toBe(true);
      const next = guide.queryByRole('button', { name: '下一步' });
      if (!next) break;
      fireEvent.click(next);
    }
    if (live) {
      expect(tips).toHaveLength(9);
      expect(tips.join('')).toContain('回看玩家信息');
    }
    expect(tips.join('')).toContain(live ? '切换存档' : '切换身份');
    expect(tips.join('').includes('给玩家看')).toBe(live);
    expect(tips.join('')).toContain(live ? '记录投票' : '待办');
    fireEvent.click(guide.getByRole('button', { name: live ? '完成演示' : '完成教程' }));
    expect(document.querySelector('[data-guest-preview]')).toBeNull();
    expect(operations.filter(op => op.type !== 'snapshot')).toEqual([]);
    expect(screen.getByRole('button', { name: live ? '周末场 切换存档' : '切换到说书人' })).toBeTruthy();
  } finally { localStorage.removeItem('ticktale.guest.hideTutorial'); }
});

it('首次进入游客模式只提示一次，刷新不再提示，仍可从菜单重看', async () => {
  vi.stubGlobal('matchMedia', () => ({ matches: true, addEventListener() {}, removeEventListener() {} }));
  history.replaceState({}, '', '/storyteller/');
  const snapshot = structuredClone(state.snapshot);
  snapshot.setup.script = null;
  snapshot.configuration!.script = null;
  state = { ...state, snapshot, mode: 'live-storytelling', liveSave: current };
  const key = 'ticktale.guest.tutorialHintSeen';
  localStorage.removeItem(key);
  try {
    const first = render(<StrictMode><GuestStorytellerPage /></StrictMode>);
    await screen.findByRole('group', { name: '操作演示提示' });
    expect(screen.queryByRole('dialog')).toBeNull();
    first.unmount();
    const refreshed = render(<GuestStorytellerPage />);
    await screen.findByRole('button', { name: '菜单' });
    expect(screen.queryByRole('group', { name: '操作演示提示' })).toBeNull();
    fireEvent.click(screen.getByRole('button', { name: '菜单' }));
    expect(screen.getByRole('button', { name: '操作演示' })).toBeTruthy();
    refreshed.unmount();

    localStorage.removeItem(key);
    render(<GuestStorytellerPage />);
    fireEvent.click(await screen.findByRole('button', { name: '查看操作演示' }));
    expect(screen.getByRole('dialog', { name: '操作演示' })).toBeTruthy();
    fireEvent.click(screen.getByRole('button', { name: '跳过演示' }));
    expect(screen.queryByRole('group', { name: '操作演示提示' })).toBeNull();
    expect(reads).not.toContain('/api/single-player/demo-hint');
  } finally { localStorage.removeItem(key); }
});

it('登录账号按服务端记录提示一次，换设备或存档不重复，换账号仍可提示', async () => {
  const snapshot = structuredClone(state.snapshot);
  snapshot.setup.script = null;
  snapshot.configuration!.script = null;
  state = { ...state, snapshot, mode: 'live-storytelling', liveSave: { ...current, scriptName: null } };
  const original = fetch;
  let ownerId = 'owner-a';
  const claimed = new Set<string>();
  vi.stubGlobal('fetch', async (input: string, init?: RequestInit) => {
    if (input === '/api/auth/me') return json({ ...profile, id: ownerId, avatar: null });
    if (input === '/api/single-player/demo-hint' && init?.method === 'POST') {
      const show = !claimed.has(ownerId);
      claimed.add(ownerId);
      return json({ show });
    }
    return original(input, init);
  });
  const open = () => render(<StrictMode><SinglePlayerPage initialMode="live-storytelling" onLeave={vi.fn()} /></StrictMode>);
  const hint = { name: '操作演示提示' };
  localStorage.setItem('ticktale.guest.tutorialHintSeen', '1');
  try {
    const first = open();
    const prompt = await screen.findByRole('group', hint);
    expect(localStorage.getItem('ticktale.live.tutorialHintSeen:owner-a')).toBeNull();
    expect(screen.queryByRole('dialog')).toBeNull();
    fireEvent.click(within(prompt).getByRole('button', { name: '查看操作演示' }));
    expect(screen.getByRole('dialog', { name: '操作演示' })).toBeTruthy();
    fireEvent.click(screen.getByRole('button', { name: '跳过演示' }));
    expect(screen.queryByRole('group', hint)).toBeNull();
    first.unmount();

    state = { ...state, id: 'simulation-two', liveSave: { ...state.liveSave!, id: 'save-b', name: '新存档' } };
    const reopened = open();
    await screen.findByRole('button', { name: '新存档 切换存档' });
    await act(async () => { await vi.dynamicImportSettled(); });
    expect(screen.queryByRole('group', hint)).toBeNull();
    expect(openLiveOptions().getByRole('button', { name: '操作演示' })).toBeTruthy();
    reopened.unmount();

    ownerId = 'owner-b';
    const second = open();
    fireEvent.click(await screen.findByRole('button', { name: '关闭操作演示提示' }));
    expect(screen.queryByRole('group', hint)).toBeNull();
    second.unmount();

    ownerId = 'legacy';
    localStorage.setItem('ticktale.live.tutorialHintSeen:legacy', '1');
    open();
    await waitFor(() => expect(claimed.has('legacy')).toBe(true));
    expect(screen.queryByRole('group', hint)).toBeNull();
  } finally {
    localStorage.removeItem('ticktale.guest.tutorialHintSeen');
    localStorage.removeItem('ticktale.live.tutorialHintSeen:legacy');
  }
});

it('游客只点下一步就能从开局看到计票，结束即移除演示且不发出对局操作', async () => {
  history.replaceState({}, '', '/storyteller/');
  state = { ...state, mode: 'live-storytelling', liveSave: current };
  localStorage.removeItem('ticktale.guest.hideTutorial');
  render(<StrictMode><GuestStorytellerPage /></StrictMode>);
  await act(async () => { await vi.dynamicImportSettled(); });
  const start = openLiveOptions().getByRole('button', { name: '操作演示' });
  const beforeTour = operations.length;
  fireEvent.click(start);
  const dialog = screen.getByRole('dialog', { name: '操作演示' });
  const guide = within(dialog);
  const next = guide.getByRole('button', { name: '下一步' });
  expect(document.activeElement).toBe(next);
  expect(dialog.querySelector('.guest-tour__ring')).toBeTruthy();
  const chapters = new Set<string>();
  const roles: string[] = [];
  let sawBallot = false;
  let totalSteps = 0;
  for (let i = 0; i < 10; i++) {
    totalSteps += 1;
    const preview = document.querySelector('.game-workspace .game-box--dynamic [data-guest-preview]')!;
    expect(preview.hasAttribute('inert')).toBe(true);
    chapters.add(preview.closest('.game-app')!.getAttribute('data-phase')!);
    const role = preview.querySelector('.action-deck--roles [role="tab"][aria-selected="true"]');
    if (guide.queryByRole('heading', { name: '回看玩家信息' })) {
      expect(preview.querySelector('[role="tab"][aria-selected="true"]')?.textContent).toBe('第1夜');
      expect(preview.textContent).toContain('按住给 2 号看');
    }
    if (role) {
      roles.push(role.getAttribute('aria-label')!);
      expect(preview.querySelector('.action-shell__header')!.textContent).toContain(role.getAttribute('aria-label'));
    }
    if (preview.textContent?.includes('完成计票')) sawBallot = true;
    const nextButton = guide.queryByRole('button', { name: '下一步' });
    if (!nextButton) break;
    fireEvent.click(nextButton);
  }
  expect(totalSteps).toBe(9);
  expect([...chapters]).toEqual(['setup', 'night', 'day']);
  expect([...new Set(roles)]).toEqual(['投毒者', '占卜师']);
  expect(sawBallot).toBe(true);
  fireEvent.click(guide.getByRole('button', { name: '完成演示' }));
  expect(dialog.isConnected).toBe(false);
  expect(document.querySelector('[data-guest-preview]')).toBeNull();
  expect(operations.slice(beforeTour)).toEqual([]);
  history.replaceState({}, '', '/');
});

it('游客操作演示只由用户开启，关闭后仍可从菜单重看', async () => {
  history.replaceState({}, '', '/storyteller/');
  state = { ...state, mode: 'live-storytelling', liveSave: current };
  localStorage.removeItem('ticktale.guest.hideTutorial');
  const first = render(<StrictMode><GuestStorytellerPage /></StrictMode>);
  await act(async () => { await vi.dynamicImportSettled(); });
  const start = openLiveOptions().getByRole('button', { name: '操作演示' });
  expect(screen.queryByRole('dialog')).toBeNull();
  fireEvent.click(start);
  const guide = within(screen.getByRole('dialog', { name: '操作演示' }));
  fireEvent.click(guide.getByRole('button', { name: '下一步' }));
  expect(guide.getByRole('heading', { name: '分配角色' })).toBeTruthy();
  fireEvent.click(guide.getByRole('button', { name: '下一步' }));
  expect(guide.getByRole('heading', { name: '查看身份' })).toBeTruthy();
  expect(document.querySelector('[data-guest-preview="table"] .game-seat[aria-label^="2号，"]')).toBeTruthy();
  fireEvent.click(guide.getByRole('button', { name: '上一步' }));
  expect(guide.getByRole('heading', { name: '分配角色' })).toBeTruthy();
  fireEvent.click(screen.getByRole('button', { name: '跳过演示' }));
  expect(screen.queryByRole('button', { name: '操作演示' })).toBeNull();
  first.unmount();
  render(<GuestStorytellerPage />);
  await screen.findByRole('button', { name: '更多设置' });
  expect(screen.queryByRole('button', { name: '操作演示' })).toBeNull();
  fireEvent.click(openLiveOptions().getByRole('button', { name: '操作演示' }));
  const reopened = screen.getByRole('dialog', { name: '操作演示' });
  expect(within(reopened).getByRole('heading', { name: '选择剧本' })).toBeTruthy();
  fireEvent(reopened, new Event('cancel', { cancelable: true }));
  expect(reopened.isConnected).toBe(false);
  localStorage.removeItem('ticktale.guest.hideTutorial');
  history.replaceState({}, '', '/');
});

it('白天从菜单打开完整演示，退出后保留原来的对局设置面板', async () => {
  history.replaceState({}, '', '/storyteller/');
  state = { ...state, mode: 'live-storytelling', liveSave: current };
  state.snapshot.game = {
    id: 'guest-day', lifecycle: 'running', busy: false, phase: 'day', dayNumber: 1, dayStage: 'chat',
    players: Array.from({ length: 7 }, (_, i) => ({ seat: i + 1, alive: true })), actions: [], journalHead: 0, journalEpoch: 'game',
    decisions: [], voting: null, nominations: [], pendingExecution: null, executionResolved: false, verdict: null,
  };
  render(<GuestStorytellerPage />);
  await screen.findByRole('button', { name: '更多设置' });
  fireEvent.click(openLiveOptions().getByRole('button', { name: '对局设置' }));
  const requests = reads.length;
  fireEvent.click(openLiveOptions().getByRole('button', { name: '操作演示' }));
  const guide = within(screen.getByRole('dialog', { name: '操作演示' }));
  expect(guide.getByRole('heading', { name: '选择剧本' })).toBeTruthy();
  fireEvent.click(guide.getByRole('button', { name: '下一步' }));
  fireEvent.click(guide.getByRole('button', { name: '跳过演示' }));
  expect(screen.getByRole('button', { name: '关闭对局设置' })).toBeTruthy();
  expect(reads).toHaveLength(requests);
  history.replaceState({}, '', '/');
});

it('游客入口只访问体验接口，不加载账号素材、好友、个人剧本或存档', async () => {
  history.replaceState({}, '', '/storyteller/');
  state = { ...state, mode: 'live-storytelling', liveSave: current };
  const initialRequest = openGuestTable();
  render(<StrictMode><GuestStorytellerPage initialRequest={initialRequest} /></StrictMode>);
  await act(async () => { await vi.dynamicImportSettled(); });
  const heading = await screen.findByRole('heading', { name: '线下说书 · 游客' });
  expect(heading).toBeTruthy();
  fireEvent.click(screen.getByRole('button', { name: '更多设置' }));
  fireEvent.click(screen.getByRole('button', { name: '显示设置' }));
  const display = within(screen.getByRole('dialog', { name: '显示设置' }));
  const switcher = display.getByRole('radiogroup', { name: '界面主题' });
  expect(display.getByRole('radiogroup', { name: '界面语言' })).toBeTruthy();
  const light = within(switcher).getByRole('radio', { name: '浅色' });
  const dark = within(switcher).getByRole('radio', { name: '深色' });
  const system = within(switcher).getByRole('radio', { name: '系统' });
  expect(within(switcher).getByRole('radio', { checked: true })).toBe(system);
  fireEvent.click(dark);
  expect(within(switcher).getByRole('radio', { checked: true })).toBe(dark);
  expect(localStorage.getItem('ticktale.theme')).toBe('dark');
  fireEvent.click(light);
  expect(within(switcher).getByRole('radio', { checked: true })).toBe(light);
  expect(localStorage.getItem('ticktale.theme')).toBe('light');
  fireEvent.click(display.getByRole('button', { name: '关闭弹窗' }));
  localStorage.removeItem('ticktale.theme');
  fireEvent.click(screen.getByRole('button', { name: /自定义剧本/ }));
  expect(screen.getByRole('searchbox', { name: '搜索角色' })).toBeTruthy();
  fireEvent.click(within(screen.getByRole('dialog')).getByRole('button', { name: '关闭弹窗' }));
  fireEvent.click(screen.getByRole('button', { name: '选择剧本' }));
  expect(screen.getByRole('searchbox', { name: '搜索剧本名' })).toBeTruthy();
  expect(screen.queryByText('管理常用')).toBeNull();
  expect(screen.queryByText('切换存档')).toBeNull();
  expect(reads.filter(path => path === '/api/guest-storyteller')).toHaveLength(1);
  expect(reads.every(path => path.startsWith('/api/guest-storyteller'))).toBe(true);
  expect(location.hash).toBe('');
  history.replaceState({}, '', '/');
});

it('游客手动模拟仅使用临时接口，按存档的成员标识保存预设并支持切换玩家', async () => {
  history.replaceState({}, '', '#single-player/manual');
  state = { ...state, liveSave: current };
  state.snapshot.roles = [...state.snapshot.roles, { id: 'soldier', name: '士兵', icon: 'Soldier', team: 'townsfolk', enabled: true }];
  const local = saveLocalScript({ roles: state.snapshot.roles.map(role => role.id), minPlayers: 5, maxPlayers: 7, name: '本机推演' });
  const fetcher = globalThis.fetch;
  vi.stubGlobal('fetch', (path: string, init?: RequestInit) => {
    if (path === '/api/auth/me') return Promise.resolve(Response.json({ error: { code: 'unauthenticated', message: '请登录' } }, { status: 401 }));
    return fetcher(path, init);
  });
  render(<SinglePlayerPage onLeave={() => {}} />);
  await act(async () => { await vi.dynamicImportSettled(); });
  await screen.findByRole('heading', { name: '单人模拟 · 游客' });
  const picker = await screen.findByRole('button', { name: '选择剧本' });
  await waitFor(() => expect(picker.hasAttribute('disabled')).toBe(false));
  fireEvent.click(picker);
  fireEvent.click(await screen.findByRole('button', { name: '选用本机推演' }));
  await waitFor(() => expect(operations).toContainEqual(expect.objectContaining({
    type: 'prepare', expectedVersion: current.version,
    draft: expect.objectContaining({ script: expect.objectContaining({ name: local.name }), seatIds: state.actors.slice(1).map(actor => actor.id) }),
  })));
  fireEvent.click(screen.getByRole('button', { name: /切换到玩家1/ }));
  await waitFor(() => expect(operations).toContainEqual({ type: 'snapshot', actorId: 'p1' }));
  expect(reads).toContain('/api/guest-simulation');
  expect(reads.every(path => path.startsWith('/api/guest-simulation'))).toBe(true);
  removeLocalScript(local.id);
  localStorage.removeItem('ticktale.guest.manual.hasProgress');
});

it('工作台下载期间收到限流时保留错误，手动重试才重新请求游客对局', async () => {
  state = { ...state, mode: 'live-storytelling', liveSave: current };
  const requests = vi.spyOn(globalThis, 'fetch').mockResolvedValueOnce(new Response('{}', { status: 429 }));
  const initialRequest = openGuestTable();
  await initialRequest;
  render(<StrictMode><GuestStorytellerPage initialRequest={initialRequest} /></StrictMode>);
  expect((await screen.findByRole('alert')).textContent).toContain('当前体验人数较多');
  expect(requests).toHaveBeenCalledTimes(1);
  fireEvent.click(screen.getByRole('button', { name: '重新进入' }));
  expect(await screen.findByRole('button', { name: '选择剧本' })).toBeTruthy();
  expect(requests).toHaveBeenCalledTimes(2);
});

it('opens the current live save directly without loading the simulation or switching actors', async () => {
  state = { ...state, mode: 'live-storytelling', liveSave: current };
  const requests = vi.fn(fetch);
  vi.stubGlobal('fetch', requests);
  render(<App />);
  await act(async () => { await vi.dynamicImportSettled(); });
  expect(reads.some(path => path.startsWith('/api/single-player'))).toBe(false);
  fireEvent.click(await screen.findByRole('tab', { name: '线下说书' }));
  fireEvent.click(await screen.findByRole('button', { name: /打开线下说书/ }));
  await screen.findByRole('tab', { name: '对局设置' });
  expect(requests.mock.calls.filter(([path]) => String(path).startsWith('/api/single-player')))
    .toEqual([['/api/single-player', expect.objectContaining({ method: 'POST', body: JSON.stringify({ mode: 'live-storytelling' }) })]]);
  expect(screen.getByRole('button', { name: '周末场 切换存档' }).closest('.room-heading__title')).toBeTruthy();
  expect(screen.queryByRole('group', { name: '操作演示提示' })).toBeNull();
  expect(screen.queryByRole('radiogroup', { name: '界面主题' })).toBeNull();
  expect(screen.queryByRole('button', { name: '继续上局' })).toBeNull();
  expect(location.hash).toBe('#single-player/live-storytelling/simulation-one');
  expect(screen.queryByRole('complementary')).toBeNull();
  expect(screen.queryByRole('tab', { name: '提名投票' })).toBeNull();
  expect(screen.queryByRole('tab', { name: '聊天室' })).toBeNull();
  fireEvent.click(screen.getByRole('tab', { name: '房间管理' }));
  fireEvent.click(screen.getByRole('button', { name: /修改3号玩家昵称/ }));
  fireEvent.change(screen.getByLabelText('3号玩家昵称'), { target: { value: ' 秋山 ' } });
  fireEvent.click(screen.getByRole('button', { name: '保存' }));
  await waitFor(() => expect(operations).toContainEqual({ type: 'rename', memberId: 'p3', name: '秋山', expectedVersion: current.version }));
  expect(operations.some(operation => 'actorId' in operation && operation.actorId !== 'host')).toBe(false);
});

it('requests a live game only once on first entry under StrictMode', async () => {
  state = { ...state, mode: 'live-storytelling', liveSave: current };
  const original = fetch;
  const created: unknown[] = [];
  vi.stubGlobal('fetch', async (input: string, init?: RequestInit) => {
    if (input === '/api/single-player') created.push(JSON.parse(String(init?.body)));
    return original(input, init);
  });
  render(<StrictMode><SinglePlayerPage initialMode="live-storytelling" onLeave={vi.fn()} /></StrictMode>);
  await screen.findByRole('button', { name: '周末场 切换存档' });
  expect(created).toEqual([{ mode: 'live-storytelling' }]);
});

it.each(['open', 'new'] as const)('最近一局发牌记录无法恢复时，保留原档并允许从入口另选对局（%s）', async type => {
  const other = { ...current, id: 'save-b', name: '周三场', version: 9 };
  const next = type === 'open' ? other : { ...current, id: 'save-c', name: '新对局', version: 1 };
  const commands: LiveSaveCommand[] = [];
  const original = fetch;
  const rejected = () => new Response(JSON.stringify({ error: { code: 'invalid-game-setup', message: '角色配置未通过校验，请检查配比与预设' } }), { status: 400 });
  vi.stubGlobal('fetch', async (input: string, init?: RequestInit) => {
    if (input === '/api/single-player') return rejected();
    if (input !== '/api/single-player/saves') return original(input, init);
    if (!init?.body) return json({ items: [current, other] });
    const command = JSON.parse(String(init.body)) as LiveSaveCommand;
    commands.push(command);
    if (command.type === 'open' && command.id === current.id) return rejected();
    state = { ...state, mode: 'live-storytelling', id: 'runtime-next', liveSave: next };
    return json({ state });
  });
  render(<SinglePlayerPage initialMode="live-storytelling" onLeave={vi.fn()} />);
  await act(async () => { await vi.dynamicImportSettled(); });
  expect((await screen.findByRole('alert')).textContent).toMatch(/上次对局.*保留/);
  fireEvent.click(screen.getByRole('button', { name: '切换存档' }));
  const dialog = within(await screen.findByRole('dialog', { name: '对局存档' }));
  const failed = await dialog.findByRole('button', { name: /^周末场/ });
  expect(commands).toEqual([]);
  expect(dialog.queryByRole('button', { name: /删除/ })).toBeNull();
  fireEvent.click(failed);
  expect((await dialog.findByRole('alert')).textContent).toMatch(/存档/);
  fireEvent.click(dialog.getByRole('button', { name: type === 'open' ? /^周三场/ : '新建对局' }));
  await screen.findByRole('button', { name: next.name + ' 切换存档' });
  expect(commands).toEqual([{ type: 'open', id: current.id, version: 3 },
    type === 'open' ? { type, id: other.id, version: 9 } : { type }]);
});

it('lists the current save first, renames in place and switches to the requested version without restarting', async () => {
  state = { ...state, mode: 'live-storytelling', liveSave: current };
  const other = { ...current, id: 'save-b', name: '周三场', version: 9 };
  const commands: LiveSaveCommand[] = [];
  const original = fetch;
  vi.stubGlobal('fetch', async (input: string, init?: RequestInit) => {
    if (input !== '/api/single-player/saves') return original(input, init);
    if (!init?.body) return json({ items: [other, state.liveSave] });
    const command = JSON.parse(String(init.body)) as LiveSaveCommand;
    commands.push(command);
    if (command.type === 'rename') state = { ...state, liveSave: { ...current, version: 4, name: command.name } };
    if (command.type === 'open') state = { ...state, id: 'runtime-b', liveSave: other };
    return json({ state });
  });
  render(<SinglePlayerPage initialMode="live-storytelling" onLeave={vi.fn()} />);
  fireEvent.click(await screen.findByRole('tab', { name: '房间管理' }));
  fireEvent.click(screen.getByRole('button', { name: '周末场 切换存档' }));
  const menu = within(await screen.findByRole('dialog', { name: '对局存档' }));
  const entries = await menu.findAllByRole('button', { name: /暗流涌动 · 7 人 · 准备中/ });
  expect(entries[0]!.textContent).toContain('周末场');
  fireEvent.click(menu.getByRole('button', { name: '删除「周末场」' }));
  expect(screen.getByRole('dialog', { name: '删除存档？' }).textContent).toContain('周末场');
  fireEvent.click(screen.getByRole('button', { name: '取消' }));
  expect(commands).toEqual([]);
  fireEvent.click(menu.getByRole('button', { name: '重命名「周末场」' }));
  fireEvent.change(screen.getByRole('textbox', { name: '存档名称' }), { target: { value: '周日场' } });
  fireEvent.click(screen.getByRole('button', { name: '保存' }));
  const trigger = await screen.findByRole('button', { name: '周日场 切换存档' });
  expect(screen.getByRole('tab', { name: '房间管理' }).getAttribute('aria-selected')).toBe('true');
  fireEvent.click(trigger);
  fireEvent.click(await screen.findByRole('button', { name: /^周三场.*暗流涌动/ }));
  await waitFor(() => expect(location.hash).toBe('#single-player/live-storytelling/runtime-b'));
  expect(commands).toEqual([{ type: 'rename', id: current.id, version: 3, name: '周日场' }, { type: 'open', id: other.id, version: 9 }]);
  expect(operations.some(operation => operation.type === 'restart')).toBe(false);
});

it('uses the active version for copy and opens a blank game after deleting the last save', async () => {
  state = { ...state, mode: 'live-storytelling', liveSave: current };
  const commands: LiveSaveCommand[] = [];
  const original = fetch;
  vi.stubGlobal('fetch', async (input: string, init?: RequestInit) => {
    if (input === '/api/single-player/saves') {
      if (!init?.body) return json({ items: [state.liveSave] });
      const command = JSON.parse(String(init.body)) as LiveSaveCommand;
      commands.push(command);
      if (command.type === 'delete') return json({ state: null });
      return json({ state: { ...state, id: 'runtime-copy', liveSave: { ...current, id: 'save-c', name: '副本' } } });
    }
    if (input === '/api/single-player' && commands.at(-1)?.type === 'delete') state = { ...state, id: 'runtime-new', liveSave: { ...current, id: 'save-b', name: '新局', version: 1 } };
    return original(input, init);
  });
  render(<SinglePlayerPage initialMode="live-storytelling" onLeave={vi.fn()} />);
  fireEvent.click(await screen.findByRole('button', { name: '周末场 切换存档' }));
  fireEvent.click(await screen.findByRole('button', { name: '删除「周末场」' }));
  fireEvent.click(screen.getByRole('button', { name: '确认删除' }));
  fireEvent.click(await screen.findByRole('button', { name: '新局 切换存档' }));
  fireEvent.click(await screen.findByRole('button', { name: '复制「新局」为下一局' }));
  await screen.findByRole('button', { name: '副本 切换存档' });
  expect(commands).toEqual([{ type: 'delete', id: current.id, version: 3 }, { type: 'copy', id: 'save-b', version: 1 }]);
});

it('restores a live game on a narrow screen with access to member names and no actor drawer', async () => {
  history.replaceState({}, '', '#single-player/live-storytelling/simulation-one');
  vi.stubGlobal('matchMedia', () => ({ matches: true, addEventListener() {}, removeEventListener() {} }));
  state = { ...state, mode: 'live-storytelling', liveSave: current };
  const original = fetch;
  vi.stubGlobal('fetch', async (input: string, init?: RequestInit) =>
    input === '/api/single-player/saves' ? json({ items: [current] }) : original(input, init));
  render(<App />);
  await act(async () => { await vi.dynamicImportSettled(); });
  const bar = within(await screen.findByRole('navigation', { name: '房间主导航' }));
  expect(bar.getAllByRole('button').map(node => node.textContent)).toEqual(['圆桌', '设置', '决策', '日志']);
  expect(screen.queryByRole('button', { name: '打开侧边控制栏' })).toBeNull();
  const header = within(screen.getByRole('banner'));
  const trigger = within(header.getByRole('heading')).getByRole('button', { name: '周末场 切换存档' });
  expect(header.queryByRole('button', { name: '暂停并遮屏' })).toBeNull();
  expect(header.queryByRole('button', { name: /个人菜单/ })).toBeNull();
  const menuButton = header.getByRole('button', { name: '菜单' });
  fireEvent.click(menuButton);
  fireEvent.click(header.getByRole('button', { name: '显示设置' }));
  const display = within(screen.getByRole('dialog', { name: '显示设置' }));
  expect(display.getByRole('radiogroup', { name: '界面语言' })).toBeTruthy();
  fireEvent.click(display.getByRole('button', { name: '关闭弹窗' }));
  expect(document.activeElement).toBe(menuButton);
  fireEvent.click(menuButton);
  const options = within(header.getByRole('group', { name: '房间选项' }));
  expect(options.getByRole('button', { name: '暂停并遮屏' })).toBeTruthy();
  const account = options.getByRole('button', { name: /真实账号，个人菜单/ });
  expect(options.getAllByRole('button').at(-1)).toBe(account);
  expect(options.queryByRole('heading', { name: '个人菜单' })).toBeNull();
  fireEvent.click(account);
  expect(options.getByRole('button', { name: '个人主页' })).toBeTruthy();
  expect(options.queryByRole('button', { name: /切换存档/ })).toBeNull();
  fireEvent.click(header.getByRole('button', { name: '菜单' }));
  fireEvent.click(trigger);
  const menu = within(await screen.findByRole('dialog', { name: '对局存档' }));
  await menu.findByRole('button', { name: '新建对局' });
  expect(menu.getByText('已连接')).toBeTruthy();
  fireEvent.click(menu.getByRole('button', { name: '关闭弹窗' }));
  fireEvent.click(bar.getByRole('button', { name: '圆桌' }));
  fireEvent.click(screen.getByRole('tab', { name: '房间管理' }));
  fireEvent.click(screen.getByRole('button', { name: /修改3号玩家昵称/ }));
  fireEvent.click(screen.getByRole('button', { name: '取消' }));
  expect(operations.some(operation => operation.type === 'rename')).toBe(false);
});

it.each([false, true])('线下说书为单座选角后直接回到圆桌，其他空位不变（游客 %s）', async guest => {
  state = { ...state, mode: 'live-storytelling', liveSave: current };
  if (!guest) vi.stubGlobal('matchMedia', () => ({ matches: true, addEventListener() {}, removeEventListener() {} }));
  render(guest ? <GuestStorytellerPage /> : <SinglePlayerPage initialMode="live-storytelling" onLeave={vi.fn()} />);
  await act(async () => { await vi.dynamicImportSettled(); });
  if (!guest) fireEvent.click(within(await screen.findByRole('navigation', { name: '房间主导航' })).getByRole('button', { name: '圆桌' }));
  fireEvent.click(await screen.findByRole('button', { name: /^3号，/ }));
  fireEvent.click(screen.getByRole('button', { name: /^洗衣妇：/ }));
  expect(screen.getByRole('button', { name: /^3号，.*洗衣妇/ })).toBeTruthy();
  await waitFor(() => expect(operations.find(op => op.type === 'prepare')?.draft.rolePresets).toEqual([{ seat: 3, role: 'washerwoman' }]));
  fireEvent.click(screen.getByRole('button', { name: /^3号，/ }));
  fireEvent.click(screen.getByRole('button', { name: /^小恶魔：/ }));
  expect(screen.getByRole('button', { name: /^3号，.*小恶魔/ })).toBeTruthy();
});

it.each([false, true])('手机线下说书满座后可取消选角或只清除当前座位的预设（游客 %s）', async guest => {
  vi.stubGlobal('matchMedia', () => ({ matches: true, addEventListener() {}, removeEventListener() {} }));
  // 七人局需要额外留出三个善良角色供恶魔伪装。
  const snapshot = structuredClone(state.snapshot);
  snapshot.roles.push({ id: 'saint', name: '圣徒', icon: 'Saint', team: 'outsider', enabled: true });
  snapshot.setup.script!.roles.push('saint');
  const draft = createPreparationDraft(snapshot, undefined, true);
  ['washerwoman', 'librarian', 'investigator', 'empath', 'fortuneteller', 'poisoner', 'imp'].forEach((role, i) => draft.preset(i + 1, role));
  expect(draft.inspect().readiness.canStart).toBe(true);
  const liveDraft = draft.read();
  state = { ...state, snapshot, mode: 'live-storytelling', liveSave: current, liveDraft };
  render(guest ? <GuestStorytellerPage /> : <SinglePlayerPage initialMode="live-storytelling" onLeave={vi.fn()} />);
  await act(async () => { await vi.dynamicImportSettled(); });
  fireEvent.click(within(await screen.findByRole('navigation', { name: '房间主导航' })).getByRole('button', { name: '圆桌' }));
  fireEvent.click(screen.getByRole('button', { name: '7号，玩家7，小恶魔' }));
  fireEvent.click(screen.getByRole('button', { name: '取消' }));
  expect(operations.some(op => op.type === 'prepare')).toBe(false);
  fireEvent.click(screen.getByRole('button', { name: '7号，玩家7，小恶魔' }));
  fireEvent.click(screen.getByRole('button', { name: '清除预设' }));
  expect(screen.getByRole('button', { name: '7号，玩家7' })).toBeTruthy();
  await waitFor(() => expect(operations.find(op => op.type === 'prepare')?.draft.rolePresets).toEqual(liveDraft.rolePresets.slice(0, 6)));
  fireEvent.click(screen.getByRole('button', { name: '7号，玩家7' }));
  expect(screen.queryByRole('button', { name: '清除预设' })).toBeNull();
  fireEvent.click(screen.getByRole('button', { name: /^小恶魔：/ }));
  expect(screen.getByRole('button', { name: '7号，玩家7，小恶魔' })).toBeTruthy();
  fireEvent.click(screen.getByRole('button', { name: '7号，玩家7，小恶魔' }));
  fireEvent.click(screen.getByRole('button', { name: /^小恶魔：/, pressed: true }));
  expect(screen.getByRole('button', { name: '7号，玩家7' })).toBeTruthy();
});

it('keeps the physical role with its member when swapping seats in a live setup', () => {
  const current = networkSnapshot();
  const draft = createPreparationDraft(current, undefined, true);
  draft.preset(1, 'washerwoman');
  draft.preset(2, 'imp');
  const swapped = structuredClone(current);
  swapped.room.members[1]!.seat = 2;
  swapped.room.members[2]!.seat = 1;
  draft.sync(swapped);
  expect(draft.read().rolePresets).toEqual(expect.arrayContaining([
    expect.objectContaining({ seat: 2, role: 'washerwoman' }),
    expect.objectContaining({ seat: 1, role: 'imp' }),
  ]));
});

it('keeps a live Savant draft through logs, in-game settings and screen shielding without submitting', async () => {
  state = { ...state, mode: 'live-storytelling', liveSave: current };
  state.snapshot.game = {
    id: 'live-day', lifecycle: 'running', busy: false, phase: 'day', dayNumber: 1, dayStage: 'chat',
    players: Array.from({ length: 7 }, (_, i) => ({ seat: i + 1, alive: true })), actions: [], journalHead: 0, journalEpoch: 'game',
    decisions: [{ id: 'savant-1', actorSeat: 1, roleId: 'savant', kind: 'storyteller', type: 'savantInformation',
      savantInformation: { type: 'savantInformation', truthPolicy: 'oneTrue' }, prompt: '博学者信息', canAnswer: true,
      candidates: [], roles: [], pairs: [], min: 1, max: 1, allowNone: false }],
    voting: null, nominations: [], pendingExecution: null, executionResolved: false, verdict: null,
  };
  history.replaceState({}, '', '#single-player/live-storytelling/simulation-one');
  render(<SinglePlayerPage initialMode="live-storytelling" onLeave={() => {}} />);
  expect((await screen.findByRole('tab', { name: '能力决策' })).getAttribute('aria-selected')).toBe('true');
  expect(screen.queryByRole('button', { name: '前往提名' })).toBeNull();
  expect(screen.queryByRole('tab', { name: '对局设置' })).toBeNull();
  fireEvent.change(await screen.findByRole('textbox', { name: '第二条信息' }), { target: { value: '未写完' } });
  fireEvent.click(screen.getByRole('tab', { name: '全局日志' }));
  fireEvent.click(openLiveOptions().getByRole('button', { name: '对局设置' }));
  fireEvent.click(openLiveOptions().getByRole('button', { name: '暂停并遮屏' }));
  expect(screen.queryByRole('tab', { name: '全局日志' })).toBeNull();
  expect(screen.queryByRole('button', { name: '周末场 切换存档' })).toBeNull();
  fireEvent.click(screen.getByRole('button', { name: '返回说书人' }));
  fireEvent.click(screen.getByRole('button', { name: '关闭对局设置' }));
  expect(screen.getByRole('tab', { name: '全局日志' }).getAttribute('aria-selected')).toBe('true');
  fireEvent.click(screen.getByRole('tab', { name: '能力决策' }));
  expect((screen.getByRole('textbox', { name: '第二条信息' }) as HTMLTextAreaElement).value).toBe('未写完');
  expect(operations.some(operation => operation.type === 'request' && operation.request.type === 'decision.answer')).toBe(false);
});

it('executes a progress task directly while leaving ordinary identity tasks as navigation', async () => {
  state = { ...state, tasks: [{ id: 'manual-next-seat', actorId: 'host', label: '确认 1 号投票并推进', action: 'progress', panel: 'vote' }] };
  render(<SinglePlayerPage onLeave={() => {}} />);
  fireEvent.click(await screen.findByRole('button', { name: '确认 1 号投票并推进' }));
  await waitFor(() => expect(operations).toContainEqual({ type: 'progress', taskId: 'manual-next-seat', actorId: 'host' }));
  expect(operations.some(operation => operation.type === 'advance')).toBe(false);
});

it('creates only a manual game when the storyteller assistant has no saved game', async () => {
  const original = globalThis.fetch;
  const created: unknown[] = [];
  vi.stubGlobal('fetch', async (input: string, init?: RequestInit) => {
    if (input === '/api/single-player') {
      if (init?.method === 'POST') { created.push(JSON.parse(String(init.body))); return json({ state }); }
      return json({ state: null });
    }
    return original(input, init);
  });
  render(<SinglePlayerPage onLeave={() => {}} />);
  await screen.findByRole('button', { name: '切换到说书人' });
  expect(created).toEqual([{ mode: 'manual' }]);
  expect(document.title).toBe('单人模拟 · The TickTale');
  expect(screen.queryByRole('button', { name: '配置 AI 模型' })).toBeNull();
});

it('opens mobile controls and closes them after changing identity while preserving room drafts', async () => {
  vi.stubGlobal('matchMedia', () => ({ matches: true, addEventListener() {}, removeEventListener() {} }));
  render(<SinglePlayerPage onLeave={() => {}} />);
  let toggle = await screen.findByRole('button', { name: '打开侧边控制栏' });
  expect(toggle.closest('.mobile-room-header__identity')).not.toBeNull();
  expect(toggle.closest('.single-player-header')).toBeNull();
  const count = await screen.findByRole('spinbutton', { name: '座位人数' });
  await waitFor(() => expect((count as HTMLInputElement).disabled).toBe(false));
  fireEvent.change(count, { target: { value: '9' } });
  toggle.focus();
  fireEvent.click(toggle);
  const controls = screen.getByRole('dialog', { name: '单人模拟控制' });
  expect(toggle.getAttribute('aria-expanded')).toBe('true');
  fireEvent.keyDown(controls, { key: 'Escape' });
  expect(toggle.getAttribute('aria-expanded')).toBe('false');
  expect(document.activeElement).toBe(toggle);
  fireEvent.click(toggle);
  fireEvent.click(screen.getByRole('button', { name: /切换到玩家1/ }));
  await waitFor(() => expect(operations).toContainEqual({ type: 'snapshot', actorId: 'p1' }));
  toggle = screen.getByRole('button', { name: '打开侧边控制栏' });
  expect(toggle.getAttribute('aria-expanded')).toBe('false');
  fireEvent.click(toggle);
  fireEvent.click(screen.getByRole('button', { name: /切换到说书人/ }));
  expect((screen.getByRole('spinbutton', { name: '座位人数' }) as HTMLInputElement).value).toBe('9');
});

it('puts the real owner account menu in the single compact simulation header', async () => {
  vi.stubGlobal('matchMedia', () => ({ matches: true, addEventListener() {}, removeEventListener() {} }));
  const view = render(<SinglePlayerPage onLeave={() => {}} />);
  const menu = await screen.findByRole('button', { name: /真实账号，个人菜单/ });
  expect(menu.closest('.mobile-room-header')).toBeTruthy();
  expect(view.container.querySelector('.single-player-header')).toBeNull();
  fireEvent.click(menu);
  fireEvent.click(within(view.container.querySelector<HTMLElement>('.account-menu__panel')!).getByRole('button', { name: '设置' }));
  expect(location.hash).toBe('#settings');
});

it('authenticates the real owner and keeps local room drafts across identities', async () => {
  render(<SinglePlayerPage onLeave={() => {}} />);
  await screen.findByRole('button', { name: '真实账号，个人菜单' });
  const count = await screen.findByRole('spinbutton', { name: '座位人数' });
  await waitFor(() => expect((count as HTMLInputElement).disabled).toBe(false));
  fireEvent.change(count, { target: { value: '9' } });
  fireEvent.click(screen.getByRole('button', { name: /切换到玩家1/ }));
  await waitFor(() => expect(operations.some(operation => operation.type === 'snapshot' && operation.actorId === 'p1')).toBe(true));
  fireEvent.click(screen.getByRole('button', { name: /切换到说书人/ }));
  expect((screen.getByRole('spinbutton', { name: '座位人数' }) as HTMLInputElement).value).toBe('9');
  expect(reads[0]).toBe('/api/auth/me');
  expect(reads.filter(path => path === '/api/friends/pending-count')).toHaveLength(1);
  expect(location.hash).toBe('#single-player/simulation-one');
});

it('restores the selected identity and jumps to the task panel', async () => {
  sessionStorage.setItem('ticktale.single-player.actor:real-owner:simulation-one', 'p2');
  render(<SinglePlayerPage onLeave={() => {}} />);
  const selected = await screen.findByRole('button', { name: /切换到玩家2/ });
  expect(selected.getAttribute('aria-pressed')).toBe('true');
  await waitFor(() => expect(operations).toContainEqual({ type: 'snapshot', actorId: 'p2' }));
  fireEvent.click(screen.getByRole('button', { name: '玩家1 待投票' }));
  await waitFor(() => expect(screen.getByRole('tab', { name: '提名投票' }).getAttribute('aria-selected')).toBe('true'));
  expect(sessionStorage.getItem('ticktale.single-player.actor:real-owner:simulation-one')).toBe('p1');
});

it('keeps the simulation player free to open the storyteller task and see the public result', async () => {
  sessionStorage.setItem('ticktale.single-player.actor:real-owner:simulation-one', 'p1');
  const claim = { actor: 1, target: 2, ability: 'slayer' as const, intentId: 'sim-shot' };
  const confirmLabel = '确认射击';
  const decision: DecisionDto = { id: 'shot-question', kind: 'storyteller', type: 'confirmation', canAnswer: true, prompt: '猎手发动了技能，请确认并公布结果：',
    actorSeat: 1, roleId: 'slayer', reference: { ability: 'slayer', actor: 1, target: 2 }, candidates: [], roles: [], min: 1, max: 1, pairs: [], allowNone: false };
  const game: GameDto = { id: 'sim-game', lifecycle: 'running', busy: true, phase: 'day', dayNumber: 1, pendingDeclaration: claim,
    players: Array.from({ length: 7 }, (_, i) => ({ seat: i + 1, alive: true })), actions: [], journalHead: 0, journalEpoch: 'game', decisions: [decision],
    voting: null, nominations: [], pendingExecution: null, executionResolved: false, verdict: null };
  state = { ...state, snapshot: { ...state.snapshot, game }, tasks: [{ id: decision.id, actorId: 'host', panel: 'decisions', label: decision.prompt }] };
  const original = fetch;
  vi.stubGlobal('fetch', async (input: string, init?: RequestInit) => {
    if (input !== '/api/single-player/simulation-one') return original(input, init);
    const operation = JSON.parse(String(init?.body)) as SimulationOperation;
    operations.push(operation);
    if (operation.type === 'request' && operation.request.type === 'decision.answer' && operation.actorId === 'host') {
      state = { ...state, tasks: [], snapshot: { ...state.snapshot, game: { ...game, busy: false, decisions: [], pendingDeclaration: undefined,
        declarationResult: { ...claim, text: '没有发生任何事' } } } };
    }
    const projection = 'actorId' in operation && operation.actorId === 'p1' ? { ...state, snapshot: { ...state.snapshot, game: { ...state.snapshot.game!, decisions: [], self: { seat: 1, role: 'slayer', alignment: 'good' } } } } : state;
    return json({ state: projection, result: { accepted: true } });
  });
  render(<SinglePlayerPage onLeave={() => {}} />);
  await screen.findByRole('tab', { name: '我的角色' });
  expect(screen.queryByRole('dialog')).toBeNull();
  expect(screen.queryByRole('button', { name: confirmLabel })).toBeNull();
  fireEvent.click(screen.getByRole('button', { name: decision.prompt }));
  const hostButton = await screen.findByRole('button', { name: confirmLabel });
  await waitFor(() => expect((hostButton as HTMLButtonElement).disabled).toBe(false));
  expect(screen.getByRole('tab', { name: '能力决策' }).getAttribute('aria-selected')).toBe('true');
  fireEvent.click(hostButton);
  await waitFor(() => expect(operations).toContainEqual(expect.objectContaining({ actorId: 'host', type: 'request',
    request: expect.objectContaining({ type: 'decision.answer', payload: expect.objectContaining({ decisionId: decision.id, answer: { confirmed: true } }) }) })));
  const hostDialog = await screen.findByRole('dialog', { name: '公开声明' });
  expect(await within(hostDialog).findByText('没有发生任何事')).toBeTruthy();
  fireEvent.click(within(hostDialog).getByRole('button', { name: '继续' }));
  expect(screen.queryByRole('dialog', { name: '公开声明' })).toBeNull();
});

it('lets the simulation storyteller review from the task list without jump prompts on tab changes', async () => {
  sessionStorage.setItem('ticktale.single-player.actor:real-owner:simulation-one', 'p1');
  const review = { id: 'sim-review', actor: 1, day: 1, claim: { type: 'statement' as const, text: '等待说书人审核的声明' } };
  const game: GameDto = { id: 'sim-game', lifecycle: 'running', busy: true, phase: 'day', dayNumber: 1, pendingDeclarationReview: review,
    players: Array.from({ length: 7 }, (_, i) => ({ seat: i + 1, alive: true })), actions: [], journalHead: 0, journalEpoch: 'game', decisions: [],
    voting: null, nominations: [], pendingExecution: null, executionResolved: false, verdict: null };
  state = { ...state, snapshot: { ...state.snapshot, game }, tasks: [{ id: 'review-task', actorId: 'host', panel: 'decisions', label: '审核公开声明' }] };
  const original = fetch;
  vi.stubGlobal('fetch', async (input: string, init?: RequestInit) => {
    if (input !== '/api/single-player/simulation-one') return original(input, init);
    const operation = JSON.parse(String(init?.body)) as SimulationOperation;
    operations.push(operation);
    if (operation.type === 'request' && operation.actorId === 'host' && operation.request.type === 'game.command') {
      state = { ...state, tasks: [], snapshot: { ...state.snapshot, game: { ...game, busy: false, pendingDeclarationReview: undefined } } };
    }
    const projection = 'actorId' in operation && operation.actorId === 'p1' ? { ...state, snapshot: { ...state.snapshot, game: { ...state.snapshot.game!, self: { seat: 1, role: 'slayer', alignment: 'good' } } } } : state;
    return json({ state: projection, result: { accepted: true } });
  });
  render(<SinglePlayerPage onLeave={() => {}} />);
  await screen.findByRole('tab', { name: '我的角色' });
  expect(screen.queryByRole('dialog')).toBeNull();
  fireEvent.click(screen.getByRole('button', { name: '审核公开声明' }));
  const decisions = await screen.findByRole('tab', { name: '能力决策' });
  await waitFor(() => expect(decisions.getAttribute('aria-selected')).toBe('true'));
  fireEvent.click(screen.getByRole('tab', { name: '全局日志' }));
  expect(screen.queryByRole('button', { name: '前往决策卡' })).toBeNull();
  fireEvent.click(decisions);
  const allow = await screen.findByRole('button', { name: '确认声明' });
  await waitFor(() => expect((allow as HTMLButtonElement).disabled).toBe(false));
  fireEvent.click(allow);
  await waitFor(() => expect(operations).toContainEqual(expect.objectContaining({ actorId: 'host', type: 'request', request: expect.objectContaining({
    type: 'game.command', payload: expect.objectContaining({ command: { type: 'reviewDeclaration', id: review.id, actor: review.actor, day: review.day, allow: true } }),
  }) })));
  await waitFor(() => expect(screen.queryByRole('button', { name: '审核公开声明' })).toBeNull());
});

it('polls only the current identity after multiple identities have been visited', async () => {
  render(<SinglePlayerPage onLeave={() => {}} />);
  await screen.findByRole('button', { name: /切换到玩家1/ });
  fireEvent.click(screen.getByRole('button', { name: /切换到玩家1/ }));
  await waitFor(() => expect(operations).toContainEqual({ type: 'snapshot', actorId: 'p1' }));
  fireEvent.click(screen.getByRole('button', { name: /切换到玩家2/ }));
  await waitFor(() => expect(operations).toContainEqual({ type: 'snapshot', actorId: 'p2' }));
  vi.useFakeTimers();
  // Reset selection to install the one active poll on the fake clock.
  fireEvent.click(screen.getByRole('button', { name: /切换到说书人/ }));
  await act(async () => { await vi.advanceTimersByTimeAsync(0); });
  const before = operations.length;
  await act(async () => { await vi.advanceTimersByTimeAsync(4_500); });
  expect(operations.slice(before)).toEqual(Array.from({ length: 3 }, () => ({ type: 'snapshot', actorId: 'host' })));
});

it('requires the visible restart confirmation and replaces the simulation route', async () => {
  render(<SinglePlayerPage onLeave={() => {}} />);
  fireEvent.click(await screen.findByRole('button', { name: '重新开始' }));
  expect(operations.some(operation => operation.type === 'restart')).toBe(false);
  fireEvent.click(screen.getByRole('button', { name: '确认重新开始' }));
  await waitFor(() => expect(location.hash).toBe('#single-player/simulation-two'));
  expect(operations.filter(operation => operation.type === 'restart')).toHaveLength(1);
});

it('recovers the new server simulation when the restart response was lost', async () => {
  render(<ToastViewport />);
  const original = fetch;
  vi.stubGlobal('fetch', async (input: string, init?: RequestInit) => {
    const operation = init?.body ? JSON.parse(String(init.body)) as SimulationOperation : undefined;
    if (operation?.type === 'restart') { state = { ...state, id: 'simulation-recovered' }; throw new Error('重新开始的响应丢失'); }
    if (input === '/api/single-player/simulation-one' && state.id !== 'simulation-one') return new Response(JSON.stringify({ error: { code: 'simulation-not-found', message: '旧模拟已失效' } }), { status: 404 });
    return original(input, init);
  });
  render(<SinglePlayerPage onLeave={() => {}} />);
  fireEvent.click(await screen.findByRole('button', { name: '重新开始' }));
  fireEvent.click(screen.getByRole('button', { name: '确认重新开始' }));
  expect((await screen.findByText('重新开始的响应丢失')).closest('.toast')).toBeTruthy();
  expect(screen.getAllByText('重新开始的响应丢失')).toHaveLength(1);
  fireEvent.click(await screen.findByRole('button', { name: '重试连接' }, { timeout: 3000 }));
  await waitFor(() => expect(location.hash).toBe('#single-player/simulation-recovered'));
});

it('returns to the simulation from an account settings tab', async () => {
  history.replaceState({}, '', '#single-player/simulation-one');
  render(<App />);
  fireEvent.click(await screen.findByRole('button', { name: /真实账号，个人菜单/ }));
  fireEvent.click(screen.getByRole('button', { name: '设置' }));
  fireEvent.click(await screen.findByRole('tab', { name: '隐私' }));
  expect(location.hash).toBe('#settings/privacy');
  fireEvent.click(screen.getByRole('button', { name: '返回上一页' }));
  await screen.findByRole('button', { name: '切换到说书人' });
  expect(location.hash).toBe('#single-player/simulation-one');
});
