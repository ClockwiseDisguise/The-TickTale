// @vitest-environment jsdom
import { afterEach, expect, it, vi } from 'vitest';
import { act, cleanup, fireEvent, render, screen } from '@testing-library/react';
import { PROTOCOL_VERSION } from '@ticktale/protocol';
import type { LiveDecisionDto, LiveSnapshotDto } from '@ticktale/protocol';
import type { Selection } from '../src/features/game/StaticPanels';
import { LiveDecisionCard } from '../src/features/live/LiveDecisionCard';
import { LiveConnection, setUnauthorizedHandler } from '../src/features/live/client';
import { logText, memberRoleLabels, ringSnapshot } from '../src/features/live/liveView';
import { LiveRoom } from '../src/features/live/LiveRoom';

afterEach(() => { setUnauthorizedHandler(null); cleanup(); vi.useRealTimers(); vi.unstubAllGlobals(); });
const profile = { id: 'host', username: 'host', email: 'host@demo.invalid', displayName: '说书人', avatar: null, createdAt: 1 };
const snapshot: LiveSnapshotDto = {
  room: { id: 'live-room', title: '五人测试', status: 'in-game', hostId: 'host', storytellerId: 'host', seatCount: 5, memberLimit: 6, spectatorVisibility: 'public', version: 1, createdAt: 1, updatedAt: 1,
    members: [profile, { ...profile, id: 'p1', displayName: '一号' }, { ...profile, id: 'p2', displayName: '二号' }].map((profile, index) => ({ accountId: profile.id, displayName: profile.displayName, seat: index || null, joinedAt: 1 })) },
  roles: [
    { id: 'washerwoman', name: '洗衣妇', icon: 'Washerwoman', team: 'townsfolk', enabled: true },
    { id: 'librarian', name: '图书管理员', icon: 'Librarian', team: 'townsfolk', enabled: true },
    { id: 'investigator', name: '调查员', icon: 'Investigator', team: 'townsfolk', enabled: true },
  ],
  game: { id: 'game', lifecycle: 'running', busy: false, phase: 'night', dayNumber: 1, players: [{ seat: 1, alive: true }, { seat: 2, alive: true }, { seat: 3, alive: true }], log: [], decisions: [], voting: null, nominations: [], pendingExecution: null, executionResolved: false, verdict: null }, serverTime: 1,
};
const lobbySnapshot: LiveSnapshotDto = {
  room: { id: 'live-room', title: '五人测试', status: 'lobby', hostId: 'host', storytellerId: 'host', seatCount: 5, memberLimit: 6, spectatorVisibility: 'public', version: 1, createdAt: 1, updatedAt: 1,
    members: [
      { accountId: 'host', displayName: '房主本人', seat: null, joinedAt: 1 },
      { accountId: 'p1', displayName: '一号', seat: 1, joinedAt: 1 },
      { accountId: 'p2', displayName: '二号', seat: null, joinedAt: 1 },
    ] },
  roles: snapshot.roles, game: null, serverTime: 1,
};
const pair: LiveDecisionDto = { id: 'decision', kind: 'storyteller', type: 'pairInformation', prompt: '组合信息', canAnswer: true, candidates: [1, 2, 3], min: 2, max: 2, roles: ['washerwoman', 'librarian'], pairs: [{ first: 1, second: 2, roles: ['washerwoman'] }, { first: 1, second: 3, roles: ['librarian'] }], allowNone: false };

it('uses only supplied pair combinations, keeps all three token slots on one card, and sends lowercase role ids', async () => {
  let selection: Selection | undefined;
  const answer = vi.fn(async () => {});
  render(<LiveDecisionCard decision={pair} snapshot={snapshot} disabled={false} begin={request => { selection = request; }} answer={answer} />);
  fireEvent.click(screen.getByRole('button', { name: '选择第1名玩家' }));
  expect(selection?.eligible).toEqual(['1', '2', '3']);
  act(() => selection!.complete(['1']));
  fireEvent.click(screen.getByRole('button', { name: '选择第2名玩家' }));
  expect(selection?.eligible).toEqual(['2', '3']);
  act(() => selection!.complete(['2']));
  fireEvent.click(screen.getByRole('button', { name: '选择角色' }));
  expect(selection?.eligible).toEqual(['Washerwoman']);
  act(() => selection!.complete(['Washerwoman']));
  await act(async () => fireEvent.click(screen.getByRole('button', { name: '发送信息' })));
  expect(answer).toHaveBeenCalledWith({ type: 'twoPlayersOneRole', players: [{ seat: 1, alive: true }, { seat: 2, alive: true }], role: 'washerwoman' });
});

it('submits three explicitly supplied bluff roles and renders private evil recognition with role names', async () => {
  const answer = vi.fn(async () => {});
  render(<LiveDecisionCard decision={{ ...pair, type: 'bluffs', min: 3, max: 3, roles: ['washerwoman', 'librarian', 'investigator'], pairs: [] }} snapshot={snapshot} disabled={false} begin={() => {}} answer={answer} />);
  for (const name of ['洗衣妇', '图书管理员', '调查员']) fireEvent.click(screen.getByRole('button', { name }));
  await act(async () => fireEvent.click(screen.getByRole('button', { name: '发送三个伪装角色' })));
  expect(answer).toHaveBeenCalledWith(['washerwoman', 'librarian', 'investigator']);
  expect(logText({ seq: 1, day: 1, phase: 'night', type: 'learn', data: { type: 'evilRecognition', demon: { seat: 5, alive: true }, minions: [{ seat: 4, alive: true }], bluffs: ['washerwoman', 'librarian', 'investigator'] } }, snapshot.roles)).toContain('恶魔为5号；爪牙为4号；你的三个伪装角色：洗衣妇、图书管理员、调查员');
});

it('does not infer hidden roles when mapping a player projection to the existing seat ring', () => {
  const ring = ringSnapshot(snapshot, { ...profile, id: 'p1' });
  expect(ring.viewer).toBe('player');
  expect('secretSeats' in ring).toBe(false);
  expect(ring.seats.every(seat => seat.revealedRole === undefined)).toBe(true);
});

class FakeSocket {
  static OPEN = 1;
  static instances: FakeSocket[] = [];
  readyState = 0;
  sent: string[] = [];
  onopen?: () => void;
  onclose?: (event: { code: number }) => void;
  onerror?: () => void;
  onmessage?: (event: { data: string }) => void;
  constructor(_url: string) { FakeSocket.instances.push(this); }
  send(value: string) { this.sent.push(value); }
  close(code = 1006) { this.readyState = 3; this.onclose?.({ code }); }
  open() { this.readyState = 1; this.onopen?.(); }
  message(value: unknown) { this.onmessage?.({ data: JSON.stringify(value) }); }
}
it('confirms an authentication close with one request instead of reconnecting', async () => {
  vi.useFakeTimers(); FakeSocket.instances = []; vi.stubGlobal('WebSocket', FakeSocket);
  const handler = vi.fn(); setUnauthorizedHandler(handler);
  const fetcher = vi.fn(async (_path: string) => new Response(JSON.stringify({ error: { code: 'session-replaced', message: '账号已在其他地方登录，请重新登录' } }), { status: 401 }));
  vi.stubGlobal('fetch', fetcher);
  const connection = new LiveConnection('live-room', vi.fn(), vi.fn(), vi.fn());
  const socket = FakeSocket.instances[0]!; socket.open();
  socket.close(1008);
  await vi.waitFor(() => expect(handler).toHaveBeenCalledTimes(1));
  expect(fetcher.mock.calls.map(call => call[0])).toEqual(['/api/auth/me']);
  vi.advanceTimersByTime(20_000);
  expect(FakeSocket.instances).toHaveLength(1);
  connection.dispose();
});

it('rejects pending requests on disconnect, re-subscribes with a full snapshot, ignores stale sockets, and ACKs sequence', async () => {
  vi.useFakeTimers(); FakeSocket.instances = []; vi.stubGlobal('WebSocket', FakeSocket);
  const received = vi.fn(); const status = vi.fn(); const errors = vi.fn();
  const connection = new LiveConnection('live-room', received, status, errors);
  const first = FakeSocket.instances[0]!; first.open();
  const subscribe = JSON.parse(first.sent[0]!);
  first.message({ version: PROTOCOL_VERSION, kind: 'response', requestId: subscribe.requestId, ok: true, result: snapshot });
  await Promise.resolve();
  const pending = connection.request({ type: 'room.stand', payload: { roomId: 'live-room' } }).catch(error => error as Error);
  first.close(); expect((await pending as Error).message).toContain('连接已断开');
  vi.advanceTimersByTime(1000);
  const second = FakeSocket.instances[1]!; second.open();
  expect(JSON.parse(second.sent[0]!).type).toBe('session.get');
  first.message({ version: PROTOCOL_VERSION, kind: 'event', type: 'session.updated', roomId: 'live-room', sequence: 20, payload: snapshot });
  expect(received).toHaveBeenCalledTimes(1);
  second.message({ version: PROTOCOL_VERSION, kind: 'event', type: 'session.updated', roomId: 'live-room', sequence: 2, payload: snapshot });
  expect(received).toHaveBeenCalledTimes(2);
  expect(JSON.parse(second.sent.at(-1)!)).toMatchObject({ kind: 'ack', roomId: 'live-room', sequence: 2 });
  connection.dispose();
});

it('labels host, storyteller, seated players and spectators independently', () => {
  const room = lobbySnapshot.room;
  expect(memberRoleLabels(room, 'host')).toEqual(['房主', '说书人']);
  expect(memberRoleLabels(room, 'p1')).toEqual(['1号玩家']);
  expect(memberRoleLabels(room, 'p2')).toEqual(['旁观者']);
  const transferred = { ...room, storytellerId: 'p2', members: room.members.map(member => member.accountId === 'host' ? { ...member, seat: 4 } : member) };
  expect(memberRoleLabels(transferred, 'host')).toEqual(['房主', '4号玩家']);
  expect(memberRoleLabels(transferred, 'p2')).toEqual(['说书人']);
});

it('shows every member in the lobby and exposes host / storyteller controls', async () => {
  FakeSocket.instances = []; vi.stubGlobal('WebSocket', FakeSocket);
  vi.stubGlobal('ResizeObserver', class { observe() {} unobserve() {} disconnect() {} });
  render(<LiveRoom roomId="live-room" profile={profile} onLobby={vi.fn()} />);
  const socket = FakeSocket.instances[0]!;
  await act(async () => {
    socket.open();
    const subscribe = JSON.parse(socket.sent[0]!);
    socket.message({ version: PROTOCOL_VERSION, kind: 'response', requestId: subscribe.requestId, ok: true, result: lobbySnapshot });
  });
  expect(await screen.findByText('五人测试')).toBeTruthy();
  expect(screen.getAllByText('一号').length).toBeGreaterThan(0);
  expect(screen.getByText('二号')).toBeTruthy();
  expect(screen.getAllByText('房主').length).toBeGreaterThan(0);
  expect(screen.getAllByText('说书人').length).toBeGreaterThan(0);
  expect(screen.getByText('1号玩家')).toBeTruthy();
  expect(screen.getByText('旁观者')).toBeTruthy();
  expect(screen.getByText('须先离座')).toBeTruthy();
  expect(screen.getByRole('button', { name: '将二号设为说书人' })).toBeTruthy();
  expect(screen.getByRole('button', { name: '将一号移出房间' })).toBeTruthy();
  expect(screen.getByRole('button', { name: '解散房间' })).toBeTruthy();
});

it('reports membership removal instead of leaving the kicked client on a stale room', async () => {
  FakeSocket.instances = []; vi.stubGlobal('WebSocket', FakeSocket);
  const removed = vi.fn();
  const connection = new LiveConnection('live-room', vi.fn(), vi.fn(), vi.fn(), removed);
  const socket = FakeSocket.instances[0]!; socket.open();
  socket.message({ version: PROTOCOL_VERSION, kind: 'event', type: 'room.removed', roomId: 'live-room', sequence: 9 });
  expect(removed).toHaveBeenCalledTimes(1);
  connection.dispose();
});

it('treats a not-member session restore as membership removal', async () => {
  FakeSocket.instances = []; vi.stubGlobal('WebSocket', FakeSocket);
  const removed = vi.fn(); const errors = vi.fn();
  const connection = new LiveConnection('live-room', vi.fn(), vi.fn(), errors, removed);
  const socket = FakeSocket.instances[0]!; socket.open();
  const subscribe = JSON.parse(socket.sent[0]!);
  socket.message({ version: PROTOCOL_VERSION, kind: 'response', requestId: subscribe.requestId, ok: false, error: { code: 'not-member', message: '请先加入房间' } });
  await vi.waitFor(() => expect(removed).toHaveBeenCalledTimes(1));
  expect(errors).not.toHaveBeenCalled();
  connection.dispose();
});
