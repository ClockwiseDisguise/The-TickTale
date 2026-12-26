import { randomUUID } from 'node:crypto';
import { mkdtemp, rm } from 'node:fs/promises';
import type { AddressInfo } from 'node:net';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { expect, it } from 'vitest';
import type { GameId } from '@ticktale/core';
import { PROTOCOL_VERSION, simulationResponseSchema } from '@ticktale/protocol';
import { createAccountContainer } from '../../src/infrastructure/account-container.js';
import { readServerConfig } from '../../src/infrastructure/env.js';
import { createServer } from '../../src/server.js';

const roles = ['slayer', 'soldier', 'mayor', 'poisoner', 'imp'];
const configuration = {
  seatCount: 5, script: { id: 'test', name: '测试桌', roles, minPlayers: 5, maxPlayers: 15 },
  times: { night: 15, chat: 60, nomination: 10, debate: 15, vote: 5 },
  rolePresets: roles.map((role, i) => ({ seat: i + 1, role })),
};
const logger = { warn() {}, info() {}, error: console.error };
const hour = 3_600_000;

it('游客跨进程续玩保留原局、交接锁和编号，重开、清除和过期分别归档', async () => {
  const dataDir = await mkdtemp(join(tmpdir(), 'ticktale-guest-'));
  const config = readServerConfig({ TICKTALE_STORAGE: 'pglite', TICKTALE_PGLITE_DATA_DIR: dataDir });
  let now = Date.now();
  async function boot() {
    const container = await createAccountContainer(config, logger, { now: () => now });
    const server = await createServer({ now: () => now, container, config, logger });
    await new Promise<void>(resolve => server.listen(0, '127.0.0.1', resolve));
    const origin = 'http://127.0.0.1:' + (server.address() as AddressInfo).port;
    return {
      shutdown: server.shutdown,
      game: (id: string) => container.gameArchive.detail({ kind: 'admin' }, id as GameId),
      archive: container.gameArchive,
      store: container.guestStories!,
      post: (cookie = '', path = '', body: unknown = { mode: 'live-storytelling' }) =>
        fetch(origin + '/api/guest-storyteller' + path, {
          method: 'POST', headers: { Cookie: cookie, Origin: origin, 'Content-Type': 'application/json' },
          body: JSON.stringify(body),
        }),
    };
  }
  async function read(response: Response) {
    const body = await response.json();
    expect(response.status, response.ok ? undefined : JSON.stringify(body)).toBe(200);
    return simulationResponseSchema.parse(body);
  }
  let server = await boot();
  try {
    const first = await server.post();
    const token = first.headers.get('set-cookie')!.split(';')[0]!;
    const opened = await read(first);
    expect(opened.guestResumed).toBe(false);
    let state = opened.state!;
    const op = async (body: object) => state = (await read(await server.post(token, '/' + state.id, body))).state!;
    const request = (type: string, payload: object) => op({
      type: 'request', actorId: state.hostId, expectedVersion: state.liveSave!.version,
      request: { type, version: PROTOCOL_VERSION, requestId: randomUUID(), kind: 'request',
        payload: { roomId: state.snapshot.room.id, ...payload } },
    });
    const deal = async () => (await request('game.start', { configuration })).snapshot.game!.id;
    const original = await deal();
    const firstId = state.id;
    const code = (await server.game(original))!.deal!.guest!.codes[0];
    await request('game.command', { command: { type: 'enterNight' } });
    await request('decision.answer', { decisionId: state.snapshot.game!.decisions[0]!.id, answer: [2] });
    const players = state.snapshot.game!.players;
    expect(players[1]?.poisoned).toBe(true);
    await op({ type: 'lock', pin: '9021' });
    const wrong = () => server.post(token, '/' + firstId, { type: 'unlock', pin: '9022' });
    for (let i = 0; i < 4; i++) expect((await wrong()).status).toBe(403);
    await server.shutdown();
    now += 2 * hour;
    server = await boot();
    expect((await server.game(original))?.status).toBe('running');
    const masked = await op({ type: 'snapshot' });
    expect(masked).toMatchObject({ id: firstId, liveLocked: true, livePinSet: true, snapshot: { game: null } });
    expect(masked.liveSave).toBeUndefined();
    expect((await wrong()).status).toBe(429);
    now += 31_000;
    await op({ type: 'unlock', pin: '9021' });
    expect(state.snapshot.game).toMatchObject({ id: original, players, decisions: [] });
    const keep = await server.post(token, '/' + firstId + '/keep', {});
    expect(keep.status).toBe(200);
    expect(keep.headers.get('set-cookie')).toContain('Max-Age=86400');
    now += 23 * hour;
    const continued = await read(await server.post(token));
    expect(continued).toMatchObject({ guestResumed: true, state: { id: firstId, snapshot: { game: { id: original, players } } } });
    state = continued.state!;
    await request('game.command', { command: { type: 'enterDay' } });
    expect(state.snapshot.game?.phase).toBe('day');
    expect((await server.archive.list({ kind: 'admin' }, { limit: 10 })).items).toHaveLength(1);
    await op({ type: 'restart' });
    expect((await server.game(original))?.interruptionReason).toBe('restart');
    expect((await server.post(token, '/' + firstId + '/end', {})).status).toBe(404);
    const removed = await deal();
    expect((await server.game(removed))?.deal?.guest?.codes).toEqual([code]);
    expect((await server.post(token, '/' + state.id + '/end', {})).status).toBe(200);
    expect(await server.store.list()).toEqual([]);
    expect((await server.game(removed))?.interruptionReason).toBe('guest-exit');
    const replacement = await server.post(token);
    expect(await read(replacement)).toMatchObject({ guestExpired: true, guestResumed: false });
    const nextToken = replacement.headers.get('set-cookie')!.split(';')[0]!;
    const next = (await read(await server.post(nextToken))).state!;
    const dealt = await read(await server.post(nextToken, '/' + next.id, {
      type: 'request', actorId: next.hostId, request: { type: 'game.start', version: PROTOCOL_VERSION,
        requestId: randomUUID(), kind: 'request', payload: { roomId: next.snapshot.room.id, configuration } },
    }));
    await server.shutdown();
    now += 24 * hour;
    server = await boot();
    expect(await server.store.list()).toEqual([]);
    expect((await server.game(dealt.state!.snapshot.game!.id))?.interruptionReason).toBe('guest-expired');
    expect((await server.post(nextToken, '/' + next.id, { type: 'snapshot' })).status).toBe(404);
  } finally {
    await server.shutdown();
    await rm(dataDir, { force: true, recursive: true });
  }
}, 60_000);
