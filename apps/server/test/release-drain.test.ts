import { cpSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import type { AddressInfo } from 'node:net';
import { get } from 'node:http';
import { afterEach, expect, it } from 'vitest';
import type { AccountId, GameId, RoleId } from '@ticktale/core';
import { PROTOCOL_VERSION, simulationResponseSchema } from '@ticktale/protocol';
import { createPostgresGameStatsRepository } from '@ticktale/persistence';
import { createPgliteDatabase, migratePgliteDatabase } from '@ticktale/persistence/pglite';
import { createServer } from '../src/server.js';
import { createReleaseGate } from '../src/release/gate.js';
import { captchaInput, createTestServer, PASSWORD } from './server-fixture.js';

const cleanup: (() => void)[] = [];
afterEach(() => { cleanup.splice(0).forEach(fn => fn()); });
async function json<T>(response: Promise<Response> | Response) {
  const received = await response;
  expect(received.ok).toBe(true);
  return await received.json() as T;
}
async function stateId(response: Promise<Response> | Response) {
  return (await json<{ state: { id: string } }>(response)).state.id;
}
async function releaseStatus(origin: string) {
  return (await json<{ release: ReturnType<ReturnType<typeof createReleaseGate>['status']> }>(fetch(origin + '/api/health?release=1'))).release;
}
function stage() {
  const dir = mkdtempSync(join(tmpdir(), 'ticktale-release-'));
  cleanup.push(() => rmSync(dir, { recursive: true, force: true }));
  return join(dir, 'draining');
}
it('restores a stopped PGlite snapshot and reads the same recorded game after a failed candidate migration', async () => {
  const dir = mkdtempSync(join(tmpdir(), 'ticktale-drill-'));
  cleanup.push(() => rmSync(dir, { recursive: true, force: true }));
  const live = join(dir, 'live'), backup = join(dir, 'backup'), restored = join(dir, 'restored');
  const actor = 'fixture-account' as AccountId, gameId = 'fixture-game' as GameId;
  const old = createPgliteDatabase({ dataDir: live });
  let oldHistory;
  try {
    await migratePgliteDatabase(old.db);
    const records = createPostgresGameStatsRepository(old.db);
    await records.record({ gameId, winner: 'good', endedAt: 5000, players: [{ accountId: actor, seat: 1,
      displayName: '合成席', role: 'investigator' as RoleId, alignment: 'good', won: true, alive: true }], journal: [] });
    oldHistory = await records.history(actor);
    expect(oldHistory.recent.map(row => row.gameId)).toEqual([gameId]);
  } finally { await old.client.close(); }
  cpSync(live, backup, { recursive: true });
  const candidate = createPgliteDatabase({ dataDir: live });
  try { await candidate.client.exec('CREATE TABLE fixture_candidate_only (id integer)'); }
  finally { await candidate.client.close(); }
  cpSync(backup, restored, { recursive: true });
  const recovery = createPgliteDatabase({ dataDir: restored });
  try {
    expect(await createPostgresGameStatsRepository(recovery.db).history(actor)).toEqual(oldHistory);
    const { rows } = await recovery.client.query<{ present: string | null }>("SELECT to_regclass('fixture_candidate_only') AS present");
    expect(rows).toEqual([{ present: null }]);
  } finally { await recovery.client.close(); }
}, 30_000);

it('closes new game admission in every runtime while allowing old games to finish and releases idempotently', () => {
  const marker = stage(), gate = createReleaseGate({ marker, now: () => 1000 });
  const publicGames = gate.games('ordinary'), legacy = gate.games('legacy'), simulator = gate.games('simulator');
  publicGames.start('game-1'); legacy.start('game-2'); simulator.start('game-3');
  writeFileSync(marker, 'operator');
  for (const lane of [publicGames, legacy, simulator]) expect(() => lane.start('new')).toThrow();
  expect(() => publicGames.start('game-1')).not.toThrow();
  expect(gate.status()).toMatchObject({ draining: true, drained: false, active: { ordinary: 1, legacy: 1, simulator: 1 } });
  publicGames.stop('game-1'); publicGames.stop('game-1'); legacy.stop('game-2'); simulator.stop('game-3');
  expect(gate.status()).toMatchObject({ drained: true });
  rmSync(marker);
  publicGames.start('new');
  expect(gate.status()).toMatchObject({ draining: false, active: { ordinary: 1 } });
});
it('isolates the candidate from client HTTP and socket traffic before commit, then opens without a restart', async () => {
  const marker = stage(), verifying = stage();
  writeFileSync(marker, 'release-1'); writeFileSync(verifying, 'release-1');
  const server = await createTestServer({ releaseDrainFile: marker, releaseVerificationFile: verifying });
  await new Promise<void>(resolve => server.listen(0, '127.0.0.1', resolve));
  const origin = 'http://127.0.0.1:' + (server.address() as AddressInfo).port;
  const socketStatus = () => new Promise<number | undefined>((resolve, reject) => {
    get(origin + '/ws', { headers: { Connection: 'upgrade', Upgrade: 'websocket' } }, res => { res.resume(); resolve(res.statusCode); })
      .once('error', reject);
  });
  try {
    expect(await releaseStatus(origin)).toMatchObject({ verifying: true, drained: true });
    expect((await fetch(origin + '/api/auth/login', { method: 'POST', body: '{}' })).status).toBe(503);
    expect(await socketStatus()).toBe(503);
    rmSync(verifying); rmSync(marker);
    expect(await releaseStatus(origin)).toMatchObject({ verifying: false, draining: false });
    expect((await fetch(origin + '/api/config')).status).toBe(200);
    expect(await socketStatus()).toBe(401);
  } finally { await server.shutdown(); }
});
it('closes the supplied container when the release stamp fails during startup', async () => {
  const stamp = stage(), base = await createTestServer();
  let closed = 0;
  writeFileSync(stamp, '{"revision":"bad"}');
  try {
    await expect(createServer({ releaseStampFile: stamp, container: { ...base.container, close: async () => { closed++; } } })).rejects.toThrow();
    expect(closed).toBe(1);
  } finally { await base.shutdown(); }
});

it('preserves a legacy preparation, simulator and account history through an admission pause', async () => {
  const marker = stage(), server = await createTestServer({ releaseDrainFile: marker });
  await new Promise<void>(resolve => server.listen(0, '127.0.0.1', resolve));
  const origin = 'http://127.0.0.1:' + (server.address() as AddressInfo).port;
  try {
    const login = await fetch(origin + '/api/auth/login', { method: 'POST', headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ username: 'traveler', password: PASSWORD, ...captchaInput(server) }) });
    const owner = (await json<{ profile: {id: string} }>(login)).profile;
    const headers = { Cookie: login.headers.get('set-cookie')!.split(';')[0]!, 'Content-Type': 'application/json' };
    const read = (path: string) => fetch(origin + path, { headers });
    const post = (path: string, body: unknown) => fetch(origin + path, { method: 'POST', headers, body: JSON.stringify(body) });
    const preset = await server.services.aiPresets.create({ name: 'fixture', baseUrl: 'https://offline.invalid' });
    await server.services.aiSettings.update(owner.id as AccountId, [{ id: 'main', presetId: preset.id, model: 'fixture', apiKey: 'fixture' }]);
    const old = await stateId(post('/api/solo-games', {}));
    const session = simulationResponseSchema.parse(await json(post('/api/single-player', {}))).state!;
    const sim = session.id;
    const simulate = (type: string, payload: Record<string, unknown>) => post('/api/single-player/' + sim, {
      type: 'request', actorId: session.hostId, request: { version: PROTOCOL_VERSION, kind: 'request',
        requestId: crypto.randomUUID(), type, payload: { roomId: session.snapshot.room.id, ...payload } },
    });
    const roles = ['slayer', 'soldier', 'mayor', 'poisoner', 'imp'];
    await json(simulate('game.start', { configuration: { seatCount: 5,
      script: { id: 'test', name: '临时模拟', roles: [...roles, 'chef', 'empath', 'washerwoman'], minPlayers: 5, maxPlayers: 15 },
      times: { night: 15, chat: 60, nomination: 10, debate: 15, vote: 5 },
      rolePresets: roles.map((role, i) => ({ seat: i + 1, role })) } }));
    expect((await releaseStatus(origin)).active.simulator).toBe(1);
    const historyPath = '/api/accounts/' + owner.id + '/games';
    const history = await json(read(historyPath));
    writeFileSync(marker, 'operator');
    expect(await stateId(read('/api/solo-games'))).toBe(old);
    expect(await stateId(post('/api/solo-games', {}))).toBe(old);
    expect((await post('/api/solo-games/' + old, { type: 'restart' })).status).toBe(503);
    expect(await stateId(read('/api/single-player'))).toBe(sim);
    expect(await json(read(historyPath))).toEqual(history);
    expect(await releaseStatus(origin)).toMatchObject({ draining: true, drained: false, active: { simulator: 1 } });
    await json(simulate('game.command', { command: { type: 'forceEnd', winner: 'good', reason: '本机模拟器演练结束' } }));
    expect(await releaseStatus(origin)).toMatchObject({ draining: true, drained: true, legacyHandles: 1, active: { simulator: 0 } });
    rmSync(marker);
    const renewed = await stateId(post('/api/solo-games/' + old, { type: 'restart' }));
    expect(renewed).not.toBe(old);
    expect(await releaseStatus(origin)).toMatchObject({ draining: false, legacyHandles: 1 });
    expect(await stateId(read('/api/single-player'))).toBe(sim);
    expect(await json(read(historyPath))).toEqual(history);
  } finally { await server.shutdown(); }
});
it('measures authenticated old route traffic and keeps status free of room, identity, body or secret values', async () => {
  const marker = stage(), server = await createTestServer({ releaseDrainFile: marker });
  await new Promise<void>(resolve => server.listen(0, '127.0.0.1', resolve));
  const origin = 'http://127.0.0.1:' + (server.address() as AddressInfo).port;
  try {
    expect(await (await fetch(origin + '/api/health')).json()).toEqual({ ok: true, storage: 'memory' });
    expect((await fetch(origin + '/api/solo-games')).status).toBe(401);
    const login = await fetch(origin + '/api/auth/login', { method: 'POST', headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ username: 'traveler', password: PASSWORD, ...captchaInput(server) }) });
    const headers = { Cookie: login.headers.get('set-cookie')!.split(';')[0]!, 'Content-Type': 'application/json' };
    expect((await fetch(origin + '/api/solo-games', { headers })).status).toBe(200);
    writeFileSync(marker, 'operator');
    expect((await fetch(origin + '/api/solo-games', { method: 'POST', headers, body: '{}' })).status).toBe(503);
    expect((await fetch(origin + '/api/single-player', { headers })).status).toBe(200);
    const snapshot = await releaseStatus(origin);
    expect(snapshot).toMatchObject({ schema: 1, draining: true, drained: true, legacyRequests: { read: 1, create: 1 } });
    expect(JSON.stringify(snapshot)).not.toMatch(/traveler|CorrectHorse|Cookie|chat|fixture-host/);
  } finally { await server.shutdown(); }
});
