import { randomUUID } from 'node:crypto';
import type { AddressInfo } from 'node:net';
import { expect, it } from 'vitest';
import { PROTOCOL_VERSION, simulationResponseSchema } from '@ticktale/protocol';
import { createTestServer } from '../support/server-fixture.js';

it('游客模拟独立恢复视角和开局，不能访问说书、账号存档或跨浏览器接管，闲置 24 小时失效', async () => {
  let now = Date.now();
  const server = await createTestServer({ now: () => now });
  await new Promise<void>(resolve => server.listen(0, '127.0.0.1', resolve));
  const origin = 'http://127.0.0.1:' + (server.address() as AddressInfo).port;
  const path = '/api/guest-simulation';
  function post(cookie = '', suffix = '', body: unknown = { mode: 'manual' }, base = path) {
    return fetch(origin + base + suffix, {
      method: 'POST', headers: { Cookie: cookie, Origin: origin, 'Content-Type': 'application/json' },
      body: JSON.stringify(body),
    });
  }
  async function read(response: Response) {
    const body = await response.json();
    expect(response.status, JSON.stringify(body)).toBe(200);
    return simulationResponseSchema.parse(body);
  }
  const cookieOf = (response: Response) => response.headers.get('set-cookie')!.split(';')[0]!;
  try {
    const response = await post();
    expect(response.headers.get('set-cookie')).toContain('Path=' + path);
    const cookie = cookieOf(response);
    const opened = await read(response);
    const state = opened.state!;
    expect(state.mode).toBe('manual');
    expect(opened.guestResumed).toBe(false);
    const op = (body: object) => post(cookie, '/' + state.id, body);
    const live = { mode: 'live-storytelling' };
    const story = await post('', '', live, '/api/guest-storyteller');
    const storyCookie = cookieOf(story);
    const storyState = (await read(story)).state!;
    expect(storyState.mode).toBe('live-storytelling');
    expect((await post(cookie, '', live)).status).toBe(403);
    expect((await post(cookie.split('=')[0] + '=' + storyCookie.split('=')[1])).status).toBe(404);
    expect((await post(cookie, '/' + storyState.id, { type: 'snapshot' })).status).toBe(404);
    expect((await post('', '/' + state.id, { type: 'snapshot' })).status).toBe(404);
    expect((await post(cookie, '', {}, '/api/single-player')).status).toBe(401);
    expect((await op({ type: 'lock', pin: '1234' })).status).toBe(403);
    expect((await op({ type: 'request', actorId: state.hostId,
      request: { type: 'room.fillAiSeats', kind: 'request', version: PROTOCOL_VERSION, requestId: randomUUID(),
        payload: { roomId: state.snapshot.room.id } } })).status).toBe(403);
    const roles = ['slayer', 'soldier', 'mayor', 'poisoner', 'imp'];
    const configuration = {
      seatCount: 5, script: { id: 'test', name: '本机剧本', roles, minPlayers: 5, maxPlayers: 15 },
      times: { night: 15, chat: 60, nomination: 10, debate: 15, vote: 5 },
      rolePresets: roles.map((role, i) => ({ seat: i + 1, role })),
    };
    const seatIds = roles.map((_, i) => state.actors.find(actor => actor.seat === i + 1)!.id);
    const prepared = (await read(await op({ type: 'prepare', draft: { ...configuration, seatIds }, expectedVersion: state.liveSave!.version }))).state!;
    expect(prepared.liveDraft?.seatIds).toEqual(seatIds);
    expect(prepared.liveDraft?.script?.name).toBe('本机剧本');
    const start = (await read(await op({ type: 'request', actorId: state.hostId,
      request: { type: 'game.start', kind: 'request', version: PROTOCOL_VERSION, requestId: randomUUID(),
        payload: { roomId: state.snapshot.room.id, configuration } } }))).state!;
    const actorId = start.actors.find(actor => actor.seat === 2)!.id;
    const player = (await read(await op({ type: 'snapshot', actorId }))).state!;
    expect(player.snapshot.game?.self?.seat).toBe(2);
    expect((await post(cookie, '/' + state.id + '/keep', {})).status).toBe(200);
    now += 23 * 3_600_000;
    const resumed = await read(await post(cookie));
    expect(resumed.guestResumed).toBe(true);
    expect(resumed.state?.id).toBe(state.id);
    expect(resumed.state?.snapshot.game?.id).toBe(start.snapshot.game!.id);
    expect((await read(await op({ type: 'snapshot', actorId }))).state?.snapshot.game?.self?.seat).toBe(2);
    expect((await read(await post(storyCookie, '', live, '/api/guest-storyteller'))).state?.id).toBe(storyState.id);
    now += 23 * 3_600_000;
    const poll = await op({ type: 'snapshot', actorId });
    expect(poll.status).toBe(200);
    expect(poll.headers.get('set-cookie')).toBeNull();
    now += 3_600_000;
    expect((await op({ type: 'snapshot' })).status).toBe(404);
    const expired = await read(await post(cookie));
    expect(expired.guestExpired).toBe(true);
    expect(expired.state?.id).not.toBe(state.id);
  } finally { await server.shutdown(); }
});
