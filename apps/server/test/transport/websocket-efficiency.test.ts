import { createMemoryRecordRepositories } from '../../src/infrastructure/record-repositories.js';
import { createServer } from 'node:http';
import { once } from 'node:events';
import type { AddressInfo } from 'node:net';
import { afterEach, expect, it, vi } from 'vitest';
import WebSocket from 'ws';
import { mountWebSocket, type ChatEvent } from '@ticktale/communication';
import {
  createInMemoryAdmissionPluginStateRepository,
  createInMemoryAccountRepository, createInMemoryAiPresetRepository, createInMemoryAiSettingsRepository,
  createInMemoryAvatarFrameRepository, createInMemoryBubbleThemeRepository, createInMemoryCardBackRepository, createInMemoryFriendRepository, createInMemoryInvitationCodeRepository,
  createInMemoryCustomScriptRepository,
  createInMemorySessionStore,
} from '@ticktale/persistence';
import { PROTOCOL_VERSION, type AccountProfileDto, type ClientRequest, type ServerMessage, type ServerResponse } from '@ticktale/protocol';
import { createApplication } from '../../src/application/create-application.js';
import { createAccountServices } from '../../src/application/accounts/services.js';

const cleanup: (() => void | Promise<void>)[] = [];
afterEach(async () => { for (const dispose of cleanup.splice(0).reverse()) await dispose(); });
const request = (type: ClientRequest['type'], roomId: string, payload = {}, requestId: string = crypto.randomUUID()): ClientRequest =>
  ({ version: PROTOCOL_VERSION, kind: 'request', requestId, type, payload: { roomId, ...payload } } as ClientRequest);

async function fixture() {
  const services = createAccountServices(createInMemoryAccountRepository(), createInMemoryFriendRepository(), createMemoryRecordRepositories(), createInMemoryInvitationCodeRepository(), createInMemorySessionStore(), { sessionTtlMs: 60_000, admissionPluginStateRepository: createInMemoryAdmissionPluginStateRepository(), aiSettingsRepository: createInMemoryAiSettingsRepository(), aiPresetRepository: createInMemoryAiPresetRepository(), avatarFrameRepository: createInMemoryAvatarFrameRepository(), bubbleThemeRepository: createInMemoryBubbleThemeRepository(), cardBackRepository: createInMemoryCardBackRepository(), customScriptRepository: createInMemoryCustomScriptRepository() });
  const runtime = createApplication(services, 'session');
  cleanup.push(() => runtime.dispose());
  const host: AccountProfileDto = { id: 'host', username: 'host', displayName: 'Host', email: 'host@test.invalid', avatar: null, avatarFrameId: null, bubbleThemeId: null, cardBackId: null, createdAt: 1, recordsVisibility: 'public', tutorialSeen: true, role: 'user' };
  const player = { ...host, id: 'player', username: 'player', displayName: 'Player' };
  const room = await runtime.application.request(host, {
    version: PROTOCOL_VERSION, kind: 'request', requestId: crypto.randomUUID(), type: 'room.create', payload: { title: 'Room', roomKey: 'Night-26', seatCount: 5 },
  }) as { id: string };
  await runtime.application.request(host, request('room.chooseStoryteller', room.id, { kind: 'human' }));
  await runtime.application.request(player, request('room.join', room.id, { roomKey: 'Night-26' }));
  // Only transport authentication is substituted; room commands/projections use the real application.
  runtime.application.resolveSession = async () => player;
  const project = runtime.application.snapshot;
  const snapshot = vi.spyOn(runtime.application, 'snapshot');
  let changeListener: ((roomId: string) => void) | undefined;
  const subscribe = runtime.application.subscribe.bind(runtime.application);
  runtime.application.subscribe = listener => { changeListener = listener; return subscribe(listener); };
  let chatListener: ((event: ChatEvent) => void) | undefined;
  const subscribeChatEvents = runtime.application.subscribeChatEvents.bind(runtime.application);
  runtime.application.subscribeChatEvents = listener => { chatListener = listener; return subscribeChatEvents(listener); };
  const server = createServer();
  const unmount = mountWebSocket(server, runtime.application);
  cleanup.push(async () => { unmount(); await new Promise<void>(resolve => server.close(() => resolve())); });
  server.listen(0, '127.0.0.1'); await once(server, 'listening');
  const socket = new WebSocket(`ws://127.0.0.1:${(server.address() as AddressInfo).port}/ws`);
  cleanup.push(() => socket.terminate());
  const messages: ServerMessage[] = [];
  socket.on('message', data => messages.push(JSON.parse(data.toString()) as ServerMessage));
  await once(socket, 'open');
  const send = async (command: ClientRequest): Promise<ServerResponse> => {
    socket.send(JSON.stringify(command));
    await vi.waitFor(() => expect(messages.some(message => message.kind === 'response' && message.requestId === command.requestId)).toBe(true));
    return messages.find(message => message.kind === 'response' && message.requestId === command.requestId) as ServerResponse;
  };
  const drain = async () => { const pong = once(socket, 'pong'); socket.ping(); await pong; };
  const emitChat = (event: ChatEvent) => chatListener?.(event);
  const emitChange = () => changeListener?.(room.id);
  return { ...runtime, host, player, roomId: room.id, snapshot, project, socket, messages, send, drain, emitChat, emitChange,
    url: `ws://127.0.0.1:${(server.address() as AddressInfo).port}/ws` };
}

it('suppresses unchanged private progress immediately after session.get and does not expose it through sequence gaps', async () => {
  const { application, player, roomId, snapshot, project, messages, send, drain, emitChange } = await fixture();
  let time = 0;
  snapshot.mockImplementation(async (actor, id) => ({ ...await project(actor, id), serverTime: ++time }));
  expect((await send(request('session.get', roomId))).ok).toBe(true);
  messages.length = 0;
  for (let index = 0; index < 3; index++) { emitChange(); await drain(); }
  expect(messages.filter(message => message.kind === 'event')).toEqual([]);
  await application.request(player, request('room.sit', roomId, { seat: 1 }));
  await vi.waitFor(() => expect(messages.some(message => message.kind === 'event')).toBe(true));
  expect(messages.filter(message => message.kind === 'event')).toEqual([
    expect.objectContaining({ type: 'session.updated', sequence: 1 }),
  ]);
  emitChange(); await drain();
  await application.request(player, request('room.stand', roomId));
  await vi.waitFor(() => expect(messages.filter(message => message.kind === 'event')).toHaveLength(2));
  expect(messages.filter(message => message.kind === 'event')[1]).toMatchObject({ sequence: 2 });
});

it('uses socket-local sequences so another connection cannot change the visible event count', async () => {
  const { roomId, messages, send, url, application, player } = await fixture();
  await send(request('session.get', roomId));
  const second = new WebSocket(url);
  cleanup.push(() => second.terminate());
  const other: ServerMessage[] = [];
  second.on('message', data => other.push(JSON.parse(data.toString()) as ServerMessage));
  await once(second, 'open');
  second.send(JSON.stringify(request('room.get', roomId)));
  await vi.waitFor(() => expect(other.some(message => message.kind === 'event')).toBe(true));
  await application.request(player, request('room.sit', roomId, { seat: 1 }));
  await vi.waitFor(() => expect(messages.some(message => message.kind === 'event')).toBe(true));
  expect(messages.filter(message => message.kind === 'event')[0]).toMatchObject({ type: 'session.updated', sequence: 1 });
  expect(other.filter(message => message.kind === 'event')[0]).toMatchObject({ type: 'session.updated', sequence: 1 });
});

it('does not emit private-only progress while the first session.get response is still in flight', async () => {
  const { roomId, snapshot, project, messages, send, drain, emitChange } = await fixture();
  let release!: () => void;
  const gate = new Promise<void>(resolve => { release = resolve; });
  snapshot.mockImplementationOnce(async (actor, id) => { const result = await project(actor, id); await gate; return result; });
  const initial = send(request('session.get', roomId));
  await vi.waitFor(() => expect(snapshot).toHaveBeenCalledTimes(1));
  emitChange();
  await vi.waitFor(() => expect(snapshot).toHaveBeenCalledTimes(2));
  release(); await initial; await drain();
  expect(messages.filter(message => message.kind === 'event')).toEqual([]);
});

it('rejects log pagination for non-members', async () => {
  const { application, host, roomId } = await fixture();
  const outsider = { ...host, id: 'outsider', username: 'outsider', displayName: 'Outsider' };
  await expect(application.request(outsider, request('session.journal', roomId, { afterOffset: 0, epoch: 'bootstrap' })))
    .rejects.toMatchObject({ code: 'not-member' });
});

it('re-executes session.journal requests instead of replaying a cached response', async () => {
  const { application, roomId, socket, messages, send, snapshot, drain } = await fixture();
  expect((await send(request('session.get', roomId))).ok).toBe(true);
  await drain();
  snapshot.mockClear();
  messages.length = 0;
  let head = 0;
  const requestSpy = vi.spyOn(application, 'request').mockImplementation(async (_actor, command) => {
    if (command.type !== 'session.journal') throw new Error(`unexpected ${command.type}`);
    head += 1;
    return { entries: [], head, epoch: 'bootstrap', hasMore: false };
  });
  const responses = () => messages.filter(message => message.kind === 'response' && message.requestId === 'log-poll');
  socket.send(JSON.stringify(request('session.journal', roomId, { afterOffset: 0, epoch: 'bootstrap' }, 'log-poll')));
  await vi.waitFor(() => expect(responses()).toHaveLength(1));
  // 同一个 requestId 重放也重新执行：日志是读请求，既不该命中缓存，也不该因 payload 变化被判为 invalid-request。
  socket.send(JSON.stringify(request('session.journal', roomId, { afterOffset: 5, epoch: 'bootstrap' }, 'log-poll')));
  await vi.waitFor(() => expect(responses()).toHaveLength(2));
  expect(responses()[0]).toMatchObject({ version: PROTOCOL_VERSION, kind: 'response', ok: true, result: { entries: [], head: 1, hasMore: false } });
  expect(responses()[1]).toMatchObject({ ok: true, result: { entries: [], head: 2, hasMore: false } });
  expect(requestSpy.mock.calls.filter(([, command]) => command.type === 'session.journal')).toHaveLength(2);
  await drain();
  expect(snapshot).not.toHaveBeenCalled();
  expect(messages.filter(message => message.kind === 'event')).toEqual([]);
});

it('hard rejects version four journal requests before application execution', async () => {
  const { application, roomId, socket, messages } = await fixture();
  const execute = vi.spyOn(application, 'request');
  socket.send(JSON.stringify({ ...request('session.journal', roomId, { afterOffset: 0, epoch: 'bootstrap' }, 'old-version'), version: 4 }));
  await vi.waitFor(() => expect(messages).toContainEqual(expect.objectContaining({ kind: 'response', requestId: 'old-version', ok: false, error: expect.objectContaining({ code: 'invalid-request' }) })));
  expect(execute).not.toHaveBeenCalled();
});

it('rechecks authentication for journal reads on established sockets', async () => {
  const { application, roomId, socket } = await fixture();
  application.resolveSession = async () => undefined;
  const execute = vi.spyOn(application, 'request');
  const closed = once(socket, 'close');
  socket.send(JSON.stringify(request('session.journal', roomId, { afterOffset: 0, epoch: 'bootstrap' })));
  expect((await closed)[0]).toBe(1008);
  expect(execute).not.toHaveBeenCalled();
});

it('keeps journal reads inside the existing socket rate limit', async () => {
  const { application, roomId, socket } = await fixture();
  const execute = vi.spyOn(application, 'request').mockResolvedValue({ entries: [], head: 0, epoch: 'bootstrap', hasMore: false });
  const closed = once(socket, 'close');
  for (let index = 0; index <= 180; index++) socket.send(JSON.stringify(request('session.journal', roomId, { afterOffset: 0, epoch: 'bootstrap' }, `poll-${index}`)));
  const [code, reason] = await closed;
  expect(code).toBe(1008);
  expect(reason.toString()).toBe('Too many requests');
  expect(execute.mock.calls.length).toBeLessThanOrEqual(180);
});

it('re-executes chat.history requests instead of replaying a cached response', async () => {
  const { application, roomId, socket, messages } = await fixture();
  let head = 0;
  vi.spyOn(application, 'request').mockImplementation(async (_actor, command) => {
    if (command.type !== 'chat.history') throw new Error(`unexpected ${command.type}`);
    head += 1;
    return { channel: 'public', entries: [], head, hasMore: false };
  });
  const responses = () => messages.filter(message => message.kind === 'response' && message.requestId === 'chat-poll');
  socket.send(JSON.stringify(request('chat.history', roomId, { channel: 'public', afterOffset: 0 }, 'chat-poll')));
  await vi.waitFor(() => expect(responses()).toHaveLength(1));
  // 同一个 requestId 重放也重新投影：聊天分页是读请求，游标变化不能被缓存或判成 invalid-request。
  socket.send(JSON.stringify(request('chat.history', roomId, { channel: 'public', afterOffset: 0 }, 'chat-poll')));
  await vi.waitFor(() => expect(responses()).toHaveLength(2));
  expect(responses()[0]).toMatchObject({ ok: true, result: { channel: 'public', head: 1 } });
  expect(responses()[1]).toMatchObject({ ok: true, result: { channel: 'public', head: 2 } });
});

it('executes a deduplicated chat.send only once', async () => {
  const { application, roomId, socket, messages, drain } = await fixture();
  const requestSpy = vi.spyOn(application, 'request').mockImplementation(async (_actor, command) => {
    if (command.type !== 'chat.send') throw new Error(`unexpected ${command.type}`);
    return { accepted: true };
  });
  const responses = () => messages.filter(message => message.kind === 'response' && message.requestId === 'chat-once');
  const write = request('chat.send', roomId, { channel: 'public', body: 'hello' }, 'chat-once');
  socket.send(JSON.stringify(write));
  await vi.waitFor(() => expect(responses()).toHaveLength(1));
  socket.send(JSON.stringify(write));
  await drain();
  expect(responses()).toHaveLength(2);
  expect(responses()[1]).toMatchObject({ ok: true, result: { accepted: true } });
  expect(requestSpy.mock.calls.filter(([, command]) => command.type === 'chat.send')).toHaveLength(1);
});

it('still replays a cached response for a reused non-log request id', async () => {
  const { application, roomId, socket, messages, drain } = await fixture();
  const requestSpy = vi.spyOn(application, 'request');
  const responses = () => messages.filter(message => message.kind === 'response' && message.requestId === 'sit-once');
  const write = request('room.sit', roomId, { seat: 1 }, 'sit-once');
  socket.send(JSON.stringify(write));
  await vi.waitFor(() => expect(responses()).toHaveLength(1));
  socket.send(JSON.stringify(write));
  await drain();
  expect(responses()).toHaveLength(2);
  expect(responses()[1]).toMatchObject({ ok: true });
  expect(requestSpy.mock.calls.filter(([, command]) => command.type === 'room.sit')).toHaveLength(1);
});

it('restores a room with one full snapshot and broadcasts a seat change only once', async () => {
  const { roomId, snapshot, messages, send, drain } = await fixture();
  expect((await send(request('session.get', roomId))).ok).toBe(true);
  await drain();
  expect(snapshot).toHaveBeenCalledTimes(1);
  expect(messages.filter(message => message.kind === 'event')).toHaveLength(0);
  messages.length = 0;
  expect((await send(request('room.sit', roomId, { seat: 1 }))).ok).toBe(true);
  await drain();
  const updates = messages.filter(message => message.kind === 'event' && message.type === 'session.updated');
  expect(updates).toHaveLength(1);
  expect(updates[0]).toMatchObject({ payload: { room: { members: expect.arrayContaining([{ accountId: 'player', displayName: 'Player', seat: 1, joinedAt: expect.any(Number) }]) } } });
});

it('keeps changes made while the initial snapshot is being read', async () => {
  const { application, player, roomId, snapshot, project, messages, send } = await fixture();
  let release!: () => void;
  const gate = new Promise<void>(resolve => { release = resolve; });
  snapshot.mockImplementationOnce(async (actor, id) => { const result = await project(actor, id); await gate; return result; });
  const initial = send(request('session.get', roomId));
  await vi.waitFor(() => expect(snapshot).toHaveBeenCalledTimes(1));
  await application.request(player, request('room.sit', roomId, { seat: 1 }));
  release(); await initial;
  await vi.waitFor(() => expect(messages.some(message => message.kind === 'event' && message.type === 'session.updated'
    && message.payload.room.members.some(member => member.accountId === player.id && member.seat === 1))).toBe(true));
});

it('rechecks membership on a reused read id and stops pushing after removal', async () => {
  const { application, host, player, roomId, messages, send, drain } = await fixture();
  const read = request('session.get', roomId);
  expect((await send(read)).ok).toBe(true);
  await application.request(host, request('room.kick', roomId, { targetId: player.id }));
  await vi.waitFor(() => expect(messages.some(message => message.kind === 'event' && message.type === 'room.removed')).toBe(true));
  messages.length = 0;
  expect(await send(read)).toMatchObject({ ok: false, error: { code: 'not-member' } });
  await application.request(host, request('room.setSeatCount', roomId, { seatCount: 6 }));
  await drain();
  expect(messages.filter(message => message.kind === 'event' && message.type === 'session.updated')).toHaveLength(0);
});

it('still sends a full snapshot for a room.get subscription', async () => {
  const { roomId, messages, send } = await fixture();
  expect((await send(request('room.get', roomId))).ok).toBe(true);
  await vi.waitFor(() => expect(messages.some(message => message.kind === 'event' && message.type === 'session.updated')).toBe(true));
});

it('keeps an established subscription when a refresh fails temporarily', async () => {
  const { application, player, roomId, snapshot, messages, send } = await fixture();
  expect((await send(request('session.get', roomId))).ok).toBe(true);
  snapshot.mockRejectedValueOnce(new Error('Temporary projection failure'));
  expect((await send(request('session.get', roomId))).ok).toBe(false);
  messages.length = 0;
  await application.request(player, request('room.sit', roomId, { seat: 1 }));
  await vi.waitFor(() => expect(messages.some(message => message.kind === 'event' && message.type === 'session.updated'
    && message.payload.room.members.some(member => member.accountId === player.id && member.seat === 1))).toBe(true));
});

it('does not let a failed initial read remove a concurrent successful subscription', async () => {
  const { application, player, roomId, snapshot, messages, send } = await fixture();
  let reject!: (error: Error) => void;
  snapshot.mockImplementationOnce(() => new Promise((_, fail) => { reject = fail; }));
  const first = send(request('session.get', roomId));
  await vi.waitFor(() => expect(snapshot).toHaveBeenCalledTimes(1));
  expect((await send(request('session.get', roomId))).ok).toBe(true);
  reject(new Error('First read failed'));
  expect((await first).ok).toBe(false);
  messages.length = 0;
  await application.request(player, request('room.sit', roomId, { seat: 1 }));
  await vi.waitFor(() => expect(messages.some(message => message.kind === 'event' && message.type === 'session.updated')).toBe(true));
});

it('keeps the subscription when a push temporarily fails during initial restoration', async () => {
  const { application, player, roomId, snapshot, project, messages, send } = await fixture();
  let release!: () => void;
  const gate = new Promise<void>(resolve => { release = resolve; });
  snapshot.mockImplementationOnce(async (actor, id) => { const result = await project(actor, id); await gate; return result; });
  snapshot.mockRejectedValueOnce(new Error('Temporary push failure'));
  const initial = send(request('session.get', roomId));
  await vi.waitFor(() => expect(snapshot).toHaveBeenCalledTimes(1));
  await application.request(player, request('room.sit', roomId, { seat: 1 }));
  await vi.waitFor(() => expect(snapshot).toHaveBeenCalledTimes(2));
  release(); expect((await initial).ok).toBe(true);
  messages.length = 0;
  await application.request(player, request('room.stand', roomId));
  await vi.waitFor(() => expect(messages.some(message => message.kind === 'event' && message.type === 'session.updated')).toBe(true));
});

it('requires a fresh chat.history after a removed member rejoins on the same connection', async () => {
  const { application, host, player, roomId, messages, send, drain, emitChat } = await fixture();
  const realRequest = application.request.bind(application);
  vi.spyOn(application, 'request').mockImplementation(async (actor, command) => {
    // 这里只投影传输层关心的成功历史页，不验证聊天内容本身。
    if (command.type === 'chat.history') return { channel: 'public', entries: [], head: 0, hasMore: false };
    return realRequest(actor, command);
  });
  const chatEntry = (seq: number, body: string) => ({
    seq, at: seq, sender: { accountId: host.id, displayName: 'Host' }, body,
  });
  const chatEvent = (seq: number, body: string): ChatEvent => ({
    roomId, gameId: 'game-1', channel: 'public', recipients: [player.id], entry: chatEntry(seq, body),
  });
  const chats = () => messages.filter(message => message.kind === 'event' && message.type === 'chat.message');

  expect((await send(request('session.get', roomId))).ok).toBe(true);
  expect((await send(request('chat.history', roomId, { channel: 'public', afterOffset: 0 }))).ok).toBe(true);
  emitChat(chatEvent(1, 'before kick'));
  await vi.waitFor(() => expect(chats()).toHaveLength(1));

  await application.request(host, request('room.kick', roomId, { targetId: player.id }));
  await vi.waitFor(() => expect(messages.some(message => message.kind === 'event' && message.type === 'room.removed')).toBe(true));
  await application.request(player, request('room.join', roomId, { roomKey: 'Night-26' }));
  expect((await send(request('session.get', roomId))).ok).toBe(true);
  messages.length = 0;

  // 重新订阅房间不代表重新选择接收聊天；被移除前读过的历史不能授权新成员身份。
  emitChat(chatEvent(2, 'after rejoin'));
  await drain();
  expect(chats()).toEqual([]);

  expect((await send(request('chat.history', roomId, { channel: 'public', afterOffset: 0 }))).ok).toBe(true);
  emitChat(chatEvent(3, 'after fresh history'));
  await vi.waitFor(() => expect(chats()).toHaveLength(1));
  expect(chats()[0]).toMatchObject({ payload: { entry: { body: 'after fresh history' } } });
});
