import { expect, it } from 'vitest';
import type { AddressInfo } from 'node:net';
import type { AccountId } from '@ticktale/core';
import type { AccountProfileDto } from '@ticktale/protocol';
import { captchaInput, createTestServer, PASSWORD } from './server-fixture.js';

it('authenticates the independent solo route, keeps the fixed identity and leaves simulations separate', async () => {
  const server = await createTestServer();
  await new Promise<void>(resolve => server.listen(0, '127.0.0.1', resolve));
  const origin = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
  try {
    expect((await fetch(`${origin}/api/solo-games`)).status).toBe(401);
    const response = await fetch(`${origin}/api/auth/login`, { method: 'POST', headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ username: 'traveler', password: PASSWORD, ...captchaInput(server) }) });
    const owner = (await response.json() as { profile: AccountProfileDto }).profile;
    const cookie = response.headers.get('set-cookie')!.split(';')[0]!;
    const headers = { Cookie: cookie, 'Content-Type': 'application/json' };
    expect(await (await fetch(`${origin}/api/solo-games`, { headers })).json()).toEqual({ state: null });
    const preset = await server.services.aiPresets.create({ name: '模型', baseUrl: 'https://model.example/chat/completions' });
    await server.services.aiSettings.update(owner.id as AccountId, [{ id: 'main', presetId: preset.id, model: 'test', apiKey: 'test-key' }]);
    const created = await fetch(`${origin}/api/solo-games`, { method: 'POST', headers, body: '{}' });
    expect(created.ok).toBe(true);
    const { state } = await created.json() as { state: { id: string; playerId: string; snapshot: { room: { members: { accountId: string; seat: number | null }[] } } } };
    expect(state.playerId).toBe(owner.id);
    expect(state.snapshot.room.members.find(member => member.accountId === owner.id)?.seat).toBe(1);
    const typingPayload = JSON.stringify({ type: 'typing', channel: 'public' });
    const typing = await fetch(`${origin}/api/solo-games/${state.id}`, { method: 'POST', headers, body: typingPayload });
    expect(typing.status).toBe(200);
    expect(await typing.json()).toEqual({ state: null, result: { accepted: true } });
    expect((await fetch(`${origin}/api/solo-games/${state.id}`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: typingPayload })).status).toBe(401);
    const foreignLogin = await fetch(`${origin}/api/auth/login`, { method: 'POST', headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ username: 'player1', password: PASSWORD, ...captchaInput(server) }) });
    const foreignCookie = foreignLogin.headers.get('set-cookie')!.split(';')[0]!;
    expect((await fetch(`${origin}/api/solo-games/${state.id}`, { method: 'POST', headers: { ...headers, Cookie: foreignCookie }, body: typingPayload })).status).toBe(403);
    expect((await fetch(`${origin}/api/solo-games/${state.id}`, { method: 'POST', headers, body: JSON.stringify({ type: 'typing', channel: 'public', body: 'draft' }) })).status).toBe(400);
    const bad = await fetch(`${origin}/api/solo-games/${state.id}`, { method: 'POST', headers, body: JSON.stringify({ type: 'snapshot', actorId: 'bot' }) });
    expect(bad.status).toBe(400);
    expect((await fetch(`${origin}/api/solo-games/${state.id}`, { method: 'POST', headers: { ...headers, Origin: 'https://evil.example' }, body: '{"type":"snapshot"}' })).status).toBe(403);
    expect(await (await fetch(`${origin}/api/single-player`, { headers })).json()).toEqual({ state: null });
    expect(await (await fetch(`${origin}/api/rooms/mine`, { headers })).json()).toEqual({ activeRoom: null });
  } finally { await server.shutdown(); }
}, 15000);
