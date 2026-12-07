import { cpSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import type { AddressInfo } from 'node:net';
import { get } from 'node:http';
import { afterEach, expect, it } from 'vitest';
import type { AccountId, GameId, RoleId } from '@ticktale/core';
import { createOfficialRegistry } from '@ticktale/characters';
import { PLAYER_TURN_PROTOCOL_VERSION } from '@ticktale/llm/player';
import { loadRoomPlayerContent, roomPlayerBundle } from '../../src/application/ai-player/runtime/player-content.js';
import { playerTiming } from '../../src/application/ai-player/runtime/player-timing.js';
import { PROTOCOL_VERSION, simulationResponseSchema } from '@ticktale/protocol';
import { createPostgresGameStatsRepository } from '@ticktale/persistence';
import { createPgliteDatabase, migratePgliteDatabase } from '@ticktale/persistence/pglite';
import { createServer } from '../../src/server.js';
import { createReleaseGate } from '../../src/infrastructure/release-gate.js';
import { captchaInput, createTestServer, PASSWORD } from '../support/server-fixture.js';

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
  const publicGames = gate.games('ordinary'), simulator = gate.games('simulator');
  publicGames.start('game-1'); simulator.start('game-3');
  writeFileSync(marker, 'operator');
  for (const lane of [publicGames, simulator]) expect(() => lane.start('new')).toThrow();
  expect(() => publicGames.start('game-1')).not.toThrow();
  expect(gate.status()).toMatchObject({ draining: true, drained: false, active: { ordinary: 1, simulator: 1 } });
  simulator.stop('game-3'); simulator.stop('game-3');
  expect(gate.status()).toMatchObject({ drained: false, active: { ordinary: 1, simulator: 0 } });
  publicGames.stop('game-1');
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
    expect(await (await fetch(origin + '/api/health')).json()).toEqual({ ok: true, storage: 'memory' });
    expect(await releaseStatus(origin)).toMatchObject({ verifying: true, drained: true });
    expect((await fetch(origin + '/api/auth/login', { method: 'POST', body: '{}' })).status).toBe(503);
    expect(await socketStatus()).toBe(503);
    rmSync(verifying); rmSync(marker);
    expect(await releaseStatus(origin)).toMatchObject({ verifying: false, draining: false });
    expect((await fetch(origin + '/api/config')).status).toBe(200);
    expect(await socketStatus()).toBe(401);
  } finally { await server.shutdown(); }
});
it('checks effective mechanical timing against the stamp before accepting a game', async () => {
  const stamp = stage();
  const content = await loadRoomPlayerContent(createOfficialRegistry().all().map(role => role.id));
  const revision = 'a'.repeat(40), hash = 'b'.repeat(64);
  const changed = { ...playerTiming, ambientTurnsPerDay: playerTiming.ambientTurnsPerDay + 1 };
  const write = (timing: typeof playerTiming) => {
    const { playerProtocol, playerBundleSha256 } = roomPlayerBundle(content, timing);
    writeFileSync(stamp, JSON.stringify({ revision, serverSha256: hash, webSha256: hash, knowledgeSha256: hash, playerProtocol, playerBundleSha256 }));
  };
  const boot = () => createTestServer({ releaseStampFile: stamp, playerTiming: { ambientTurnsPerDay: changed.ambientTurnsPerDay } });
  write(playerTiming);
  await expect(boot().then(async server => { await server.shutdown(); })).rejects.toThrow('发布指纹');
  write(changed);
  await (await boot()).shutdown();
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

it('preserves an ordinary lobby, simulator and account history through an admission pause', async () => {
  const marker = stage(), server = await createTestServer({ releaseDrainFile: marker });
  await new Promise<void>(resolve => server.listen(0, '127.0.0.1', resolve));
  const origin = 'http://127.0.0.1:' + (server.address() as AddressInfo).port;
  try {
    const login = await fetch(origin + '/api/auth/login', { method: 'POST', headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ username: 'traveler', password: PASSWORD, ...captchaInput(server) }) });
    expect((await json<{ profile: {id: string} }>(login)).profile.id).toBeTruthy();
    const headers = { Cookie: login.headers.get('set-cookie')!.split(';')[0]!, 'Content-Type': 'application/json' };
    const read = (path: string) => fetch(origin + path, { headers });
    const post = (path: string, body: unknown) => fetch(origin + path, { method: 'POST', headers, body: JSON.stringify(body) });
    const room = await json<{ id: string }>(post('/api/rooms', { title: 'Fixture', roomKey: 'fixture-key', seatCount: 5, memberLimit: 8 }));
    const ownedRoom = () => json<{ activeRoom: { id: string } }>(read('/api/rooms/mine'));
    expect((await ownedRoom()).activeRoom.id).toBe(room.id);
    let session = simulationResponseSchema.parse(await json(post('/api/single-player', {}))).state!;
    const sim = session.id;
    const simulate = (type: string, payload: Record<string, unknown>) => post('/api/single-player/' + session.id, {
      type: 'request', actorId: session.hostId, request: { version: PROTOCOL_VERSION, kind: 'request',
        requestId: crypto.randomUUID(), type, payload: { roomId: session.snapshot.room.id, ...payload } },
    });
    const roles = ['slayer', 'soldier', 'mayor', 'poisoner', 'imp'];
    const start = () => simulate('game.start', { configuration: { seatCount: 5,
      script: { id: 'test', name: '临时模拟', roles: [...roles, 'chef', 'empath', 'washerwoman'], minPlayers: 5, maxPlayers: 15 },
      times: { night: 15, chat: 60, nomination: 10, debate: 15, vote: 5 },
      rolePresets: roles.map((role, i) => ({ seat: i + 1, role })) } });
    await json(start());
    expect((await releaseStatus(origin)).active.simulator).toBe(1);
    expect(await json(read('/api/games?source=simulation'))).toMatchObject({ items: [{ gameId: expect.any(String), status: 'running' }] });
    const historyPath = '/api/games?source=room';
    const history = await json(read(historyPath));
    writeFileSync(marker, 'operator');
    expect((await ownedRoom()).activeRoom.id).toBe(room.id);
    expect(await stateId(read('/api/single-player'))).toBe(sim);
    expect(await json(read(historyPath))).toEqual(history);
    expect(await releaseStatus(origin)).toMatchObject({ draining: true, drained: false, active: { simulator: 1 } });
    await json(simulate('game.command', { command: { type: 'forceEnd', winner: 'good', reason: '本机模拟器演练结束' } }));
    expect(await releaseStatus(origin)).toMatchObject({ draining: true, drained: true, active: { simulator: 0 } });
    session = simulationResponseSchema.parse(await json(post('/api/single-player/' + sim, { type: 'restart' }))).state!;
    const blocked = await start();
    expect(blocked.ok).toBe(false);
    expect((await json<{ items: unknown[] }>(read('/api/games?source=simulation'))).items).toHaveLength(1);
    expect(await blocked.json()).toMatchObject({ error: { code: 'game-busy' } });
    expect(await releaseStatus(origin)).toMatchObject({ drained: true, active: { ordinary: 0, simulator: 0 } });
    rmSync(marker);
    await json(start());
    expect(await releaseStatus(origin)).toMatchObject({ draining: false, active: { simulator: 1 } });
    expect(await stateId(read('/api/single-player'))).toBe(session.id);
    expect((await ownedRoom()).activeRoom.id).toBe(room.id);
    expect(await json(read(historyPath))).toEqual(history);
  } finally { await server.shutdown(); }
});
it('accepts a revision and four artifact hashes and rejects any missing or malformed hash', () => {
  const stamp = stage(), revision = 'f'.repeat(40), digest = 'a'.repeat(64);
  const build = { revision, serverSha256: digest, webSha256: digest, knowledgeSha256: digest, playerProtocol: PLAYER_TURN_PROTOCOL_VERSION, playerBundleSha256: digest };
  const boot = () => createReleaseGate({ now: () => 1000, stamp });
  writeFileSync(stamp, JSON.stringify(build));
  expect(boot().status().build).toEqual(build);
  writeFileSync(stamp, JSON.stringify({ ...build, presetsSha256: digest }));
  expect(boot).toThrow();
  for (const field of ['serverSha256', 'webSha256', 'knowledgeSha256', 'playerBundleSha256', 'playerProtocol']) {
    for (const value of [undefined, 'invalid']) {
      writeFileSync(stamp, JSON.stringify({ ...build, [field]: value }));
      expect(boot).toThrow();
    }
  }
});
