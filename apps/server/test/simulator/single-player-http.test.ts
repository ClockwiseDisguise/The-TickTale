import { randomUUID } from 'node:crypto';
import type { AddressInfo } from 'node:net';
import type { AccountId } from '@ticktale/core';
import { expect, it } from 'vitest';
import { PROTOCOL_VERSION, currentAccountResponseSchema, publicAccountProfileResponseSchema, simulationResponseSchema } from '@ticktale/protocol';
import { captchaInput, createTestServer, PASSWORD } from '../support/server-fixture.js';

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
    const live = simulationResponseSchema.parse(await (await post('', cookie, { mode: 'live-storytelling' })).json()).state!;
    const reopened = simulationResponseSchema.parse(await (await post('', cookie, { mode: 'live-storytelling' })).json()).state!;
    expect(reopened.id).toBe(live.id);
    expect(reopened.liveSave).toEqual(live.liveSave);
    const path = `/${live.id}`;
    expect((await post(path, cookie, { type: 'lock', pin: '0057' })).status).toBe(200);
    expect((await post(path, other, { type: 'unlock', password: PASSWORD })).status).toBe(403);
    expect((await post(path, cookie, { type: 'unlock', password: 'not-correct' })).status).toBe(403);
    const resumed = simulationResponseSchema.parse(await (await post(path, cookie, { type: 'unlock', password: PASSWORD })).json()).state!;
    expect(resumed).toMatchObject({ liveLocked: false, livePinSet: false, id: live.id });
    expect((await post(path, cookie, { type: 'lock' })).status).toBe(400);
    await post(path, cookie, { type: 'lock', pin: '0071' });
    for (let i = 0; i < 4; i++) expect((await post(path, cookie, { type: 'unlock', pin: '0000' })).status).toBe(403);
    expect((await post(path, cookie, { type: 'unlock', pin: '0000' })).status).toBe(429);
    expect((await post(path, cookie, { type: 'unlock', pin: '0071' })).status).toBe(429);
  } finally { await server.shutdown(); }
}, 30_000);

it('creates and restores AI mode through authenticated HTTP with the owners saved model settings', async () => {
  const server = await createTestServer();
  await new Promise<void>(resolve => server.listen(0, '127.0.0.1', resolve));
  const origin = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
  try {
    const login = await fetch(`${origin}/api/auth/login`, {
      method: 'POST', headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ username: 'traveler', password: PASSWORD, ...captchaInput(server) }),
    });
    expect(login.status).toBe(200);
    const cookie = login.headers.get('set-cookie')!.split(';')[0]!;
    const headers = { Cookie: cookie, Origin: origin, 'Content-Type': 'application/json' };
    const create = (mode: string) => fetch(`${origin}/api/single-player`, { method: 'POST', headers, body: JSON.stringify({ mode }) });
    const read = (mode: string) => fetch(`${origin}/api/single-player?mode=${mode}`, { headers });
    const manual = simulationResponseSchema.parse(await (await create('manual')).json()).state!;
    const unavailable = await create('ai-storyteller');
    expect(unavailable.ok).toBe(false);
    expect(await unavailable.json()).toMatchObject({ error: { code: 'ai-model-unavailable' } });
    const account = currentAccountResponseSchema.parse(await fetch(`${origin}/api/auth/me`, { headers }).then(res => res.json()));
    const preset = await server.services.aiPresets.create({ name: '本地测试', baseUrl: 'https://model.example.com/chat/completions' });
    await server.services.aiSettings.update(account.id as AccountId, [{ id: 'main', presetId: preset.id, model: 'test', apiKey: 'test-key' }]);
    const created = await create('ai-storyteller');
    expect(created.status).toBe(200);
    const ai = simulationResponseSchema.parse(await created.json()).state!;
    expect(ai.mode).toBe('ai-storyteller');
    expect(ai.snapshot.room.storyteller).toEqual({ kind: 'ai' });
    expect(ai.snapshot.configuration).toBeUndefined();
    expect(ai.actors.filter(actor => actor.seat !== null)).toHaveLength(5);
    expect(simulationResponseSchema.parse(await (await read('manual')).json()).state?.id).toBe(manual.id);
    expect(simulationResponseSchema.parse(await (await read('ai-storyteller')).json()).state?.id).toBe(ai.id);
    expect((await read('unknown')).status).toBe(400);
    expect((await create('unknown')).status).toBe(400);
    expect(await fetch(`${origin}/api/rooms`, { headers }).then(res => res.json())).toEqual([]);
  } finally { await server.shutdown(); }
}, 30_000);

it('returns route-not-found for retired game entry and operations even with a valid session', async () => {
  const server = await createTestServer();
  await new Promise<void>(resolve => server.listen(0, '127.0.0.1', resolve));
  const origin = 'http://127.0.0.1:' + (server.address() as AddressInfo).port;
  try {
    const login = await fetch(origin + '/api/auth/login', { method: 'POST', headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ username: 'traveler', password: PASSWORD, ...captchaInput(server) }) });
    expect(login.status).toBe(200);
    const headers = { Cookie: login.headers.get('set-cookie')!.split(';')[0]!, 'Content-Type': 'application/json' };
    const unavailable = origin + '/api/solo-games';
    expect((await fetch(unavailable)).status).toBe(404);
    expect((await fetch(unavailable, { headers })).status).toBe(404);
    expect((await fetch(unavailable, { method: 'POST', headers, body: '{}' })).status).toBe(404);
    const operation = await fetch(unavailable + '/old-id', { method: 'POST', headers, body: '{"type":"restart"}' });
    expect(operation.status).toBe(404);
    expect(await operation.json()).toMatchObject({ error: { code: 'invalid-request' } });
    expect(await (await fetch(origin + '/api/rooms/mine', { headers })).json()).toEqual({ activeRoom: null });
    expect(await (await fetch(origin + '/api/single-player', { headers })).json()).toEqual({ state: null });
  } finally { await server.shutdown(); }
});
