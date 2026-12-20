import { once } from 'node:events';
import { mkdtemp, rm, rmdir, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join as pathJoin } from 'node:path';
import { readServerConfig } from '../../src/infrastructure/env.js';
import { randomUUID } from 'node:crypto';
import type { AddressInfo } from 'node:net';
import { expect, it, vi } from 'vitest';
import { WebSocket, WebSocketServer } from 'ws';
import { PROTOCOL_VERSION } from '@ticktale/protocol';
import { createTestServer, captchaInput, PASSWORD, ROOM_KEY } from '../support/server-fixture.js';

it('only permits plain control traffic on the loopback interface', () => {
  for (const url of ['ws://relay.invalid:42380', 'wss://relay.invalid:42380']) {
    expect(() => readServerConfig({ TICKTALE_STORAGE: 'memory', TICKTALE_VOICE_URL: url })).toThrow(/WSS/);
  }
});

it('binds public voice to membership, blocks audience publishing and revokes on kick or shutdown', async () => {
  const sfu = new WebSocketServer({ host: '127.0.0.1', port: 0 });
  await once(sfu, 'listening');
  const seen: { peer: string; action: string; canSpeak?: boolean }[] = [];
  sfu.on('connection', link => link.on('message', bytes => {
    const command = JSON.parse(bytes.toString());
    seen.push(command);
    if (command.action === 'join') link.send(JSON.stringify({ peer: command.peer, message: { type: 'result', id: 1, data: {} } }));
  }));
  const folder = await mkdtemp(pathJoin(tmpdir(), 'ticktale-voice-'));
  const file = pathJoin(folder, 'rooms.txt');
  const app = await createTestServer({}, { env: {
    TICKTALE_VOICE_URL: 'ws://127.0.0.1:' + (sfu.address() as AddressInfo).port, TICKTALE_VOICE_ROOMS_FILE: file,
  } });
  app.listen(0, '127.0.0.1');
  await once(app, 'listening');
  const origin = 'http://127.0.0.1:' + (app.address() as AddressInfo).port;
  const sockets: WebSocket[] = [];
  const post = async (path: string, body: object, cookie = '') => {
    const res = await fetch(origin + '/api/' + path, { method: 'POST', headers: { cookie, 'content-type': 'application/json' }, body: JSON.stringify(body) });
    expect(res.ok).toBe(true);
    return res;
  };
  async function login(username: string) {
    const res = await post('auth/login', { username, password: PASSWORD, ...captchaInput(app) });
    return { cookie: res.headers.get('set-cookie')!.split(';')[0]!, id: (await res.json() as { profile: { id: string } }).profile.id };
  }
  async function connect(cookie: string, path = '/ws/voice') {
    const socket = new WebSocket(origin.replace('http:', 'ws:') + path, { origin, headers: { cookie } });
    sockets.push(socket);
    await once(socket, 'open');
    return socket;
  }
  try {
    const host = await login('traveler'), other = await login('player1');
    const { id: roomId } = await (await post('rooms', { title: '语音集成', seatCount: 5, roomKey: ROOM_KEY }, host.cookie)).json() as { id: string };
    const join = JSON.stringify({ action: 'join', roomId, id: 1 });
    const available = async (cookie: string) => (await fetch(origin + '/api/voice?roomId=' + roomId, { headers: { cookie } })).json();
    expect(await available(host.cookie)).toEqual({ enabled: false });
    const denied = await connect(host.cookie);
    denied.send(join);
    expect((await once(denied, 'close'))[0]).toBe(4003);
    await writeFile(file, roomId);
    await vi.waitFor(async () => expect(await available(host.cookie)).toEqual({
      enabled: true, hostControl: { createdAt: expect.any(Number), paused: false },
    }), { timeout: 3500 });
    expect(await available(other.cookie)).toEqual({ enabled: false });
    const outsider = await connect(other.cookie);
    outsider.send(join);
    expect((await once(outsider, 'close'))[0]).toBe(1008);
    expect(seen).toHaveLength(0);
    await post('rooms/' + roomId + '/join', { roomKey: ROOM_KEY }, other.cookie);
    const narrator = await connect(host.cookie);
    narrator.send(join);
    await vi.waitFor(() => expect(seen).toContainEqual(expect.objectContaining({ action: 'join', canSpeak: true })));
    const duplicate = await connect(host.cookie);
    duplicate.send(join);
    expect((await once(duplicate, 'close'))[0]).toBe(4002);
    const guest = await connect(other.cookie);
    guest.send(join);
    await vi.waitFor(() => expect(seen).toContainEqual(expect.objectContaining({ action: 'join', canSpeak: false })));
    const peer = seen.find(row => row.action === 'join' && !row.canSpeak)!.peer;
    expect(peer).not.toBe(other.id);
    guest.send(JSON.stringify({ id: 2, action: 'produce', rtpParameters: {} }));
    await vi.waitFor(() => expect(guest.readyState).toBe(WebSocket.CLOSED));
    expect(seen.some(row => row.action === 'produce')).toBe(false);
    const rejoined = await connect(other.cookie);
    rejoined.send(join);
    await vi.waitFor(() => expect(seen.filter(row => row.action === 'join')).toHaveLength(3));
    const game = await connect(host.cookie, '/ws');
    game.send(JSON.stringify({ version: PROTOCOL_VERSION, kind: 'request', requestId: randomUUID(), type: 'room.kick', payload: { roomId, targetId: other.id } }));
    await vi.waitFor(() => expect(rejoined.readyState).toBe(WebSocket.CLOSED));
    const last = seen.filter(row => row.action === 'join').at(-1)!;
    expect(seen).toContainEqual({ action: 'leave', peer: last.peer });
    expect(narrator.readyState).toBe(WebSocket.OPEN);
    // 临时身份通过与正式成员相同的入房、语音鉴权和观众权限检查。
    const visitor = await post('auth/guest', { displayName: '听众' });
    const cookie = visitor.headers.get('set-cookie')!.split(';')[0]!;
    expect(await available(cookie)).toEqual({ enabled: false });
    await post('rooms/' + roomId + '/join', { roomKey: ROOM_KEY }, cookie);
    expect(await available(cookie)).toMatchObject({ enabled: true });
    const listener = await connect(cookie);
    listener.send(join);
    await vi.waitFor(() => expect(seen.filter(row => row.action === 'join')).toHaveLength(4));
    expect(seen.filter(row => row.action === 'join').at(-1)).toMatchObject({ canSpeak: false });
    await writeFile(file, '');
    await vi.waitFor(() => expect(narrator.readyState).toBe(WebSocket.CLOSED), { timeout: 3500 });
    await vi.waitFor(() => expect(listener.readyState).toBe(WebSocket.CLOSED));
    await vi.waitFor(() => expect(sfu.clients.size).toBe(0));
    expect(game.readyState).toBe(WebSocket.OPEN);
  } finally {
    for (const socket of sockets) socket.terminate();
    await app.shutdown();
    sfu.clients.forEach(link => link.terminate());
    sfu.close();
    await rm(file, { force: true });
    await rmdir(folder);
  }
}, 15000);
