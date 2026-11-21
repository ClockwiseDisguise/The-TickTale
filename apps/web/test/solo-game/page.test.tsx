// @vitest-environment jsdom
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { act, cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import type { SoloGameOperation, SoloGameState } from '@ticktale/protocol';
import { SoloGamePage } from '../../src/features/solo-game/SoloGamePage';
import { App } from '../../src/app/App';
import { networkSnapshot, profile } from '../fixtures/snapshots';

let state: SoloGameState;
let reads: string[];
let operations: SoloGameOperation[];
let creations: unknown[];
const json = (data: unknown) => new Response(JSON.stringify(data), { headers: { 'content-type': 'application/json' } });
beforeEach(() => {
  sessionStorage.clear(); history.replaceState({}, '', '#solo-game');
  const snapshot = networkSnapshot();
  state = { id: 'solo-one', playerId: profile.id, clockNow: 1000, chatCursor: 0, chatEvents: [], snapshot: { ...snapshot, configuration: undefined,
    room: { ...snapshot.room, title: '单人对局', storyteller: { kind: 'ai' }, members: [{ accountId: profile.id, displayName: profile.displayName, seat: 1, joinedAt: 1 }, ...snapshot.room.members.filter(member => member.accountId !== 'host' && member.seat !== 1).map(member => ({ ...member, ai: true as const }))] } } };
  reads = []; operations = []; creations = [];
  vi.stubGlobal('fetch', async (input: string, init?: RequestInit) => {
    reads.push(input);
    if (input === '/api/auth/me') return json({ ...profile, avatar: null });
    if (input === '/api/friends/pending-count') return json({ requests: 0, invitations: 0 });
    if (input === '/api/solo-games') { if (init?.body) creations.push(JSON.parse(String(init.body))); return json({ state }); }
    if (input.startsWith('/api/solo-games/')) {
      const operation = JSON.parse(String(init!.body)) as SoloGameOperation;
      operations.push(operation);
      if (operation.type === 'restart') state = { ...state, id: 'solo-two' };
      return json({ state, result: { accepted: true } });
    }
    throw new Error(`Unexpected request ${input}`);
  });
  vi.stubGlobal('ResizeObserver', class { observe() {} disconnect() {} });
  vi.spyOn(window, 'scrollTo').mockImplementation(() => {});
  Object.defineProperty(HTMLDialogElement.prototype, 'showModal', { configurable: true, value() { this.open = true; } });
  Object.defineProperty(HTMLDialogElement.prototype, 'close', { configurable: true, value() { this.open = false; } });
});
afterEach(() => { cleanup(); vi.useRealTimers(); vi.restoreAllMocks(); vi.unstubAllGlobals(); vi.unstubAllEnvs(); history.replaceState({}, '', '/'); });

it('restores the independent App route as the real player and starts through the normal game command', async () => {
  history.replaceState({}, '', '#solo-game/old-id');
  render(<App />);
  const start = await screen.findByRole('button', { name: '开始对局' }, { timeout: 5000 });
  expect(location.hash).toBe('#solo-game/solo-one');
  expect(creations).toEqual([]);
  expect(screen.getByRole('button', { name: '钟楼旅人，个人菜单' })).toBeTruthy();
  expect(screen.queryByRole('button', { name: /切换到/ })).toBeNull();
  expect(screen.queryByRole('button', { name: /推进时间/ })).toBeNull();
  fireEvent.click(screen.getByRole('button', { name: '1号，钟楼旅人' }));
  expect(screen.queryByRole('button', { name: '离开座位' })).toBeNull();
  fireEvent.click(screen.getByRole('tab', { name: '房间成员' }));
  expect(screen.queryAllByRole('button', { name: '个人主页' })).toHaveLength(0);
  await waitFor(() => expect((start as HTMLButtonElement).disabled).toBe(false));
  fireEvent.click(start);
  await waitFor(() => expect(operations).toContainEqual(expect.objectContaining({ type: 'request', afterChat: 0,
    request: expect.objectContaining({ type: 'game.start', payload: { roomId: '731204' } }) })));
  expect(operations.every(operation => !('actorId' in operation))).toBe(true);
  fireEvent.click(screen.getByRole('button', { name: 'The TickTale，返回大厅' }));
  expect(location.hash).toBe('#lobby');
});

it('sends a retired solo bookmark with no active game to room entry without creating a game', async () => {
  vi.stubEnv('VITE_SHARED_ROOM_ENTRY', 'true');
  const original = fetch;
  vi.stubGlobal('fetch', async (input: string, init?: RequestInit) => {
    if (input === '/api/solo-games' && init?.method === 'GET') return json({ state: null });
    return original(input, init);
  });
  render(<SoloGamePage onLeave={() => {}} />);
  const entry = await screen.findByRole('link', { name: '创建或加入房间' });
  expect(entry.getAttribute('href')).toBe('#identity');
  expect(creations).toEqual([]);
});

it('creates a prepared game with an empty body and offers model configuration when unavailable', async () => {
  const original = fetch;
  vi.stubGlobal('fetch', async (input: string, init?: RequestInit) => {
    if (input === '/api/solo-games' && init?.method === 'GET') return json({ state: null });
    if (input === '/api/solo-games' && init?.method === 'POST') { creations.push(JSON.parse(String(init.body))); return new Response(JSON.stringify({ error: { code: 'ai-model-unavailable', message: '请先配置 AI 模型' } }), { status: 400 }); }
    return original(input, init);
  });
  render(<SoloGamePage onLeave={() => {}} />);
  expect(await screen.findByRole('alert')).toHaveProperty('textContent', '请先配置 AI 模型');
  expect(creations).toEqual([{}]);
  fireEvent.click(screen.getByRole('button', { name: '配置 AI 模型' }));
  expect(location.hash).toBe('#settings');
});

it('confirms restart and replaces the game route with a new fixed-player room', async () => {
  render(<SoloGamePage onLeave={() => {}} />);
  fireEvent.click(await screen.findByRole('button', { name: '重新开始' }));
  expect(operations.some(operation => operation.type === 'restart')).toBe(false);
  fireEvent.click(screen.getByRole('button', { name: '确认重新开始' }));
  await waitFor(() => expect(location.hash).toBe('#solo-game/solo-two'));
  expect(operations.filter(operation => operation.type === 'restart')).toEqual([{ type: 'restart' }]);
  expect(await screen.findByRole('button', { name: '开始对局' })).toBeTruthy();
});

it('recovers a new game after a lost restart response through the account current-game endpoint', async () => {
  const original = fetch;
  vi.stubGlobal('fetch', async (input: string, init?: RequestInit) => {
    if (init?.body && JSON.parse(String(init.body)).type === 'restart') { state = { ...state, id: 'solo-recovered' }; throw new Error('重新开始的响应丢失'); }
    return original(input, init);
  });
  render(<SoloGamePage onLeave={() => {}} />);
  fireEvent.click(await screen.findByRole('button', { name: '重新开始' }));
  fireEvent.click(screen.getByRole('button', { name: '确认重新开始' }));
  await screen.findByText('重新开始的响应丢失');
  fireEvent.click(screen.getByRole('button', { name: '重试连接' }));
  await waitFor(() => expect(location.hash).toBe('#solo-game/solo-recovered'));
  expect(creations).toEqual([]);
  expect(reads.filter(path => path === '/api/solo-games')).toHaveLength(2);
});

it('polls the current game every second without creating more polling owners', async () => {
  vi.useFakeTimers();
  render(<SoloGamePage onLeave={() => {}} />);
  await act(async () => { await vi.advanceTimersByTimeAsync(0); });
  expect(screen.getByRole('button', { name: '重新开始' })).toBeTruthy();
  fireEvent.click(screen.getByRole('tab', { name: '我的角色' }));
  const before = operations.length;
  await act(async () => { await vi.advanceTimersByTimeAsync(3_000); });
  expect(operations.slice(before).filter(operation => operation.type === 'snapshot')).toEqual(Array.from({ length: 3 }, () => ({ type: 'snapshot', afterChat: 0 })));
});

it('wires public draft activity through the solo page without transmitting its text', async () => {
  state.snapshot.game = { id: 'game-one', lifecycle: 'running', busy: false, phase: 'day', dayNumber: 1,
    players: [{ seat: 1, alive: true }], actions: [], decisions: [], journalHead: 0, journalEpoch: 'game-one',
    voting: null, nominations: [], pendingExecution: null, executionResolved: false, verdict: null,
    self: { seat: 1, role: 'empath', alignment: 'good' } };
  render(<SoloGamePage onLeave={() => {}} />);
  fireEvent.click(await screen.findByRole('tab', { name: '聊天室' }));
  fireEvent.change(await screen.findByRole('textbox'), { target: { value: 'unpublished secret draft' } });
  await waitFor(() => expect(operations).toContainEqual({ type: 'typing', channel: 'public' }));
  expect(JSON.stringify(operations)).not.toContain('unpublished secret draft');
  expect(operations.filter(op => op.type === 'typing')).toHaveLength(1);
});

it('identifies solo opponents as AI for chat avatars independently of their nicknames', async () => {
  const opponent = state.snapshot.room.members.find(member => member.accountId === 'p2')!;
  opponent.displayName = '钟楼信使';
  opponent.avatar = '/api/avatars/p2/0123456789abcdef.png';
  state.snapshot.game = { id: 'game-one', lifecycle: 'running', busy: false, phase: 'day', dayStage: 'chat', dayNumber: 1,
    players: state.snapshot.room.members.map(member => ({ seat: member.seat!, alive: true })), actions: [], decisions: [], journalHead: 0,
    journalEpoch: 'game-one', voting: null, nominations: [], pendingExecution: null, executionResolved: false, verdict: null,
    self: { seat: 1, role: 'empath', alignment: 'good' } };
  const original = fetch;
  vi.stubGlobal('fetch', async (input: string, init?: RequestInit) => {
    if (input.startsWith('/api/solo-games/') && init?.body) {
      const operation = JSON.parse(String(init.body)) as SoloGameOperation;
      if (operation.type === 'request' && operation.request.type === 'chat.history') return json({ state, result: { gameId: 'game-one', channel: 'public', entries: [], head: 0, hasMore: false } });
      if (operation.type === 'request' && operation.request.type === 'session.journal') return json({ state, result: { entries: [], nextOffset: 0, hasMore: false, epoch: 'game-one' } });
    }
    return original(input, init);
  });
  render(<SoloGamePage onLeave={() => {}} />);
  fireEvent.click(await screen.findByRole('tab', { name: '聊天室' }));
  const contact = within(await screen.findByRole('navigation', { name: '聊天频道' })).getByRole('button', { name: /钟楼信使/ });
  expect(contact.querySelector('.avatar')?.textContent).toBe('2');
  expect(contact.querySelector('img')).toBeNull();
});
