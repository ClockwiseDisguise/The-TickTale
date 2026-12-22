import { once } from 'node:events';
import { mkdtemp, rm, writeFile } from 'node:fs/promises';
import type { AddressInfo } from 'node:net';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { expect, it, vi } from 'vitest';
import { voiceDashboard } from '@ticktale/protocol/voice';
import { WebSocket, WebSocketServer } from 'ws';
import { createTestServer, captchaInput, PASSWORD, ROOM_KEY } from '../support/server-fixture.js';

it('enforces live voice policies for admins, hosts, spectators and competing joins without exposing media IDs', async () => {
  const dir = await mkdtemp(join(tmpdir(), 'voice-admin-'));
  const relay = new WebSocketServer({ host: '127.0.0.1', port: 0 });
  await once(relay, 'listening');
  const peers = new Set<string>();
  relay.on('connection', ws => ws.on('message', raw => {
    const cmd = JSON.parse(raw.toString());
    if (cmd.action === 'join') {
      peers.add(cmd.peer);
      ws.send(JSON.stringify({ peer: cmd.peer, message: { type: 'result', id: 1, data: {} } }));
    }
  }));
  const legacy = join(dir, 'rooms.txt');
  await writeFile(legacy, '');
  const env = { TICKTALE_VOICE_URL: 'ws://127.0.0.1:' + (relay.address() as AddressInfo).port,
    TICKTALE_VOICE_ROOMS_FILE: legacy, TICKTALE_VOICE_SETTINGS_FILE: join(dir, 'settings.json') };
  let app!: Awaited<ReturnType<typeof createTestServer>>;
  let base: string;
  async function start() {
    app = await createTestServer({}, { env });
    await app.services.administration.setRoleByUsername('traveler', 'admin');
    app.listen(0, '127.0.0.1');
    await once(app, 'listening');
    base = 'http://127.0.0.1:' + (app.address() as AddressInfo).port;
  }
  const call = (cookie: string, path: string, body?: unknown, method = body ? 'POST' : 'GET') =>
    fetch(base + '/api/' + path, { method, headers: { cookie, 'content-type': 'application/json' }, body: JSON.stringify(body) });
  const login = async (username: string) => {
    const response = await call('', 'auth/login', { username, password: PASSWORD, ...captchaInput(app) });
    return response.headers.get('set-cookie')!.split(';')[0]!;
  };
  const create = async (cookie: string) => (await (await call(cookie, 'rooms', {
    title: '试用房', seatCount: 5, roomKey: ROOM_KEY,
  })).json()) as { id: string; createdAt: number };
  const sockets: WebSocket[] = [];
  async function enter(cookie: string, roomId: string, action: 'join' | 'watch' = 'join') {
    const ws = new WebSocket(base.replace('http:', 'ws:') + '/ws/voice', { origin: base, headers: { cookie } });
    sockets.push(ws);
    await once(ws, 'open');
    ws.send(JSON.stringify({ id: 1, action, roomId }));
    if (action === 'watch') expect(JSON.parse((await once(ws, 'message'))[0].toString())).toMatchObject({ type: 'conversations' });
    return ws;
  }
  await start();
  try {
    const admin = await login('traveler'), owner = await login('player1'), spectator = await login('observer');
    const other = await login('player2');
    const a = await create(owner), b = await create(other);
    await call(spectator, 'rooms/' + a.id + '/join', { roomKey: ROOM_KEY });
    const endpoint = 'admin/voice';
    const get = async () => voiceDashboard.parse(await (await call(admin, endpoint)).json());
    expect((await call('', endpoint)).status).toBe(401);
    expect((await call(owner, endpoint)).status).toBe(403);
    expect((await call(owner, endpoint + '/stop', {})).status).toBe(403);
    const initial = await get();
    expect(initial.settings.enabled).toBe(false);
    const update = (revision: string, settings: object) => call(admin, endpoint, { revision, settings }, 'PUT');
    const all = { ...initial.settings, enabled: true, scope: 'all', allowSpectators: true, allowHostControl: true,
      maxRooms: 1, maxMembers: 1 };
    expect((await update(initial.revision, { ...all, maxRooms: 0 })).status).toBe(400);
    expect((await update(initial.revision, all)).ok).toBe(true);
    expect((await update(initial.revision, all)).status).toBe(409);
    const host = await enter(owner, a.id);
    await vi.waitFor(() => expect(peers.size).toBe(1));
    expect((await once(await enter(spectator, a.id), 'close'))[0]).toBe(4005);
    expect((await once(await enter(other, b.id), 'close'))[0]).toBe(4004);
    let data = await get();
    expect(data.rooms).toMatchObject([{ roomId: a.id, members: 1 }]);
    expect(JSON.stringify(data)).not.toContain([...peers][0]);
    const room = { roomId: a.id, createdAt: data.rooms[0]!.createdAt };
    const toggle = (cookie: string, paused: boolean) => call(cookie, 'voice/room', { ...room, paused }, 'PUT');
    expect((await toggle(spectator, true)).status).toBe(403);
    expect((await toggle(owner, true)).ok).toBe(true);
    await vi.waitFor(() => expect(host.readyState).toBe(WebSocket.CLOSED));
    expect((await call(admin, endpoint + '/room', { ...room, paused: true }, 'PUT')).ok).toBe(true);
    expect((await toggle(owner, false)).status).toBe(403);
    expect((await call(admin, endpoint + '/room', { ...room, paused: false }, 'PUT')).ok).toBe(true);
    expect((await toggle(owner, false)).ok).toBe(true);
    const audience = await enter(spectator, a.id);
    await vi.waitFor(() => expect(peers.size).toBe(2));
    const audienceWatch = await enter(spectator, a.id, 'watch');
    const ownerWatch = await enter(owner, a.id, 'watch');
    data = await get();
    expect((await update(data.revision, { ...all, allowSpectators: false, allowHostControl: false,
      scope: 'selected', roomIds: [a.id] })).ok).toBe(true);
    await vi.waitFor(() => expect(audience.readyState).toBe(WebSocket.CLOSED));
    await vi.waitFor(() => expect(audienceWatch.readyState).toBe(WebSocket.CLOSED));
    expect(ownerWatch.readyState).toBe(WebSocket.OPEN);
    expect((await toggle(owner, true)).status).toBe(403);
    expect((await once(await enter(spectator, a.id), 'close'))[0]).toBe(4003);
    expect((await once(await enter(other, b.id), 'close'))[0]).toBe(4003);
    const current = await enter(owner, a.id);
    await vi.waitFor(() => expect(peers.size).toBe(3));
    expect((await call(admin, endpoint + '/stop', {})).ok).toBe(true);
    await vi.waitFor(() => expect(current.readyState).toBe(WebSocket.CLOSED));
    expect((await once(await enter(owner, a.id), 'close'))[0]).toBe(4003);
    await app.shutdown();
    await start();
    expect(await (await call(await login('traveler'), endpoint)).json()).toMatchObject({
      settings: { enabled: false, scope: 'selected', roomIds: [a.id], maxRooms: 1, allowSpectators: false },
    });
  } finally {
    for (const socket of sockets) socket.terminate();
    await app.shutdown();
    relay.clients.forEach(ws => ws.terminate());
    relay.close();
    await rm(dir, { recursive: true, force: true });
  }
}, 25000);
