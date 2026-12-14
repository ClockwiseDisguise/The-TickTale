// @vitest-environment jsdom
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { act, cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { networkSnapshot, profile } from '../fixtures/snapshots';
import type { DecisionDto, GameDto, SimulationOperation, SimulationState } from '@ticktale/protocol';
import { SinglePlayerPage } from '../../src/features/single-player/SinglePlayerPage';
import { App } from '../../src/app/App';
import { ToastViewport } from '../../src/shared/ui/ToastViewport';
import { clearToasts } from '../../src/shared/ui/useToast';

let state: SimulationState;
let operations: SimulationOperation[];
let reads: string[];
const json = (data: unknown) => new Response(JSON.stringify(data), { status: 200, headers: { 'content-type': 'application/json' } });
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
  vi.stubGlobal('ResizeObserver', class { observe() {} disconnect() {} });
  vi.spyOn(window, 'scrollTo').mockImplementation(() => {});
  Object.defineProperty(HTMLDialogElement.prototype, 'showModal', { configurable: true, value() { this.open = true; } });
  Object.defineProperty(HTMLDialogElement.prototype, 'close', { configurable: true, value() { this.open = false; } });
});
afterEach(() => { cleanup(); clearToasts(); vi.useRealTimers(); vi.restoreAllMocks(); vi.unstubAllGlobals(); });

it('opens the manual simulator from the lobby, restores its route on refresh and returns to the lobby', async () => {
  history.replaceState({}, '', '#lobby');
  const first = render(<App />);
  await act(async () => { await vi.dynamicImportSettled(); });
  fireEvent.click(await screen.findByRole('tab', { name: '说书助手' }));
  fireEvent.click(await screen.findByRole('button', { name: /打开说书助手/ }));
  await screen.findByRole('button', { name: '切换到说书人' });
  await waitFor(() => expect(location.hash).toBe('#single-player/simulation-one'));
  first.unmount();
  render(<App />);
  await screen.findByRole('button', { name: '切换到说书人' });
  expect(location.hash).toBe('#single-player/simulation-one');
  const controls = screen.getByRole('complementary', { name: '说书助手控制' });
  fireEvent.click(within(controls).getByRole('button', { name: '返回大厅' }));
  expect(await screen.findByRole('button', { name: /开始游戏/ })).toBeTruthy();
  expect(location.hash).toBe('#lobby');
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
  expect(document.title).toBe('说书助手 · The TickTale');
  expect(screen.queryByRole('button', { name: '配置 AI 模型' })).toBeNull();
});

it.each(['#simulation-modes', '#single-player/ai-storyteller'])('opens the manual assistant from former bookmark %s', async hash => {
  history.replaceState({}, '', hash);
  render(<App />);
  await act(async () => { await vi.dynamicImportSettled(); });
  await screen.findByRole('button', { name: '切换到说书人' });
  await waitFor(() => expect(location.hash).toBe('#single-player/simulation-one'));
  expect(document.title).toBe('说书助手 · The TickTale');
  expect(reads).not.toContain('/api/single-player?mode=ai-storyteller');
});

it('returns a removed nested AI bookmark to the lobby without opening an AI game', async () => {
  history.replaceState({}, '', '#single-player/ai-storyteller/old-game');
  render(<App />);
  await act(async () => { await vi.dynamicImportSettled(); });
  await screen.findByRole('tab', { name: '说书助手' });
  expect(reads.some(read => read.includes('/single-player'))).toBe(false);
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
  const controls = screen.getByRole('dialog', { name: '说书助手控制' });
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
  const confirmLabel = '确认公布结果';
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
  const allow = await screen.findByRole('button', { name: '公开并公布结果' });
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
