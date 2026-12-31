import { randomUUID } from 'node:crypto';
import { once } from 'node:events';
import type { AddressInfo } from 'node:net';
import { PROTOCOL_VERSION, roomViewSchema } from '@ticktale/protocol';
import { expect, it, vi } from 'vitest';
import { WebSocket, WebSocketServer } from 'ws';
import { createTestServer } from '../support/server-fixture.js';

it('默认语音容量支持同一地址的 15 名玩家和说书人同时联机、监听邀请、加入公聊', async () => {
  const host = '127.0.0.1';
  const relay = new WebSocketServer({ host, port: 0 });
  await once(relay, 'listening');
  // 仅模拟媒体转发端的应答，客户端会话、入座、邀请监听和公聊权限都由游戏服处理。
  const speakers = new Set<string>();
  const listeners = new Set<string>();
  relay.on('connection', link => link.on('message', raw => {
    const cmd = JSON.parse(raw.toString());
    if (cmd.action === 'join' && cmd.canSpeak) speakers.add(cmd.peer);
    if (cmd.action === 'listen') listeners.add(cmd.peer);
    if (cmd.id) link.send(JSON.stringify({ peer: cmd.peer, message: { type: 'result', id: cmd.id, data: {} } }));
  }));
  const app = await createTestServer({}, { env: { TICKTALE_VOICE_URL: 'ws://' + host + ':' + (relay.address() as AddressInfo).port } });
  app.listen(0, host);
  await once(app, 'listening');
  const origin = 'http://' + host + ':' + (app.address() as AddressInfo).port;
  const sockets: WebSocket[] = [];
  async function post(path: string, body: object, cookie = '') {
    const res = await fetch(origin + '/api/' + path, { method: 'POST', headers: { cookie, 'content-type': 'application/json' },
      body: JSON.stringify(body) });
    expect(res.ok, path + ' ' + res.status).toBe(true);
    return res;
  }
  async function connect(cookie: string, path: '/ws' | '/ws/voice') {
    const socket = new WebSocket(origin.replace('http:', 'ws:') + path, { origin, headers: { cookie } });
    sockets.push(socket);
    await once(socket, 'open');
    return socket;
  }
  async function gameRequest(socket: WebSocket, type: 'room.sit' | 'session.get', payload: object) {
    socket.send(JSON.stringify({ version: PROTOCOL_VERSION, kind: 'request', requestId: randomUUID(), type, payload }));
    expect(JSON.parse((await once(socket, 'message'))[0].toString())).toMatchObject({ ok: true });
  }
  try {
    const cookies = await Promise.all(Array.from({ length: 16 }, async (_, i) => {
      const session = await post('auth/guest', { displayName: i ? '玩家' + i : '说书人' });
      return session.headers.get('set-cookie')!.split(';')[0]!;
    }));
    const room = await post('rooms', { title: '满员语音桌', seatCount: 15 }, cookies[0]);
    const { id: roomId } = roomViewSchema.parse(await room.json());
    const games = await Promise.all(cookies.map(async (cookie, seat) => {
      if (seat) await post('rooms/' + roomId + '/join', {}, cookie);
      const game = await connect(cookie, '/ws');
      if (seat) await gameRequest(game, 'room.sit', { roomId, seat });
      const watch = await connect(cookie, '/ws/voice');
      watch.send(JSON.stringify({ action: 'watch', roomId, id: 1 }));
      expect(JSON.parse((await once(watch, 'message'))[0].toString())).toMatchObject({ type: 'conversations' });
      const media = await connect(cookie, '/ws/voice');
      media.on('message', raw => {
        const event = JSON.parse(raw.toString());
        if (event.type === 'result' && event.id === 1) {
          media.send(JSON.stringify({ action: 'listen', id: 2, rtpCapabilities: {} }));
        }
      });
      media.send(JSON.stringify({ action: 'join', roomId, id: 1 }));
      return game;
    }));
    await vi.waitFor(() => expect(listeners.size).toBe(16));
    expect(speakers).toEqual(listeners);
    await Promise.all(games.map(game => gameRequest(game, 'session.get', { roomId })));
    expect(sockets.filter(socket => socket.readyState === WebSocket.OPEN)).toHaveLength(48);
  } finally {
    sockets.forEach(socket => socket.terminate());
    await app.shutdown();
    relay.clients.forEach(link => link.terminate());
    relay.close();
  }
}, 15000);
