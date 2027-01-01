import { randomUUID } from 'node:crypto';
import { once } from 'node:events';
import type { AddressInfo } from 'node:net';
import { PROTOCOL_VERSION } from '@ticktale/protocol';
import { expect, it } from 'vitest';
import WebSocket from 'ws';
import { captchaInput, createTestServer, PASSWORD } from '../support/server-fixture.js';

async function setup() {
  let time = Date.now();
  const server = await createTestServer({ now: () => time });
  server.listen(0, '127.0.0.1');
  await once(server, 'listening');
  const origin = 'http://127.0.0.1:' + (server.address() as AddressInfo).port;
  const sockets: WebSocket[] = [];
  const api = (path: string, cookie = '', body?: object, source = origin) => fetch(origin + '/api/' + path, {
    method: body ? 'POST' : 'GET', body: JSON.stringify(body),
    headers: { origin: source, cookie, 'content-type': 'application/json' },
  });
  const guest = async (displayName: string) =>
    (await api('auth/guest', '', { displayName })).headers.get('set-cookie')!.split(';')[0]!;
  async function issue(cookie: string, channel = 'game') {
    const response = await api('auth/socket-ticket', cookie, { channel });
    expect(response.status).toBe(200);
    expect(response.headers.get('cache-control')).toContain('no-store');
    return (await response.json() as { ticket: string }).ticket;
  }
  async function open(ticket?: string, cookie = '', source = origin) {
    const socket = new WebSocket(origin.replace('http:', 'ws:') + '/ws',
      ticket ? ['ticktale.v1', 'ticket.' + ticket] : [], { origin: source, headers: { cookie } });
    sockets.push(socket);
    await once(socket, 'open');
    return socket;
  }
  return { api, guest, issue, open, advance: (ms: number) => { time += ms; }, server,
    async close() { for (const socket of sockets) socket.terminate(); await server.shutdown(); } };
}

it('HTTP 已通过游客验证而握手缺少 Cookie 时可以恢复原房间，注销后已连上的请求仍要重新验证', async () => {
  const { api, guest, issue, open, close } = await setup();
  try {
    const cookie = await guest('房主');
    const { id: roomId } = await (await api('rooms', cookie, { title: '恢复原桌' })).json() as { id: string };
    expect((await api('auth/me', cookie)).status).toBe(200);
    expect((await api('rooms/' + roomId, cookie)).status).toBe(200);
    await expect(open()).rejects.toThrow('401');
    const ticket = await issue(cookie);
    const ws = await open(ticket);
    expect(ws.protocol).toBe('ticktale.v1');
    const readRoom = () => ws.send(JSON.stringify({
      version: PROTOCOL_VERSION, kind: 'request', type: 'session.get', requestId: randomUUID(), payload: { roomId },
    }));
    const reply = once(ws, 'message');
    readRoom();
    expect(JSON.parse(String((await reply)[0]))).toMatchObject({ ok: true, result: { room: { id: roomId } } });
    await expect(open(ticket)).rejects.toThrow('401');
    const closed = once(ws, 'close');
    expect((await api('auth/logout', cookie, {})).status).toBe(200);
    readRoom();
    expect((await closed)[0]).toBe(1008);
  } finally { await close(); }
});

it('票据不能跨站、跨通道、覆盖另一份会话，过期或原账号注销后也不能建连', async () => {
  const { api, guest, issue, open, server, advance, close } = await setup();
  try {
    const cookie = (await api('auth/login', '', {
      username: 'traveler', password: PASSWORD, ...captchaInput(server),
    })).headers.get('set-cookie')!.split(';')[0]!;
    const other = await guest('访客');
    const foreign = 'https://other.invalid';
    expect((await api('auth/socket-ticket', '', { channel: 'game' })).status).toBe(401);
    expect((await api('auth/socket-ticket', cookie, { channel: 'game' }, foreign)).status).toBe(403);
    expect((await api('auth/socket-ticket', cookie, { channel: 'unknown' })).status).toBe(400);
    await expect(open(await issue(cookie), '', foreign)).rejects.toThrow('403');
    await expect(open(await issue(cookie), other)).rejects.toThrow('401');
    await expect(open(await issue(cookie, 'voice'))).rejects.toThrow('401');
    const expired = await issue(cookie);
    advance(60_000);
    await expect(open(expired)).rejects.toThrow('401');
    const pending = await issue(cookie);
    expect((await api('auth/logout', cookie, {})).status).toBe(200);
    await expect(open(pending)).rejects.toThrow('401');
  } finally { await close(); }
});
