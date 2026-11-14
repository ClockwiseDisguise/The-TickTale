import { randomUUID } from 'node:crypto';
import type { AddressInfo } from 'node:net';
import { expect, it } from 'vitest';
import { PROTOCOL_VERSION, currentAccountResponseSchema, publicAccountProfileResponseSchema, simulationResponseSchema } from '@ticktale/protocol';
import { captchaInput, createTestServer, PASSWORD } from './server-fixture.js';

it('mounts authenticated simulation routes without creating public rooms or virtual accounts', async () => {
  const now = Date.now();
  const server = await createTestServer({ now: () => now });
  await new Promise<void>(resolve => server.listen(0, '127.0.0.1', resolve));
  const origin = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
  async function login(username: string) {
    const response = await fetch(`${origin}/api/auth/login`, {
      method: 'POST', headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ username, password: PASSWORD, ...captchaInput(server) }),
    });
    expect(response.status).toBe(200);
    return response.headers.get('set-cookie')!.split(';')[0]!;
  }
  async function post(path: string, cookie: string, body: unknown, requestOrigin = origin) {
    return fetch(`${origin}/api/single-player${path}`, {
      method: 'POST', headers: { Cookie: cookie, 'Content-Type': 'application/json', Origin: requestOrigin }, body: JSON.stringify(body),
    });
  }
  try {
    expect((await fetch(`${origin}/api/single-player`)).status).toBe(401);
    const cookie = await login('traveler');
    const other = await login('player1');
    const empty = simulationResponseSchema.parse(await fetch(`${origin}/api/single-player`, { headers: { Cookie: cookie } }).then(res => res.json()));
    expect(empty.state).toBeNull();
    const created = await post('', cookie, {});
    expect(created.status).toBe(200);
    const state = simulationResponseSchema.parse(await created.json()).state!;
    expect(state.actors).toHaveLength(6);
    expect(state.snapshot.room.members.filter(member => member.seat !== null)).toHaveLength(5);
    expect((await post(`/${state.id}`, other, { type: 'snapshot' })).status).toBe(403);
    expect((await post(`/${state.id}`, cookie, { type: 'snapshot' }, 'https://foreign.example')).status).toBe(403);
    expect((await post(`/${state.id}`, cookie, { type: 'snapshot', actorId: 'foreign-actor' })).status).toBe(403);
    const player = state.actors.find(actor => actor.seat === 1)!;
    const view = simulationResponseSchema.parse(await post(`/${state.id}`, cookie, { type: 'snapshot', actorId: player.id }).then(res => res.json()));
    expect(view.state!.snapshot.configuration).toBeUndefined();
    const command = (roomId: string) => ({ version: PROTOCOL_VERSION, kind: 'request', requestId: randomUUID(), type: 'room.addSeat', payload: { roomId } });
    expect((await post(`/${state.id}`, cookie, { type: 'request', actorId: player.id, request: command(state.snapshot.room.id) })).status).toBe(403);
    const foreignRoom = state.snapshot.room.id === '999999' ? '999998' : '999999';
    expect((await post(`/${state.id}`, cookie, { type: 'request', actorId: state.hostId, request: command(foreignRoom) })).status).toBe(403);
    const grown = simulationResponseSchema.parse(await post(`/${state.id}`, cookie, {
      type: 'request', actorId: state.hostId, request: command(state.snapshot.room.id),
    }).then(res => res.json()));
    expect(grown.state!.actors).toHaveLength(7);
    const publicRooms = await fetch(`${origin}/api/rooms`, { headers: { Cookie: cookie } }).then(res => res.json());
    expect(publicRooms).toEqual([]);
    const me = await fetch(`${origin}/api/auth/me`, { headers: { Cookie: cookie } }).then(res => res.json());
    expect(currentAccountResponseSchema.parse(me).username).toBe('traveler');
    const virtualProfile = await fetch(`${origin}/api/accounts/${player.id}/profile`, { headers: { Cookie: cookie } }).then(res => res.json());
    expect(publicAccountProfileResponseSchema.parse(virtualProfile).visible).toBe(false);
    const recovered = simulationResponseSchema.parse(await fetch(`${origin}/api/single-player`, { headers: { Cookie: cookie } }).then(res => res.json()));
    expect(recovered.state!.id).toBe(state.id);
    expect(recovered.state!.actors).toHaveLength(7);
    expect((await post(`/${state.id}`, cookie, { type: 'advance', seconds: -1 })).status).toBe(400);
    const advanced = simulationResponseSchema.parse(await post(`/${state.id}`, cookie, { type: 'advance', seconds: 30, actorId: player.id }).then(res => res.json()));
    expect(advanced.state!.clockNow).toBe(state.clockNow + 30_000);
    expect(advanced.state!.snapshot.configuration).toBeUndefined();
    const restarted = simulationResponseSchema.parse(await post(`/${state.id}`, cookie, { type: 'restart' }).then(res => res.json()));
    expect(restarted.state!.id).not.toBe(state.id);
    expect(restarted.state!.actors).toHaveLength(6);
    expect((await post(`/${state.id}`, cookie, { type: 'snapshot' })).status).toBe(404);
  } finally { await server.shutdown(); }
}, 30_000);
