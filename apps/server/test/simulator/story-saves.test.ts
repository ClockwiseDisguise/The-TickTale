import { randomUUID } from 'node:crypto';
import { afterAll, beforeAll, expect, it } from 'vitest';
import { createPostgresStorySaveRepository } from '@ticktale/persistence';
import { createPgliteTestDatabase } from '@ticktale/persistence/testing';
import { clientRequestSchema, PROTOCOL_VERSION, simulationResponseSchema,
  type AccountProfileDto, type LiveDraft, type DrawAction, type SimulationState } from '@ticktale/protocol';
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
function start(clock = Date.now) {
  return createSinglePlayerService({
    now: clock,
    verifyOwner: async (_, password) => password === PASSWORD,
    storySaves: createPostgresStorySaveRepository(database.db),
    createRuntime: (now, progression) => createApplication(server.services, 'session', {
      ...progression, now, manualClock: true, recordGame: false,
    }),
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
const undo = (current: SimulationState, item = current.liveUndo!.at(-1)!) =>
  ({ type: 'undo' as const, step: item.step, expectedVersion: current.liveSave!.version });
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
    const draft: LiveDraft = { ...config, script: { ...config.script, roles: [...roles, 'marionette', 'lil-monsta'] },
      rolePresets: [{ seat: 1, role: 'soldier' }], reservedMinion: 'marionette' };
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
    expect(resumed.liveDraft?.reservedMinion).toBe('marionette');
    expect(resumed.actors.find(m => m.seat === 2)?.name).toBe('小满');
    const copied = state(await service.manageSave(owner, { type: 'copy', ...key(resumed) }));
    expect(copied.liveDraft).toMatchObject({ script: draft.script, rolePresets: [] });
    expect(copied.liveDraft).not.toHaveProperty('reservedMinion');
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

it('撤销伪装后换一组角色，保留交接码与改名，旧版本不能改写新信息', async () => {
  let service = start();
  try {
    let game = state(await service.manageSave(owner, { type: 'new' }));
    const seats = ['librarian', 'fortuneteller', 'monk', 'soldier', 'mayor', 'butler', 'spy', 'imp'];
    const configuration = { ...config, seatCount: seats.length,
      script: { ...config.script, roles: [...seats, 'chef', 'washerwoman', 'empath', 'drunk'] },
      rolePresets: seats.map((role, index) => ({ seat: index + 1, role })) };
    async function send(type: string, fields: object) {
      game = state(await service.operate(owner, game.id, request(game, type, fields)));
    }
    for (let i = game.snapshot.room.seatCount; i < seats.length; i++) await send('room.addSeat', {});
    await send('game.start', { configuration });
    await send('game.command', { command: { type: 'enterNight' } });
    const answer = (value: unknown) => send('decision.answer', { decisionId: game.snapshot.game!.decisions[0]!.id, answer: value });
    await answer(true);
    await answer(true);
    expect(game.snapshot.game!.decisions[0]?.type).toBe('bluffs');
    await answer(['chef', 'washerwoman', 'drunk']);
    expect(game.liveUndo!.at(-1)).toMatchObject({ label: '恶魔伪装', detail: expect.stringContaining('酒鬼') });
    const before = game;
    const masked = state(await service.operate(owner, game.id, { type: 'lock', pin: '1002' }));
    expect(masked.liveUndo).toBeUndefined();
    await expect(service.operate(owner, game.id, undo(game))).rejects.toMatchObject({ code: 'forbidden' });
    game = state(await service.operate(owner, game.id, { type: 'unlock', pin: '1002' }));
    game = state(await service.operate(owner, game.id, { type: 'rename', memberId: game.actors.find(m => m.seat === 1)!.id, name: '阿宁' }));
    await expect(service.operate(owner, game.id, { ...undo(game), step: 0 })).rejects.toMatchObject({ code: 'invalid-game' });
    const old = undo(game);
    game = state(await service.operate(owner, game.id, old));
    await expect(service.operate(owner, game.id, old)).rejects.toMatchObject({ code: 'version-conflict' });
    expect(game.livePinSet).toBe(true);
    expect(game.actors.find(m => m.seat === 1)?.name).toBe('阿宁');
    expect(game.snapshot.game!.decisions[0]?.type).toBe('bluffs');
    expect(game.snapshot.game!.id).toBe(before.snapshot.game!.id);
    await answer(['chef', 'washerwoman', 'empath']);
    await service.dispose();
    service = start();
    const restored = state(await service.mine(owner, mode));
    expect(restored.liveUndo).toEqual(game.liveUndo);
    const result = (await service.operate(owner, restored.id, { type: 'reveal', seat: 8 })).result;
    expect(JSON.stringify(result)).toContain('empath');
    expect(JSON.stringify(result)).not.toContain('drunk');
  } finally { await service.dispose(); }
}, 20000);

it('回退处决和计票后可重新投票，也能跨白天回到原夜，终局禁止撤销', async () => {
  const service = start();
  try {
    let game = state(await service.manageSave(owner, { type: 'new' }));
    async function operate(op: Parameters<typeof service.operate>[2]) {
      game = state(await service.operate(owner, game.id, op));
    }
    const host = (type: string) => operate(request(game, 'game.command', { command: { type } }));
    await operate(request(game, 'game.start', { configuration: config }));
    await host('enterNight');
    const night = game.snapshot.game!;
    await operate(request(game, 'decision.answer', { decisionId: night.decisions[0]!.id, answer: [2] }));
    const poison = game.liveUndo!.at(-1)!;
    await host('enterDay');
    await host('nominations');
    await operate({ type: 'act', seat: 1, request: request(game, 'game.command', { command: { type: 'nominate', nominee: 2 } }).request });
    await host('startVote');
    const vote = game.snapshot.game!.voting!;
    const count = (seats: number[]) => operate({ type: 'finishVote', voteId: vote.id, expectedCursor: 0,
      changes: seats.map(seat => ({ seat, votes: 1, useDeadVote: false })) });
    await count([1, 2, 3]);
    const tally = game.liveUndo!.at(-1)!;
    expect(tally).toMatchObject({ caution: 'vote', detail: expect.stringContaining('3 票') });
    await host('endNominations');
    await host('execute');
    expect(game.snapshot.game!.players[1]?.alive).toBe(false);
    const execution = game.liveUndo!.at(-1)!;
    expect(execution.caution).toBe('death');
    await host('enterNight');
    for (const target of [3, 1]) {
      await operate(request(game, 'decision.answer', { decisionId: game.snapshot.game!.decisions[0]!.id, answer: [target] }));
    }
    await host('enterDay');
    await host('nominations');
    await operate({ type: 'act', seat: 3, request: request(game, 'game.command', { command: { type: 'nominate', nominee: 4 } }).request });
    await host('startVote');
    const secondVote = game.snapshot.game!.voting!;
    await operate({ type: 'finishVote', voteId: secondVote.id, expectedCursor: 0, changes: [{ seat: 2, votes: 1, useDeadVote: true }] });
    expect(game.snapshot.game!.players[1]?.deadVoteAvailable).toBe(false);
    expect(game.liveUndo!.at(-1)?.detail).toContain('2 号 使用死票');
    await operate(undo(game));
    expect(game.snapshot.game!.voting?.id).toBe(secondVote.id);
    expect(game.snapshot.game!.players[1]?.deadVoteAvailable).toBe(true);
    await operate(undo(game, execution));
    expect(game.snapshot.game!.players[1]?.alive).toBe(true);
    expect(game.snapshot.game!.pendingExecution).toBe(2);
    await operate(undo(game, tally));
    expect(game.snapshot.game!.voting).toMatchObject({ id: vote.id, cursor: 0 });
    expect(game.snapshot.game!.nominations).toEqual([]);
    await count([1]);
    expect(game.snapshot.game!.pendingExecution).toBeNull();
    await operate(undo(game, poison));
    expect(game.snapshot.game!.players).toEqual(night.players);
    expect(game.snapshot.game!.journalHead).toBe(night.journalHead);
    expect(game.snapshot.game!.decisions[0]?.id).toBe(night.decisions[0]!.id);
    await operate(undo(game));
    expect(game.snapshot.game!.lifecycle).toBe('ready');
    expect(game.liveUndo).toEqual([]);
    await host('enterNight');
    await operate(request(game, 'decision.answer', { decisionId: night.decisions[0]!.id, answer: [3] }));
    await operate(request(game, 'game.command', { command: { type: 'forceEnd', winner: 'good', reason: '结束测试' } }));
    expect(game.liveUndo).toBeUndefined();
    await expect(operate(undo(game, poison))).rejects.toMatchObject({ code: 'invalid-game' });
  } finally { await service.dispose(); }
}, 20000);

it('restores after a spy display and an immediate public declaration without reusing an old grant', async () => {
  const time = Date.now();
  let service = start(() => time);
  try {
    let game = state(await service.manageSave(owner, { type: 'new' }));
    const roles = ['slayer', 'soldier', 'mayor', 'spy', 'imp'];
    const configuration = { ...config, script: { ...config.script, roles },
      rolePresets: roles.map((role, index) => ({ seat: index + 1, role })) };
    async function send(type: string, payload: object, seat?: number, recordBluff?: true) {
      const op = request(game, type, payload);
      game = state(await service.operate(owner, game.id, seat
        ? { type: 'act', seat, request: op.request, expectedVersion: op.expectedVersion, recordBluff } : op));
    }
    await send('game.start', { configuration });
    await send('game.command', { command: { type: 'enterNight' } });
    await send('decision.answer', { decisionId: game.snapshot.game!.decisions[0]!.id, answer: { confirmed: true } });
    const grantId = game.snapshot.game!.grimoire!.id!;
    await send('grimoire.open', { grantId }, 4);
    await send('grimoire.finish', { grantId });
    await send('game.command', { command: { type: 'enterDay' } });
    const beforeBluff = game.liveUndo!.length;
    await send('game.command', { command: { type: 'publicClaim', claim: { type: 'slayer', target: 5, intentId: 'bluff' } } }, 2, true);
    expect(game.snapshot.game!.pendingDeclarationReview).toBeUndefined();
    expect(game.snapshot.game!.declarationPresentation).toMatchObject({ id: 'bluff', stage: 'revealed', resultText: '没有发生任何事' });
    expect(game.liveUndo).toHaveLength(beforeBluff + 1);
    // A mistaken shortcut must never approve a real ability, even with the same claim type.
    await send('game.command', { command: { type: 'publicClaim', claim: { type: 'slayer', target: 3, intentId: 'day-one' } } }, 1, true);
    const { id, day, actor } = game.snapshot.game!.pendingDeclarationReview!;
    await send('game.command', { command: { type: 'reviewDeclaration', id, actor, day, allow: true } });
    expect(game.snapshot.game!.declarationPresentation).toMatchObject({ id, stage: 'revealed' });
    await send('game.command', { command: { type: 'nominations' } });
    await service.dispose();
    service = start(() => time);
    const restored = state(await service.mine(owner, mode));
    expect(restored.snapshot.game?.dayStage).toBe('nominations');
    expect(restored.snapshot.game?.grimoire).toBeUndefined();
    const chat = state(await service.operate(owner, restored.id, undo(restored)));
    expect(chat.snapshot.game?.dayStage).toBe('chat');
    expect(chat.snapshot.game?.pendingDeclaration).toBeFalsy();
    const review = state(await service.operate(owner, chat.id, undo(chat)));
    expect(review.snapshot.game?.pendingDeclarationReview?.actor).toBe(1);
    const display = state(await service.operate(owner, review.id, undo(review, review.liveUndo!.find(item => item.label.includes('结束魔典'))!)));
    expect(display.snapshot.game?.grimoire?.state).toBe('ready');
    expect(display.snapshot.game?.grimoire?.id).not.toBe(grantId);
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

it('从大厅恢复赏金猎人旧局时保留发牌阵营和首夜进度，新局仍拒绝旧预设', async () => {
  const repository = createPostgresStorySaveRepository(database.db);
  let service = start();
  try {
    const fresh = state(await service.manageSave(owner, { type: 'new' }));
    const hunter = { seat: 1, role: 'bountyhunter' };
    const configuration = { ...config, script: { ...config.script, roles: ['bountyhunter', ...roles.slice(1)] },
      rolePresets: [hunter, ...config.rolePresets.slice(1)] };
    const legacy = { ...configuration, rolePresets: [{ ...hunter, choices: { evilTownsfolk: '2' } }, ...config.rolePresets.slice(1)] };
    await expect(service.operate(owner, fresh.id, request(fresh, 'game.start', { configuration: legacy })))
      .rejects.toMatchObject({ code: 'invalid-game-setup' });
    const dealt = state(await service.operate(owner, fresh.id, request(fresh, 'game.start', { configuration })));
    const night = state(await service.operate(owner, fresh.id, request(dealt, 'game.command', { command: { type: 'enterNight' } })));
    expect(night.snapshot.game!.players[1]?.alignment).toBe('good');
    expect(night.snapshot.game!.decisions[0]?.kind).toBe('storyteller');
    await service.dispose();

    // 旧版本在发牌时已选好邪恶镇民，首夜的第一道问题应交给投毒者。
    const row = (await repository.list(owner.id, 1))[0]!;
    const data = row.data as { steps: { operation: { request: { payload: { configuration: typeof legacy } } } }[] };
    data.steps[0]!.operation.request.payload.configuration = legacy;
    const saved = { ...row, data, version: row.version + 1, updatedAt: row.updatedAt + 1 };
    expect(await repository.put(owner.id, saved, row.version)).toBe('saved');
    service = start();
    const resumed = state(await service.create(owner, { mode }));
    expect(resumed.liveSave?.id).toBe(fresh.liveSave!.id);
    expect(resumed.snapshot.game!.players.map(player => player.alignment)).toEqual(['good', 'evil', 'good', 'evil', 'evil']);
    const decision = resumed.snapshot.game!.decisions[0]!;
    expect(decision.ownerSeat).toBe(4);
    const answered = state(await service.operate(owner, resumed.id, request(resumed, 'decision.answer', { decisionId: decision.id, answer: [3] })));
    await service.dispose();
    service = start();
    const reopened = state(await service.create(owner, { mode }));
    expect(reopened.snapshot.game!.players).toEqual(answered.snapshot.game!.players);
    expect(reopened.snapshot.game!.players[2]?.poisoned).toBe(true);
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

it('传阅时只给当前座位牌面，跨进程恢复后可重选堤丰两侧人数，同桌重开仅保留座次和剧本', async () => {
  let service = start();
  let current = state(await service.manageSave(owner, {type:'new'}));
  async function draw(action: DrawAction) {
    const reply = await service.operate(owner, current.id, {type:'draw', action,
      expectedVersion:current.liveSave?.version ?? current.liveDraw!.version});
    current = state(reply);
    return reply.result;
  }
  async function resume() {
    await service.dispose();
    service = start();
    current = state(await service.mine(owner, mode));
  }
  try {
    const roles = ['empath','soldier','slayer','mayor','ravenkeeper','balloonist','fortuneteller','king',
      'poisoner','boomdandy','eviltwin','marionette'];
    const extras = ['choirboy','saint','recluse','villageidiot'];
    const cards = [...roles.map(role=>({role})), {role:'lordoftyphon',choices:{spare:extras[0]!,spare1:extras[1]!,spare2:extras[2]!,spare3:extras[3]!}}];
    current = state(await service.operate(owner,current.id,request(current,'room.setSeatCount',{seatCount:13})));
    const draft = {...config,seatCount:13,rolePresets:[],script:{...config.script,roles:[...roles,...extras,'lordoftyphon']}};
    current = state(await service.operate(owner,current.id,{type:'prepare',draft}));
    await draw({kind:'begin',cards,mode:{}});
    expect(current.liveLocked).toBe(true);
    expect(current.liveDraft).toBeUndefined();
    expect(current.liveDraw?.review).toBeUndefined();
    expect(current.snapshot.setup.script).toBeNull();
    expect(current.actors).toHaveLength(1);
    const card = await draw({kind:'pick',seat:1,index:3,name:'小满'});
    expect(card).toMatchObject({picked:true,name:'小满',role:expect.any(String)});
    await expect(draw({kind:'face',seat:2})).rejects.toMatchObject({status:400});
    await expect(service.operate(owner,current.id,{type:'reveal',seat:1})).rejects.toMatchObject({status:403});
    await resume();
    expect(current.liveLocked).toBe(true);
    expect(await draw({kind:'turn'})).not.toHaveProperty('role');
    expect(await draw({kind:'face',seat:1})).toEqual(card);
    await draw({kind:'hide',seat:1});
    await expect(draw({kind:'face',seat:1})).rejects.toMatchObject({status:400});
    await draw({kind:'return'});
    const review=current.liveDraw!.review!;
    expect(review.options).toHaveLength(36);
    expect(new Set(review.options.map(o=>o.left))).toEqual(new Set([1,2,3]));
    for(const plan of review.options){
      const seats=plan.assignments.map(p=>p.seat);
      seats.splice(plan.left!,0,review.demon.seat);
      expect(seats.slice(1)).toEqual(seats.slice(0,-1).map(n=>n%13+1));
      expect(Math.abs(seats.indexOf(plan.assignments.find(p=>p.role==='marionette')!.seat)-plan.left!)).toBe(1);
    }
    await resume();
    const plan=review.options.find(o=>o.left===3)!;
    await draw({kind:'confirm',choice:plan.key});
    for(const person of plan.assignments) expect(current.snapshot.game!.players.find(p=>p.seat===person.seat)?.role).toBe(person.role);
    await draw({kind:'informed',count:1});
    await resume();
    expect(current.liveDraw?.informed).toHaveLength(1);
    await draw({kind:'rewind'});
    expect(current.liveDraw?.review).toEqual(review);
    expect(current.snapshot.game).toBeNull();
    await draw({kind:'confirm',choice:review.options.find(o=>o.left===1)!.key});
    current=state(await service.operate(owner,current.id,{type:'restart',keepTable:true}));
    expect(current.liveDraft).toMatchObject({rolePresets:[],script:draft.script});
    expect(current.liveDraw).toBeUndefined();
    expect(current.actors.find(p=>p.seat===1)?.name).toBe('小满');
  } finally { await service.dispose(); }
},30000);
