import { once } from 'node:events';
import { createServer } from 'node:http';
import type { AddressInfo } from 'node:net';
import { expect, it, vi } from 'vitest';
import { WebSocket, WebSocketServer } from 'ws';
import type { Application } from '@ticktale/communication';
import type { RoomView } from '@ticktale/room';
import { createPublicVoice } from '../../src/application/voice/public-voice.js';

it('binds private media to consenting players, isolates the relay and revokes both grants at night', async () => {
  const roomId = '123456';
  const room = { createdAt: 1, title: '桌', status: 'playing', storyteller: { kind: 'human', accountId: 'host' },
    members: ['host', 'alice', 'bob', 'eve', 'viewer'].map((accountId, i) =>
      ({ accountId, seat: i && i < 4 ? i : null, joinedAt: i })) } as unknown as RoomView;
  let changed!: (roomId: string) => void;
  let day = true;
  const app = { resolveSession: async (id: string) => ({ id }),
    subscribe(fn: typeof changed) { changed = fn; return () => {}; } } as unknown as Application;
  const host = '127.0.0.1';
  const relay = new WebSocketServer({ host, port: 0 });
  await once(relay, 'listening');
  const links: string[][] = [];
  relay.on('connection', socket => {
    const joins: string[] = [];
    links.push(joins);
    socket.on('message', raw => {
      const m = JSON.parse(raw.toString());
      if (m.action === 'join') joins.push(m.peer);
      if (m.id) socket.send(JSON.stringify({ peer: m.peer, message: { type: 'result', id: m.id, data: {} } }));
    });
  });
  const service = createPublicVoice(app, async () => day ? { room, window: 'one' } : undefined, async () => room,
    { url: 'ws://' + host + ':' + (relay.address() as AddressInfo).port });
  const http = createServer();
  http.on('upgrade', service.upgrade);
  http.listen(0, host);
  await once(http, 'listening');
  const sockets: WebSocket[] = [];
  async function connect(account: string, op: object) {
    const ws = new WebSocket('ws://' + host + ':' + (http.address() as AddressInfo).port, { headers: { cookie: account } });
    sockets.push(ws);
    const events: { type: string; id: number; call?: { id: string; stage: string }; pairs: string[][]; data: { error?: string } }[] = [];
    ws.on('message', raw => events.push(JSON.parse(raw.toString())));
    await once(ws, 'open');
    let seq = 0;
    const send = (cmd: object) => ws.send(JSON.stringify({ ...cmd, id: ++seq }));
    send({ ...op, roomId });
    return { ws, events, state: () => events.filter(e => e.type === 'conversations').at(-1),
      async request(cmd: object) {
        send(cmd);
        const reply = () => events.find(e => e.type === 'result' && e.id === seq);
        await vi.waitFor(() => expect(reply()).toBeDefined());
        return reply()!.data;
      } };
  }
  const closed = (ws: WebSocket) => vi.waitFor(() => expect(ws.readyState).toBe(WebSocket.CLOSED));
  try {
    const watch = (account: string) => connect(account, { action: 'watch' });
    const [a, b, st, spectator] = await Promise.all([watch('alice'), watch('bob'), watch('host'), watch('viewer')]);
    await vi.waitFor(() => expect(a.state()?.pairs).toEqual([]));
    const invite = { action: 'invite', targetId: 'bob' };
    for (const actor of [st,spectator,b]) expect((await actor.request(invite)).error).toBeTruthy();
    const publicMedia = await Promise.all(['alice','bob','host'].map(name => connect(name, { action: 'join' })));
    await vi.waitFor(() => expect(links[0]).toHaveLength(3));
    expect(await a.request(invite)).toEqual({});
    await vi.waitFor(() => expect(b.state()?.call?.stage).toBe('incoming'));
    const callId = b.state()!.call!.id;
    expect(st.state()?.pairs).toEqual([]);
    expect(st.state()?.call).toBeUndefined();
    for (const wrong of [a,st]) expect((await wrong.request({ action: 'accept', callId })).error).toBeTruthy();
    expect(await b.request({ action: 'accept', callId })).toEqual({});
    await Promise.all(publicMedia.slice(0,2).map(p => closed(p.ws)));
    const privateJoin = { action: 'join', callId };
    for (const intruder of ['host', 'eve', 'viewer']) await closed((await connect(intruder, privateJoin)).ws);
    await closed((await connect('alice', { action: 'join' })).ws);
    const p = await connect('alice', privateJoin);
    const q = await connect('bob', privateJoin);
    await Promise.all([p,q].map(c => c.request({ action: 'listen', rtpCapabilities: {} })));
    await vi.waitFor(() => expect(st.state()?.pairs).toEqual([['alice','bob']]));
    expect(links.map(l => l.length)).toEqual([3,2]);
    expect(JSON.stringify(st.events)).not.toContain(callId);
    expect((await service.dashboard()).rooms).toMatchObject([{ roomId, members: 3 }]);
    expect((await st.request({ action: 'end', callId })).error).toBeTruthy();
    changed(roomId);
    expect(publicMedia[2]!.ws.readyState).toBe(WebSocket.OPEN);
    day = false;
    changed(roomId);
    await Promise.all([closed(p.ws),closed(q.ws),closed(publicMedia[2]!.ws)]);
    day = true;
    await closed((await connect('alice', privateJoin)).ws);
    // A grant issued at acceptance cannot be redeemed after a last-moment change in presenter.
    const [newA, newB] = await Promise.all([watch('alice'), watch('bob')]);
    await vi.waitFor(() => expect(newA.state()?.pairs).toEqual([]));
    expect(await newB.request({ action: 'invite', targetId: 'alice' })).toEqual({});
    await vi.waitFor(() => expect(newA.state()?.call?.stage).toBe('incoming'));
    const second = newA.state()!.call!.id;
    expect(await newA.request({ action: 'accept', callId: second })).toEqual({});
    Object.assign(room, { storyteller: { kind: 'human', accountId: 'alice' } });
    await closed((await connect('alice', { action: 'join', callId: second })).ws);
    expect(links).toHaveLength(2);
    await vi.waitFor(() => expect(newB.state()?.call).toBeUndefined());
  } finally {
    for (const ws of sockets) ws.terminate();
    service.dispose();
    http.close();
    relay.clients.forEach(socket => socket.terminate());
    relay.close();
  }
}, 12000);
