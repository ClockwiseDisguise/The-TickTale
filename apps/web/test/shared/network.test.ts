import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { PROTOCOL_VERSION } from '@ticktale/protocol';
import { Connection, setUnauthorizedHandler } from '../../src/shared/network';
import { VoiceSignal } from '../../src/features/game/voice/signal';
import { networkSnapshot } from '../fixtures/snapshots';
const snapshot = networkSnapshot();
beforeEach(() => { vi.stubGlobal('location', new URL('http://localhost:3000')); });
afterEach(() => { vi.useRealTimers(); vi.unstubAllGlobals(); setUnauthorizedHandler(null); });
class FakeSocket {
  static OPEN = 1;
  static instances: FakeSocket[] = [];
  readyState = 0;
  sent: string[] = [];
  onopen?: () => void;
  onclose?: (event: { code: number }) => void;
  onerror?: () => void;
  onmessage?: (event: { data: string }) => void;
  constructor(readonly url: string, readonly protocols?: string[]) { FakeSocket.instances.push(this); }
  send(value: string) { this.sent.push(value); }
  close(code = 1006) { this.readyState = 3; this.onclose?.({ code }); }
  open() { this.readyState = 1; this.onopen?.(); }
  message(value: unknown) { this.onmessage?.({ data: JSON.stringify(value) }); }
}

const ticket = 'x'.repeat(43);
function setupHandshake() {
  vi.useFakeTimers();
  FakeSocket.instances = [];
  vi.stubGlobal('WebSocket', FakeSocket);
  vi.stubGlobal('window', globalThis);
  vi.stubGlobal('location', new URL('https://example.org'));
  const fetcher = vi.fn((_path: string, _init: RequestInit) => Promise.resolve(Response.json({ ticket })));
  vi.stubGlobal('fetch', fetcher);
  return fetcher;
}

it('recovers a rejected game handshake with a fresh HTTP ticket and restores the room', async () => {
  const fetcher = setupHandshake();
  const status = vi.fn();
  const connection = new Connection('731204', vi.fn(), status, vi.fn());
  const first = FakeSocket.instances[0]!;
  expect(first.protocols).toBeUndefined();
  expect(fetcher).not.toHaveBeenCalled();
  first.close();
  await vi.advanceTimersByTimeAsync(250);
  expect(fetcher).toHaveBeenCalledWith('/api/auth/socket-ticket', expect.objectContaining({
    method: 'POST', credentials: 'include', body: JSON.stringify({ channel: 'game' }),
  }));
  const second = FakeSocket.instances[1]!;
  expect(second.url).toBe('wss://example.org/ws');
  expect(second.protocols).toEqual(['ticktale.v1', 'ticket.' + ticket]);
  second.open();
  const request = JSON.parse(second.sent[0]!);
  expect(request).toMatchObject({ type: 'session.get', payload: { roomId: '731204' } });
  second.message({ version: PROTOCOL_VERSION, kind: 'response', requestId: request.requestId, ok: true, result: snapshot });
  await Promise.resolve();
  expect(status).toHaveBeenLastCalledWith('connected');
  connection.dispose();
});

it('stops retrying when HTTP also confirms the game session expired', async () => {
  const fetcher = setupHandshake();
  const handler = vi.fn();
  setUnauthorizedHandler(handler);
  fetcher.mockResolvedValue(Response.json({ error: { code: 'unauthenticated' } }, { status: 401 }));
  const connection = new Connection('731204', vi.fn(), vi.fn(), vi.fn());
  FakeSocket.instances[0]!.close();
  await vi.advanceTimersByTimeAsync(20_000);
  expect(handler).toHaveBeenCalledOnce();
  expect(FakeSocket.instances).toHaveLength(1);
  connection.dispose();
});

it('ignores a late ticket rejection after leaving the game', async () => {
  const fetcher = setupHandshake();
  const handler = vi.fn();
  setUnauthorizedHandler(handler);
  let resolve!: (response: Response) => void;
  fetcher.mockImplementationOnce(() => new Promise(done => { resolve = done; }));
  const connection = new Connection('731204', vi.fn(), vi.fn(), vi.fn());
  FakeSocket.instances[0]!.close();
  await vi.advanceTimersByTimeAsync(250);
  expect(fetcher).toHaveBeenCalledOnce();
  connection.dispose();
  expect(fetcher.mock.calls[0]![1].signal?.aborted).toBe(true);
  resolve(Response.json({ error: { code: 'unauthenticated' } }, { status: 401 }));
  await vi.advanceTimersByTimeAsync(20_000);
  expect(handler).not.toHaveBeenCalled();
  expect(FakeSocket.instances).toHaveLength(1);
});

it('backs off again after the ticket request times out', async () => {
  const fetcher = setupHandshake();
  fetcher.mockImplementationOnce((_, { signal }) => new Promise((_, reject) => {
    signal!.addEventListener('abort', () => reject(signal!.reason));
  }));
  const connection = new Connection('731204', vi.fn(), vi.fn(), vi.fn());
  FakeSocket.instances[0]!.close();
  await vi.advanceTimersByTimeAsync(5500);
  expect(fetcher.mock.calls[0]![1].signal?.aborted).toBe(true);
  expect(FakeSocket.instances).toHaveLength(1);
  await vi.advanceTimersByTimeAsync(1000);
  expect(FakeSocket.instances).toHaveLength(2);
  connection.dispose();
});

it.each(['watch', 'join'] as const)('delivers voice %s exactly once after a rejected handshake', async action => {
  const fetcher = setupHandshake();
  const lost = vi.fn();
  const signal = new VoiceSignal(vi.fn(), lost);
  const pending = signal.request({ action, roomId: '731204' });
  const first = FakeSocket.instances[0]!;
  first.close();
  await vi.advanceTimersByTimeAsync(250);
  expect(fetcher).toHaveBeenCalledWith('/api/auth/socket-ticket', expect.objectContaining({
    method: 'POST', credentials: 'include', body: JSON.stringify({ channel: 'voice' }),
  }));
  const second = FakeSocket.instances[1]!;
  expect(second.url).toBe('wss://example.org/ws/voice');
  expect(second.protocols).toEqual(['ticktale.v1', 'ticket.' + ticket]);
  second.open();
  expect(first.sent).toEqual([]);
  expect(second.sent.map(value => JSON.parse(value))).toEqual([{ id: 1, action, roomId: '731204' }]);
  second.message({ type: 'result', id: 1, data: { ok: true } });
  await expect(pending).resolves.toEqual({ ok: true });
  expect(lost).not.toHaveBeenCalled();
  second.close();
  await vi.advanceTimersByTimeAsync(250);
  expect(lost).toHaveBeenCalledOnce();
  expect(FakeSocket.instances).toHaveLength(2);
  signal.close();
});

it('does not reopen a voice connection after leaving during ticket recovery', async () => {
  const fetcher = setupHandshake();
  let resolve!: (response: Response) => void;
  fetcher.mockImplementationOnce(() => new Promise(done => { resolve = done; }));
  const lost = vi.fn();
  const signal = new VoiceSignal(vi.fn(), lost);
  const pending = signal.request({ action: 'watch', roomId: '731204' });
  FakeSocket.instances[0]!.close();
  await vi.advanceTimersByTimeAsync(250);
  signal.close();
  await expect(pending).rejects.toThrow('语音已关闭');
  resolve(Response.json({ ticket }));
  await vi.advanceTimersByTimeAsync(10_000);
  expect(lost).not.toHaveBeenCalled();
  expect(FakeSocket.instances).toHaveLength(1);
});

it('recovers a brief disconnect promptly but backs off repeated failed restores', async () => {
  vi.useFakeTimers(); FakeSocket.instances = []; vi.stubGlobal('WebSocket', FakeSocket);
  const connection = new Connection('731204', vi.fn(), vi.fn(), vi.fn());
  const first = FakeSocket.instances[0]!; first.open();
  const read = JSON.parse(first.sent[0]!);
  first.message({ version: PROTOCOL_VERSION, kind: 'response', requestId: read.requestId, ok: true, result: snapshot });
  await Promise.resolve(); first.close();
  await vi.advanceTimersByTimeAsync(250);
  expect(FakeSocket.instances).toHaveLength(2);
  const second = FakeSocket.instances[1]!; second.open(); second.close();
  await vi.advanceTimersByTimeAsync(250);
  expect(FakeSocket.instances).toHaveLength(2);
  await vi.advanceTimersByTimeAsync(750);
  expect(FakeSocket.instances).toHaveLength(3);
  connection.dispose();
});
it('retries a transient restore failure instead of staying connected without room state', async () => {
  vi.useFakeTimers(); FakeSocket.instances = []; vi.stubGlobal('WebSocket', FakeSocket);
  const errors = vi.fn();
  const connection = new Connection('731204', vi.fn(), vi.fn(), errors);
  const socket = FakeSocket.instances[0]!; socket.open();
  const read = JSON.parse(socket.sent[0]!);
  socket.message({ version: PROTOCOL_VERSION, kind: 'response', requestId: read.requestId, ok: false, error: { code: 'internal-error', message: '服务暂不可用' } });
  await vi.advanceTimersByTimeAsync(250);
  expect(errors).toHaveBeenCalledWith('服务暂不可用');
  expect(FakeSocket.instances).toHaveLength(2);
  connection.dispose();
});
it('confirms an authentication close with one request instead of reconnecting', async () => {
  vi.useFakeTimers(); FakeSocket.instances = []; vi.stubGlobal('WebSocket', FakeSocket);
  const handler = vi.fn(); setUnauthorizedHandler(handler);
  const fetcher = vi.fn(async (_path: string) => new Response(JSON.stringify({ error: { code: 'session-replaced', message: '账号已在其他地方登录，请重新登录' } }), { status: 401 }));
  vi.stubGlobal('fetch', fetcher);
  const connection = new Connection('731204', vi.fn(), vi.fn(), vi.fn());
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
  const connection = new Connection('731204', received, status, errors);
  const first = FakeSocket.instances[0]!; first.open();
  const subscribe = JSON.parse(first.sent[0]!);
  first.message({ version: PROTOCOL_VERSION, kind: 'response', requestId: subscribe.requestId, ok: true, result: snapshot });
  await Promise.resolve();
  const pending = connection.request({ type: 'room.stand', payload: { roomId: '731204' } }).catch(error => error as Error);
  first.close(); expect((await pending as Error).message).toContain('连接已断开');
  vi.advanceTimersByTime(1000);
  const second = FakeSocket.instances[1]!; second.open();
  expect(JSON.parse(second.sent[0]!).type).toBe('session.get');
  first.message({ version: PROTOCOL_VERSION, kind: 'event', type: 'session.updated', roomId: '731204', sequence: 20, payload: snapshot });
  expect(received).toHaveBeenCalledTimes(1);
  second.message({ version: PROTOCOL_VERSION, kind: 'event', type: 'session.updated', roomId: '731204', sequence: 2, payload: snapshot });
  expect(received).toHaveBeenCalledTimes(2);
  expect(JSON.parse(second.sent.at(-1)!)).toMatchObject({ kind: 'ack', roomId: '731204', sequence: 2 });
  connection.dispose();
});

it('acknowledges chat events without advancing the snapshot sequence', () => {
  FakeSocket.instances = []; vi.stubGlobal('WebSocket', FakeSocket);
  const onChat = vi.fn(), onSnapshot = vi.fn();
  const connection = new Connection('731204', onSnapshot, vi.fn(), vi.fn(), undefined, onChat);
  const socket = FakeSocket.instances[0]!;
  const payload = { channel: 'public', entry: { seq: 1, at: 1000, sender: { accountId: 'p1', displayName: '玩家' }, body: '大家好' } };
  socket.message({ version: PROTOCOL_VERSION, kind: 'event', type: 'chat.message', roomId: '731204', sequence: 5, payload });
  expect(onChat).toHaveBeenCalledWith(payload);
  expect(socket.sent.map(value => JSON.parse(value))).toContainEqual({ version: PROTOCOL_VERSION, kind: 'ack', roomId: '731204', sequence: 5 });
  socket.message({ version: PROTOCOL_VERSION, kind: 'event', type: 'session.updated', roomId: '731204', sequence: 4, payload: snapshot });
  expect(onSnapshot).toHaveBeenCalledWith(snapshot);
  connection.dispose();
});

it('ignores chat events addressed to another room', () => {
  FakeSocket.instances = []; vi.stubGlobal('WebSocket', FakeSocket);
  const onChat = vi.fn();
  const connection = new Connection('731204', vi.fn(), vi.fn(), vi.fn(), undefined, onChat);
  const socket = FakeSocket.instances[0]!;
  const payload = { channel: 'public', entry: { seq: 1, at: 1000, sender: { accountId: 'p1', displayName: '玩家' }, body: '大家好' } };
  socket.message({ version: PROTOCOL_VERSION, kind: 'event', type: 'chat.message', roomId: '999999', sequence: 5, payload });
  expect(onChat).not.toHaveBeenCalled();
  expect(socket.sent.map(value => JSON.parse(value)).filter(value => value.kind === 'ack')).toEqual([]);
  connection.dispose();
});

it.each(['kicked', 'closed'] as const)('reports room removal as %s', async reason => {
  FakeSocket.instances = []; vi.stubGlobal('WebSocket', FakeSocket);
  const removed = vi.fn();
  const connection = new Connection('731204', vi.fn(), vi.fn(), vi.fn(), removed);
  const socket = FakeSocket.instances[0]!; socket.open();
  socket.message({ version: PROTOCOL_VERSION, kind: 'event', type: 'room.removed', roomId: '731204', sequence: 9, reason });
  expect(removed).toHaveBeenCalledWith(reason);
  connection.dispose();
});

it('treats a not-member session restore as membership removal', async () => {
  FakeSocket.instances = []; vi.stubGlobal('WebSocket', FakeSocket);
  const removed = vi.fn(); const errors = vi.fn();
  const connection = new Connection('731204', vi.fn(), vi.fn(), errors, removed);
  const socket = FakeSocket.instances[0]!; socket.open();
  const subscribe = JSON.parse(socket.sent[0]!);
  socket.message({ version: PROTOCOL_VERSION, kind: 'response', requestId: subscribe.requestId, ok: false, error: { code: 'not-member', message: '请先加入房间' } });
  await vi.waitFor(() => expect(removed).toHaveBeenCalledWith('kicked'));
  expect(errors).not.toHaveBeenCalled();
  connection.dispose();
});

it('reports a request-correlated operation failure, refreshes and never ACKs it',async()=>{
 FakeSocket.instances=[];vi.stubGlobal('WebSocket',FakeSocket);const received=vi.fn();const errors=vi.fn();const connection=new Connection('731204',received,vi.fn(),errors);const socket=FakeSocket.instances[0]!;socket.open();const subscribe=JSON.parse(socket.sent[0]!);socket.message({version:PROTOCOL_VERSION,kind:'response',requestId:subscribe.requestId,ok:true,result:snapshot});await Promise.resolve();
 socket.message({version:PROTOCOL_VERSION,kind:'event',type:'operation.failed',roomId:'731204',requestId:'start-failed',error:{code:'internal-error',message:'首夜无法完成'}});
 expect(errors).toHaveBeenCalledWith('首夜无法完成', 'operation');expect(socket.sent.map(value=>JSON.parse(value)).filter(value=>value.kind==='ack')).toEqual([]);const refresh=JSON.parse(socket.sent.at(-1)!);expect(refresh.type).toBe('session.get');socket.message({version:PROTOCOL_VERSION,kind:'response',requestId:refresh.requestId,ok:true,result:snapshot});await Promise.resolve();expect(received).toHaveBeenCalledTimes(2);
 socket.message({version:PROTOCOL_VERSION,kind:'event',type:'operation.failed',roomId:'731204',requestId:'start-failed',error:{code:'internal-error',message:'首夜无法完成'}});
 expect(errors).toHaveBeenCalledTimes(1);connection.dispose();
});

it('keeps a newer snapshot when an operation-failure refresh responds late',async()=>{
 FakeSocket.instances=[];vi.stubGlobal('WebSocket',FakeSocket);const received=vi.fn();const connection=new Connection('731204',received,vi.fn(),vi.fn());const socket=FakeSocket.instances[0]!;socket.open();const initial=JSON.parse(socket.sent[0]!);socket.message({version:PROTOCOL_VERSION,kind:'response',requestId:initial.requestId,ok:true,result:snapshot});await Promise.resolve();
 socket.message({version:PROTOCOL_VERSION,kind:'event',type:'operation.failed',roomId:'731204',requestId:'start-failed',error:{code:'internal-error',message:'失败'}});const refresh=JSON.parse(socket.sent.at(-1)!);const newer={...snapshot,serverTime:snapshot.serverTime+1000};socket.message({version:PROTOCOL_VERSION,kind:'event',type:'session.updated',roomId:'731204',sequence:3,payload:newer});socket.message({version:PROTOCOL_VERSION,kind:'response',requestId:refresh.requestId,ok:true,result:snapshot});await Promise.resolve();expect(received).toHaveBeenCalledTimes(2);expect(received).toHaveBeenLastCalledWith(newer);connection.dispose();
});
