import { createServer } from 'node:http';
import { once } from 'node:events';
import type { AddressInfo } from 'node:net';
import { afterEach, expect, it, vi } from 'vitest';
import WebSocket from 'ws';
import { mountWebSocket } from '@ticktale/communication';
import {
  createInMemoryAccountRepository, createInMemoryAiPresetRepository, createInMemoryAiSettingsRepository,
  createInMemoryFriendRepository, createInMemoryGameStatsRepository, createInMemoryInvitationCodeRepository,
  createInMemorySessionStore,
} from '@ticktale/persistence';
import { PROTOCOL_VERSION, type AccountProfileDto, type ClientRequest, type ServerMessage, type ServerResponse } from '@ticktale/protocol';
import { createApplication } from '../src/application.js';
import { createAccountServices } from '../src/composition/services.js';

const cleanup: (() => void | Promise<void>)[] = [];
afterEach(async () => { for (const dispose of cleanup.splice(0).reverse()) await dispose(); });
const request = (type: ClientRequest['type'], roomId: string, payload = {}, requestId: string = crypto.randomUUID()): ClientRequest =>
  ({ version: PROTOCOL_VERSION, kind: 'request', requestId, type, payload: { roomId, ...payload } } as ClientRequest);

async function fixture() {
  const services = createAccountServices(createInMemoryAccountRepository(), createInMemoryFriendRepository(), createInMemoryGameStatsRepository(), createInMemoryInvitationCodeRepository(), createInMemorySessionStore(), { sessionTtlMs: 60_000, aiSettingsRepository: createInMemoryAiSettingsRepository(), aiPresetRepository: createInMemoryAiPresetRepository() });
  const runtime = createApplication(services, 'session');
  cleanup.push(() => runtime.dispose());
  const host: AccountProfileDto = { id: 'host', username: 'host', displayName: 'Host', email: 'host@test.invalid', avatar: null, createdAt: 1, recordsVisibility: 'public', role: 'user' };
  const player = { ...host, id: 'player', username: 'player', displayName: 'Player' };
  const room = await runtime.application.request(host, {
    version: PROTOCOL_VERSION, kind: 'request', requestId: crypto.randomUUID(), type: 'room.create', payload: { title: 'Room', roomKey: 'Night-26', seatCount: 5 },
  }) as { id: string };
  await runtime.application.request(player, request('room.join', room.id, { roomKey: 'Night-26' }));
  // Only transport authentication is substituted; room commands/projections use the real application.
  runtime.application.resolveSession = async () => player;
  const project = runtime.application.snapshot;
  const snapshot = vi.spyOn(runtime.application, 'snapshot');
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
  return { ...runtime, host, player, roomId: room.id, snapshot, project, socket, messages, send, drain };
}

it('rejects log pagination for non-members', async () => {
  const { application, host, roomId } = await fixture();
  const outsider = { ...host, id: 'outsider', username: 'outsider', displayName: 'Outsider' };
  await expect(application.request(outsider, request('session.log', roomId, { afterOffset: 0 })))
    .rejects.toMatchObject({ code: 'not-member' });
});

it('re-executes session.log requests instead of replaying a cached response', async () => {
  const { application, roomId, socket, messages } = await fixture();
  let head = 0;
  const requestSpy = vi.spyOn(application, 'request').mockImplementation(async (_actor, command) => {
    if (command.type !== 'session.log') throw new Error(`unexpected ${command.type}`);
    head += 1;
    return { entries: [], head, hasMore: false };
  });
  const responses = () => messages.filter(message => message.kind === 'response' && message.requestId === 'log-poll');
  socket.send(JSON.stringify(request('session.log', roomId, { afterOffset: 0 }, 'log-poll')));
  await vi.waitFor(() => expect(responses()).toHaveLength(1));
  // 同一个 requestId 重放也重新执行：日志是读请求，既不该命中缓存，也不该因 payload 变化被判为 invalid-request。
  socket.send(JSON.stringify(request('session.log', roomId, { afterOffset: 5 }, 'log-poll')));
  await vi.waitFor(() => expect(responses()).toHaveLength(2));
  expect(responses()[0]).toMatchObject({ version: PROTOCOL_VERSION, kind: 'response', ok: true, result: { entries: [], head: 1, hasMore: false } });
  expect(responses()[1]).toMatchObject({ ok: true, result: { entries: [], head: 2, hasMore: false } });
  expect(requestSpy.mock.calls.filter(([, command]) => command.type === 'session.log')).toHaveLength(2);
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
