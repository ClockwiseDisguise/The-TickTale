import { randomUUID } from 'node:crypto';
import { afterAll, beforeAll, expect, it } from 'vitest';
import { createPostgresStorySaveRepository } from '@ticktale/persistence';
import { createPgliteTestDatabase } from '@ticktale/persistence/testing';
import { clientRequestSchema, PROTOCOL_VERSION, simulationResponseSchema,
  type AccountProfileDto, type LiveDraft, type SimulationState } from '@ticktale/protocol';
import { createApplication } from '../../src/application/create-application.js';
import { createSinglePlayerService } from '../../src/application/simulator/single-player.js';
import { captchaInput, createTestServer, PASSWORD } from '../support/server-fixture.js';

const owner: AccountProfileDto = {
  id: 'alice', username: 'alice', displayName: 'Alice', email: 'alice@example.com',
  avatar: null, avatarFrameId: null, bubbleThemeId: null, cardBackId: null,
  createdAt: 1, recordsVisibility: 'private', tutorialSeen: true, role: 'user',
};
const mode = 'live-storytelling';
const roles = ['slayer', 'soldier', 'mayor', 'poisoner', 'imp'];
const config = {
  seatCount: 5, script: { id: 'test', name: '周末桌', roles, minPlayers: 5, maxPlayers: 15 },
  times: { night: 15, chat: 60, nomination: 10, debate: 15, vote: 5 },
  rolePresets: roles.map((role, index) => ({ seat: index + 1, role })),
};
let server: Awaited<ReturnType<typeof createTestServer>>;
let database: Awaited<ReturnType<typeof createPgliteTestDatabase>>;
function start(clock = Date.now, active?: { tick?: () => void | Promise<void> }) {
  return createSinglePlayerService({
    now: clock,
    verifyOwner: async (_, password) => password === PASSWORD,
    storySaves: createPostgresStorySaveRepository(database.db),
    createRuntime: (now, progression) => {
      const runtime = createApplication(server.services, 'session', {
        ...progression, now, manualClock: true, recordGame: false,
      });
      if (active) active.tick = runtime.tick;
      return runtime;
    },
  });
}
beforeAll(async () => {
  server = await createTestServer();
  database = await createPgliteTestDatabase();
  await database.client.exec(`INSERT INTO accounts (id, username, email, display_name, password_hash, status, created_at)
    VALUES ('alice', 'alice', 'alice@example.com', 'Alice', 'test', 'active', 1000)`);
}, 30000);
afterAll(async () => { await server?.shutdown(); await database?.client.close(); });
const state = (result: unknown) => simulationResponseSchema.parse(result).state!;
const key = (current: SimulationState) => ({ id: current.liveSave!.id, version: current.liveSave!.version });
function request(current: SimulationState, type: string, fields: object) {
  return { type: 'request' as const, actorId: owner.id, expectedVersion: current.liveSave!.version,
    request: clientRequestSchema.parse({ version: PROTOCOL_VERSION, kind: 'request', requestId: randomUUID(),
      type, payload: { roomId: current.snapshot.room.id, ...fields } }) };
}

it('restores seats, presets and independent copies after a cold start and rejects stale editors', async () => {
  let service = start();
  try {
    const first = state(await service.create(owner, { mode }));
    const memberId = first.actors.find(m => m.seat === 1)!.id;
    const draft: LiveDraft = { ...config, rolePresets: [{ seat: 1, role: 'soldier' }] };
    const edited = state(await service.operate(owner, first.id, { type: 'prepare', draft, expectedVersion: 1 }));
    expect(edited.liveSave?.name).toBe('周末桌');
    await expect(service.operate(owner, first.id, { type: 'prepare', draft, expectedVersion: 1 }))
      .rejects.toMatchObject({ status: 409, code: 'version-conflict' });
    const named = state(await service.operate(owner, first.id, { type: 'rename', memberId, name: '小满' }));
    const swapped = state(await service.operate(owner, first.id, request(named, 'room.assignSeat', { targetId: memberId, seat: 2 })));
    const original = state(await service.manageSave(owner, { type: 'rename', ...key(swapped), name: '第一桌' }));
    await service.dispose();
    service = start();
    const resumed = state(await service.mine(owner, mode));
    expect(resumed.liveSave).toEqual(original.liveSave);
    expect(resumed.liveDraft?.rolePresets).toEqual([{ seat: 2, role: 'soldier' }]);
    expect(resumed.actors.find(m => m.seat === 2)?.name).toBe('小满');
    const copied = state(await service.manageSave(owner, { type: 'copy', ...key(resumed) }));
    expect(copied.liveDraft).toMatchObject({ script: config.script, rolePresets: [] });
    expect(copied.actors.find(m => m.seat === 2)?.name).toBe('小满');
    expect(copied.liveSave!.id).not.toBe(resumed.liveSave!.id);
    expect((await service.manageSave(owner, { type: 'open', ...key(resumed) })).state?.liveDraft).toEqual(resumed.liveDraft);
    await service.manageSave(owner, { type: 'delete', ...key(copied) });
    expect((await service.listSaves(owner)).map(row => row.name)).toEqual(['第一桌']);
    await expect(service.manageSave({ ...owner, id: 'bob' }, { type: 'open', ...key(original) })).rejects.toMatchObject({ status: 404 });
  } finally { await service.dispose(); }
}, 20000);

it('keeps a locked game private through restart and resumes a confirmed night action without redealing', async () => {
  let service = start();
  try {
    const fresh = state(await service.manageSave(owner, { type: 'new' }));
    const dealt = state(await service.operate(owner, fresh.id, request(fresh, 'game.start', { configuration: config })));
    const night = state(await service.operate(owner, fresh.id, request(dealt, 'game.command', { command: { type: 'enterNight' } })));
    const decisionId = night.snapshot.game!.decisions[0]!.id;
    const answered = state(await service.operate(owner, fresh.id, request(night, 'decision.answer', { decisionId, answer: [2] })));
    expect(answered.snapshot.game!.players[1]?.poisoned).toBe(true);
    await service.operate(owner, fresh.id, { type: 'lock', pin: '9021' });
    await service.dispose();
    service = start();
    await expect(service.listSaves(owner)).rejects.toMatchObject({ status: 403 });
    const masked = state(await service.mine(owner, mode));
    expect(masked.liveLocked).toBe(true);
    expect(masked.livePinSet).toBe(false);
    expect(masked.liveSave).toBeUndefined();
    expect(masked.snapshot.game).toBeNull();
    const restored = state(await service.operate(owner, masked.id, { type: 'unlock', password: PASSWORD }));
    expect(restored.snapshot.game!.players).toEqual(answered.snapshot.game!.players);
    expect(restored.snapshot.game!.decisions).toEqual([]);
    const day = state(await service.operate(owner, masked.id, request(restored, 'game.command', { command: { type: 'enterDay' } })));
    expect(day.snapshot.game!.phase).toBe('day');
    const copy = state(await service.manageSave(owner, { type: 'copy', ...key(day) }));
    expect(copy.snapshot.game).toBeNull();
    expect(copy.liveDraft).toMatchObject({ script: config.script, rolePresets: [] });
  } finally { await service.dispose(); }
}, 20000);

it('restores after a spy display and a timed public declaration without reusing an old grant', async () => {
  let time = Date.now();
  const active: { tick?: () => void | Promise<void> } = {};
  let service = start(() => time, active);
  try {
    let game = state(await service.manageSave(owner, { type: 'new' }));
    const roles = ['slayer', 'soldier', 'mayor', 'spy', 'imp'];
    const configuration = { ...config, script: { ...config.script, roles },
      rolePresets: roles.map((role, index) => ({ seat: index + 1, role })) };
    async function send(type: string, payload: object, seat?: number) {
      const op = request(game, type, payload);
      game = state(await service.operate(owner, game.id, seat
        ? { type: 'act', seat, request: op.request, expectedVersion: op.expectedVersion } : op));
    }
    await send('game.start', { configuration });
    await send('game.command', { command: { type: 'enterNight' } });
    await send('decision.answer', { decisionId: game.snapshot.game!.decisions[0]!.id, answer: { confirmed: true } });
    const grantId = game.snapshot.game!.grimoire!.id!;
    await send('grimoire.open', { grantId }, 4);
    await send('grimoire.finish', { grantId });
    await send('game.command', { command: { type: 'enterDay' } });
    await send('game.command', { command: { type: 'publicClaim', claim: { type: 'slayer', target: 3, intentId: 'day-one' } } }, 1);
    const { id, day, actor } = game.snapshot.game!.pendingDeclarationReview!;
    await send('game.command', { command: { type: 'reviewDeclaration', id, actor, day, allow: true } });
    time += 4000;
    await active.tick!();
    await new Promise<void>(resolve => setImmediate(resolve));
    await send('game.command', { command: { type: 'nominations' } });
    await service.dispose();
    service = start(() => time);
    const restored = state(await service.mine(owner, mode));
    expect(restored.snapshot.game?.dayStage).toBe('nominations');
    expect(restored.snapshot.game?.grimoire).toBeUndefined();
  } finally { await service.dispose(); }
}, 20000);

it('serves authenticated save summaries without private data and switches through the title API', async () => {
  await new Promise<void>(resolve => server.listen(0, '127.0.0.1', resolve));
  const address = server.address();
  if (!address || typeof address === 'string') throw new Error('test server unavailable');
  const origin = `http://127.0.0.1:${address.port}`;
  const url = origin + '/api/single-player/saves';
  expect((await fetch(url)).status).toBe(401);
  const logged = await fetch(origin + '/api/auth/login', {
    method: 'POST', headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ username: 'traveler', password: PASSWORD, ...captchaInput(server) }),
  });
  const headers = { Cookie: logged.headers.get('set-cookie')!.split(';')[0]!, 'Content-Type': 'application/json', Origin: origin };
  const created = state(await (await fetch(url, { method: 'POST', headers, body: JSON.stringify({ type: 'new' }) })).json());
  expect(await (await fetch(url, { headers })).json()).toEqual({ items: [created.liveSave] });
  const stale = await fetch(url, { method: 'POST', headers, body: JSON.stringify({ type: 'delete', ...key(created), version: 99 }) });
  expect(stale.status).toBe(409);
});

it('stores operations without the wire protocol version and replays them after restart', async () => {
  const repository = createPostgresStorySaveRepository(database.db);
  let service = start();
  try {
    let game = state(await service.manageSave(owner, { type: 'new' }));
    game = state(await service.operate(owner, game.id, request(game, 'game.start', { configuration: config })));
    await service.dispose();
    const row = (await repository.list(owner.id)).find(item => item.id === game.liveSave!.id)!;
    const stored = structuredClone(row.data) as { format: number; steps: { operation: { request?: { version?: number } } }[] };
    expect(stored.format).toBe(2);
    expect(stored.steps.some(step => step.operation.request)).toBe(true);
    expect(stored.steps.every(step => step.operation.request?.version === undefined)).toBe(true);
    service = start();
    const reopened = state(await service.manageSave(owner, { type: 'open', id: row.id, version: row.version }));
    expect(reopened.snapshot.game?.phase).toBe(game.snapshot.game?.phase);
    expect(reopened.snapshot.game?.players).toEqual(game.snapshot.game?.players);
  } finally { await service.dispose(); }
}, 20000);

it('rejects a save whose replayed operation no longer matches the schema as invalid-game', async () => {
  const repository = createPostgresStorySaveRepository(database.db);
  let service = start();
  try {
    let game = state(await service.manageSave(owner, { type: 'new' }));
    game = state(await service.operate(owner, game.id, request(game, 'game.start', { configuration: config })));
    await service.dispose();
    const row = (await repository.list(owner.id)).find(item => item.id === game.liveSave!.id)!;
    const data = structuredClone(row.data) as { steps: { operation: unknown }[] };
    data.steps[0]!.operation = { type: 'request' };
    expect(await repository.put(owner.id, { ...row, data, version: row.version + 1, updatedAt: row.updatedAt + 1 }, row.version)).toBe('saved');
    service = start();
    await expect(service.manageSave(owner, { type: 'open', id: row.id, version: row.version + 1 }))
      .rejects.toMatchObject({ status: 409, code: 'invalid-game' });
  } finally { await service.dispose(); }
}, 20000);
