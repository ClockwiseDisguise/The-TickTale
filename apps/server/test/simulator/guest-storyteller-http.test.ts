import type { AddressInfo } from 'node:net';
import { expect, it } from 'vitest';
import { adminGuestUsageResponseSchema, simulationResponseSchema } from '@ticktale/protocol';
import { captchaInput, createTestServer, PASSWORD } from '../support/server-fixture.js';

it('游客只能主持本浏览器的临时线下局，刷新可继续，结束或过期后失效', async () => {
  let now = Date.now();
  const server = await createTestServer({ now: () => now });
  await new Promise<void>(resolve => server.listen(0, '127.0.0.1', resolve));
  const origin = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
  const url = origin + '/api/guest-storyteller';
  const create = { mode: 'live-storytelling' };
  function post(path = '', cookie = '', body: unknown = create, source = origin) {
    return fetch(url + path, { method: 'POST', headers: { Cookie: cookie, Origin: source, 'Content-Type': 'application/json' }, body: JSON.stringify(body) });
  }
  async function state(response: Response) {
    expect(response.status).toBe(200);
    return simulationResponseSchema.parse(await response.json()).state!;
  }
  try {
    expect((await post('', '', create, 'https://unrelated.invalid')).status).toBe(403);
    expect((await post('', '', { mode: 'manual' })).status).toBe(403);
    const response = await post();
    const first = await state(response);
    expect(first.mode).toBe('live-storytelling');
    const header = response.headers.get('set-cookie')!;
    expect(header).toContain('HttpOnly');
    expect(header).toContain('Max-Age=86400');
    const cookie = header.split(';')[0]!;
    const path = '/' + first.id;
    const other = (await post()).headers.get('set-cookie')!.split(';')[0]!;
    expect(other).not.toEqual(cookie);
    for (const resource of ['/auth/me', '/single-player', '/single-player/saves']) {
      expect((await fetch(origin + '/api' + resource, { headers: { cookie } })).status).toBe(401);
    }
    const memberId = first.actors.find(row => row.seat === 1)!.id;
    const rename = { type: 'rename', memberId, name: '一号游客' };
    expect((await post(path, '', rename)).status).toBe(404);
    expect((await post(path, other, rename)).status).toBe(404);
    await state(await post(path, cookie, rename));
    const resumed = await state(await post('', cookie));
    expect(resumed.id).toBe(first.id);
    expect(resumed.actors.find(row => row.id === memberId)?.name).toBe('一号游客');
    const reset = await state(await post(path, cookie, { type: 'restart' }));
    expect(reset.id).not.toBe(first.id);
    const end = '/' + reset.id + '/end';
    expect((await post(end, other, {})).status).toBe(404);
    const cleared = await post(end, cookie, {});
    expect(cleared.status).toBe(200);
    expect(cleared.headers.get('set-cookie')).toContain('Max-Age=0');
    expect((await post('/' + reset.id, cookie, { type: 'snapshot' })).status).toBe(404);
    const second = await state(await post('', other));
    now += 24 * 60 * 60_000;
    expect((await post('/' + second.id, other, { type: 'snapshot' })).status).toBe(404);
    expect((await state(await post('', other))).id).not.toBe(second.id);
    await server.services.administration.setRoleByUsername('traveler', 'admin');
    const login = await fetch(origin + '/api/auth/login', { method: 'POST', headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ username: 'traveler', password: PASSWORD, ...captchaInput(server) }) });
    const admin = login.headers.get('set-cookie')!.split(';')[0]!;
    const usage = await fetch(origin + '/api/admin/usage/guests?mode=live-storytelling', { headers: { Cookie: admin } });
    const { guests, visitors, storyRecovery } = adminGuestUsageResponseSchema.parse(await usage.json());
    expect(storyRecovery).toEqual({ resumed: 2, missing: 1, failed: 0 });
    // 新编号只有进入请求，并未主持游戏。
    expect(guests['live-storytelling']).toMatchObject({ sessions: 3, active: 0 });
    expect(guests['live-storytelling']).not.toHaveProperty('requests');
    expect(visitors).toMatchObject({ total: 1, items: [{ gameId: null, lastActionAt: null }] });
    const read = async () => adminGuestUsageResponseSchema.parse(await (await fetch(
      origin + '/api/admin/usage/guests?mode=live-storytelling', { headers: { Cookie: admin } })).json());
    // 与上一次新建错开，确保按活动时间排序不依赖随机游客编号。
    now += 1;
    const opened = await post();
    const cookie3 = opened.headers.get('set-cookie')!.split(';')[0]!;
    const third = await state(opened);
    const current = '/' + third.id;
    await state(await post(current, cookie3, { type: 'rename', memberId: third.actors.find(a => a.seat === 1)!.id, name: '一号' }));
    expect((await read()).guests['live-storytelling'].active).toBe(1);
    now += 301_000;
    await state(await post(current, cookie3, { type: 'snapshot' }));
    const idle = await read();
    expect(idle.guests['live-storytelling'].active).toBe(0);
    expect(idle.visitors.items[0]).toMatchObject({ lastActionAt: now - 301_000 });
    now += 55 * 60_000;
    await state(await post(current, cookie3, { type: 'snapshot' }));
    const hidden = await read();
    expect(hidden.visitors.total).toBe(0);
    expect(hidden.guests['live-storytelling'].sessions).toBe(4);
    await state(await post(current, cookie3, { type: 'rename', memberId: third.actors.find(a => a.seat === 1)!.id, name: '一号改名' }));
    expect((await read()).visitors).toMatchObject({ total: 1, items: [{ lastActionAt: now }] });
  } finally { await server.shutdown(); }
}, 30_000);
