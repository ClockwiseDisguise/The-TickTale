import { createMemoryRecordRepositories } from '../../src/infrastructure/record-repositories.js';
import { afterEach, describe, expect, it, vi } from 'vitest';
import {
  PROTOCOL_VERSION, clientRequestSchema, simulationResponseSchema,
  type AccountProfileDto, type ClientRequest, type SimulationResponse,
} from '@ticktale/protocol';
import {
  createInMemoryAdmissionPluginStateRepository,
  createInMemoryAccountRepository, createInMemoryAiPresetRepository, createInMemoryAiSettingsRepository,
  createInMemoryAvatarFrameRepository, createInMemoryBubbleThemeRepository, createInMemoryCardBackRepository,
  createInMemoryCustomScriptRepository,
  createInMemoryFriendRepository, createInMemoryInvitationCodeRepository,
  createInMemorySessionStore,
} from '@ticktale/persistence';
import { createApplication, type ApplicationOptions } from '../../src/application/create-application.js';
import { createOfficialRegistry } from '@ticktale/characters';
import type { AccountId, GameId, RoleId, RoomId } from '@ticktale/core';
import { createAccountServices } from '../../src/application/accounts/services.js';
import { createSinglePlayerService } from '../../src/application/simulator/single-player.js';

const owner: AccountProfileDto = {
  id: 'owner', username: 'owner', displayName: 'Owner', email: 'owner@test.invalid', avatar: null, avatarFrameId: null, bubbleThemeId: null, cardBackId: null,
  createdAt: 1, recordsVisibility: 'private', tutorialSeen: true, role: 'user',
};
const other: AccountProfileDto = { ...owner, id: 'other', username: 'other' };
const cleanup: (() => void)[] = [];
afterEach(() => { for (const dispose of cleanup.splice(0)) dispose(); vi.useRealTimers(); });

function fixture(options: ApplicationOptions = {}, liveNow?: () => number) {
  const services = createAccountServices(
    createInMemoryAccountRepository(), createInMemoryFriendRepository(), createMemoryRecordRepositories(),
    createInMemoryInvitationCodeRepository(), createInMemorySessionStore(),
    { sessionTtlMs: 60_000, admissionPluginStateRepository: createInMemoryAdmissionPluginStateRepository(), aiSettingsRepository: createInMemoryAiSettingsRepository(), aiPresetRepository: createInMemoryAiPresetRepository(), avatarFrameRepository: createInMemoryAvatarFrameRepository(), bubbleThemeRepository: createInMemoryBubbleThemeRepository(), cardBackRepository: createInMemoryCardBackRepository(), customScriptRepository: createInMemoryCustomScriptRepository() },
  );
  const service = createSinglePlayerService({ now: liveNow, createRuntime: (now, progression) => createApplication(services, 'session', { ...options, ...progression, now, manualClock: !liveNow, recordGame: false }) });
  cleanup.push(() => service.dispose());
  return Object.assign(service, { stats: services.gameStats, archive: services.gameArchive });
}

function state(response: SimulationResponse) {
  simulationResponseSchema.parse(response);
  expect(response.state).not.toBeNull();
  return response.state!;
}
function request(type: ClientRequest['type'], payload: unknown): ClientRequest {
  return clientRequestSchema.parse({ version: PROTOCOL_VERSION, kind: 'request', requestId: crypto.randomUUID(), type, payload });
}
const roles = ['slayer', 'soldier', 'mayor', 'poisoner', 'imp'];
async function prepare(service: ReturnType<typeof fixture>, assignment = roles) {
  const sim = state(await service.create(owner));
  const roomId = sim.snapshot.room.id;
  const run = (actorId: string, type: ClientRequest['type'], payload: Record<string, unknown> = {}) =>
    service.operate(owner, sim.id, { type: 'request', actorId, request: request(type, { roomId, ...payload }) });
  const configured = await run(sim.hostId, 'game.start', { configuration: {
    seatCount: 5, script: { id: 'single-test', name: 'Test script', roles: [...assignment, 'chef', 'empath', 'washerwoman'], minPlayers: 5, maxPlayers: 20 },
    times: { night: 15, chat: 60, nomination: 10, debate: 15, vote: 5 },
    rolePresets: assignment.map((role, index) => ({ seat: index + 1, role })),
  } });
  return { sim: state(configured), run };
}

describe('single player runtime', () => {
  it('orders a fast-forwarded simulation by host time and preserves the chat clock through finish', async () => {
    let wallNow = 1_000_000;
    const service = fixture({}, () => wallNow);
    const lobby = state(await service.create(owner));
    await service.operate(owner, lobby.id, { type: 'advance', seconds: 10 });
    const { sim, run } = await prepare(service);
    const id = sim.snapshot.game!.id as GameId;
    const admin = { kind: 'admin' } as const;
    wallNow += 100;
    await run(sim.hostId, 'chat.send', { channel: 'public', body: 'simulation time' });
    // A later formal game starts while the simulator is ten game seconds ahead.
    const formalId = 'later-room-game' as GameId;
    await service.archive.start({ gameId: formalId, roomId: '123456' as RoomId, title: 'Formal', source: 'room',
      roster: 'human', storytellerType: 'human', startedAt: wallNow, participants: [] });
    wallNow += 100;
    await run(sim.hostId, 'game.command', { command: { type: 'forceEnd', winner: 'good', reason: 'Simulation finished' } });
    await expect.poll(async () => (await service.archive.detail(admin, id))?.status).toBe('finished');
    expect(await service.archive.detail(admin, id)).toMatchObject({ startedAt: 1_000_000, endedAt: 1_000_200 });
    expect((await service.archive.list(admin, { limit: 2 })).items.map(game => game.gameId)).toEqual([formalId, id]);
    expect((await service.archive.events(admin, id, { limit: 200 }))?.items.map(row => row.payload)).toContainEqual(
      expect.objectContaining({ kind: 'chat', entry: expect.objectContaining({ at: 1_010_100, body: 'simulation time' }) }));
  });
  it('resumes one isolated room with five occupied virtual seats under concurrent creation', async () => {
    const service = fixture();
    expect(await service.mine(owner)).toEqual({ state: null });
    const [first, concurrent] = await Promise.all([service.create(owner), service.create(owner)]);
    const sim = state(first);
    expect(state(concurrent).id).toBe(sim.id);
    expect(sim.actors).toHaveLength(6);
    expect(sim.actors.filter(actor => actor.seat !== null).map(actor => actor.seat)).toEqual([1, 2, 3, 4, 5]);
    expect(sim.actors.find(actor => actor.id === sim.hostId)).toMatchObject({ storyteller: true, seat: null });
    expect(sim.hostId).toBe(owner.id);
    expect(sim.actors.filter(actor => actor.seat !== null).every(actor => actor.id !== owner.id)).toBe(true);
    expect(sim.snapshot.room.members).toHaveLength(6);
    expect(sim.snapshot.setup.script).toBeNull();
    expect(state(await service.mine(owner)).id).toBe(sim.id);
    expect(state(await service.create(other)).id).not.toBe(sim.id);
  });

  it('checks owner, actor and room bindings before forwarding original requests', async () => {
    const service = fixture();
    const sim = state(await service.create(owner));
    const rival = state(await service.create(other));
    await expect(service.operate(other, sim.id, { type: 'snapshot' })).rejects.toMatchObject({ status: 403 });
    await expect(service.operate(owner, sim.id, { type: 'snapshot', actorId: rival.hostId })).rejects.toMatchObject({ status: 403 });
    await expect(service.operate(owner, sim.id, { type: 'request', actorId: rival.hostId,
      request: request('room.addSeat', { roomId: sim.snapshot.room.id }) })).rejects.toMatchObject({ status: 403 });
    await expect(service.operate(owner, sim.id, { type: 'request', actorId: sim.hostId,
      request: request('room.get', { roomId: '000000' }) })).rejects.toMatchObject({ status: 403 });
    for (const type of ['room.list', 'room.mine'] as const) {
      await expect(service.operate(owner, sim.id, { type: 'request', actorId: sim.hostId, request: request(type, {}) })).rejects.toMatchObject({ status: 403 });
    }
    await expect(service.operate(owner, sim.id, { type: 'request', actorId: sim.hostId,
      request: request('room.setKey', { roomId: sim.snapshot.room.id, roomKey: 'Next-27' }) })).rejects.toMatchObject({ status: 403 });
    await expect(service.operate(owner, sim.id, { type: 'request', actorId: sim.hostId,
      request: request('room.assignSeat', { roomId: sim.snapshot.room.id, targetId: rival.hostId, seat: 1 }) })).rejects.toMatchObject({ status: 403 });
    const player = sim.actors.find(actor => actor.seat === 1)!;
    await expect(service.operate(owner, sim.id, { type: 'request', actorId: player.id,
      request: request('room.addSeat', { roomId: sim.snapshot.room.id }) })).rejects.toMatchObject({ code: 'forbidden' });
    const view = state(await service.operate(owner, sim.id, { type: 'snapshot', actorId: player.id }));
    expect(view.snapshot).not.toHaveProperty('configuration');
    expect(state(await service.mine(owner)).snapshot.configuration).toBeDefined();
    await expect(service.mine(undefined as unknown as AccountProfileDto)).rejects.toMatchObject({ status: 401 });
    await expect(service.operate(owner, sim.id, { type: 'request', actorId: sim.hostId,
      request: { ...request('room.addSeat', { roomId: sim.snapshot.room.id }), actorId: rival.hostId } } as never)).rejects.toMatchObject({ status: 400 });
  });

  it('fills only newly created stable seats and keeps voluntary standing empty', async () => {
    const service = fixture();
    let sim = state(await service.create(owner));
    const first = sim.actors.find(actor => actor.seat === 1)!;
    const roomId = sim.snapshot.room.id;
    sim = state(await service.operate(owner, sim.id, { type: 'request', actorId: first.id, request: request('room.stand', { roomId }) }));
    expect(sim.actors.some(actor => actor.seat === 1)).toBe(false);
    expect(state(await service.mine(owner)).actors).toHaveLength(6);
    sim = state(await service.operate(owner, sim.id, { type: 'request', actorId: sim.hostId, request: request('room.addSeat', { roomId }) }));
    expect(sim.actors.find(actor => actor.seat === 6)).toBeDefined();
    expect(sim.actors.some(actor => actor.seat === 1)).toBe(false);
    expect(sim.actors).toHaveLength(7);
    const formerSecond = sim.actors.find(actor => actor.seat === 2)!;
    const oldSeatIds = sim.snapshot.room.seatIds!;
    sim = state(await service.operate(owner, sim.id, { type: 'request', actorId: sim.hostId, request: request('room.removeSeat', { roomId, seat: 2 }) }));
    expect(sim.snapshot.room.seatIds).toEqual([oldSeatIds[0], ...oldSeatIds.slice(2)]);
    expect(sim.actors.find(actor => actor.id === formerSecond.id)?.seat).toBeNull();
    sim = state(await service.operate(owner, sim.id, { type: 'request', actorId: sim.hostId, request: request('room.addSeat', { roomId }) }));
    expect(sim.actors.some(actor => actor.seat === 6)).toBe(true);
    expect(sim.actors).toHaveLength(7);
    expect(sim.actors.some(actor => actor.seat === 1)).toBe(false);
    const recycled = sim.actors.find(actor => actor.seat === 6)!;
    sim = state(await service.operate(owner, sim.id, { type: 'request', actorId: sim.hostId, request: request('room.removeSeat', { roomId, seat: 6 }) }));
    sim = state(await service.operate(owner, sim.id, { type: 'request', actorId: recycled.id, request: request('room.sit', { roomId, seat: 1 }) }));
    sim = state(await service.operate(owner, sim.id, { type: 'request', actorId: recycled.id, request: request('room.stand', { roomId }) }));
    sim = state(await service.operate(owner, sim.id, { type: 'request', actorId: sim.hostId, request: request('room.addSeat', { roomId }) }));
    expect(sim.actors.find(actor => actor.id === recycled.id)?.seat).toBeNull();
    expect(sim.actors).toHaveLength(8);
  });

  it('serializes clock advances, keeps wall time frozen and invalidates replaced simulation ids', async () => {
    const service = fixture();
    const sim = state(await service.create(owner));
    const player = sim.actors.find(actor => actor.seat === 1)!;
    const [one, two] = await Promise.all([
      service.operate(owner, sim.id, { type: 'advance', seconds: 5, actorId: player.id }),
      service.operate(owner, sim.id, { type: 'advance', seconds: 10 }),
    ]);
    expect(state(one).clockNow).toBe(sim.clockNow + 5000);
    expect(state(one).snapshot).not.toHaveProperty('configuration');
    expect(state(two).clockNow).toBe(sim.clockNow + 15_000);
    expect(state(await service.mine(owner)).clockNow).toBe(sim.clockNow + 15_000);
    await expect(service.operate(owner, sim.id, { type: 'advance', seconds: 601 })).rejects.toBeTruthy();
    const replacement = state(await service.operate(owner, sim.id, { type: 'restart' }));
    expect(replacement.id).not.toBe(sim.id);
    expect(replacement.hostId).toBe(owner.id);
    expect(replacement.actors.filter(actor => actor.seat !== null).every(actor => !sim.actors.some(old => old.id === actor.id))).toBe(true);
    await expect(service.operate(owner, sim.id, { type: 'snapshot' })).rejects.toMatchObject({ status: 404 });
    expect(state(await service.mine(owner)).id).toBe(replacement.id);
    service.dispose();
    await expect(service.create(owner)).rejects.toMatchObject({ status: 503 });
  });

  it('keeps a live simulation on the current stage until its progress task is clicked', async () => {
    vi.useFakeTimers({ toFake: ['setInterval', 'clearInterval'] });
    let wallNow = 1_000_000;
    const service = fixture({}, () => wallNow);
    const { sim: initial, run } = await prepare(service, ['slayer', 'soldier', 'mayor', 'scarlet-woman', 'imp']);
    let sim = state(await run(initial.hostId, 'game.command', { command: { type: 'enterNight' } }));
    for (let step = 0; step < 8 && sim.snapshot.game?.decisions.length; step++) {
      const decision = sim.snapshot.game.decisions[0]!;
      sim = state(await run(sim.hostId, 'decision.answer', { decisionId: decision.id,
        answer: decision.type === 'bluffs' ? decision.roles.slice(0, 3) : true }));
    }
    sim = state(await run(sim.hostId, 'game.command', { command: { type: 'enterDay' } }));
    expect(sim.snapshot.game?.dayStage).toBe('chat');
    expect(sim.snapshot.game?.manualProgression).toBe(true);
    expect(sim.snapshot.game?.phaseDeadline).toBeUndefined();
    wallNow += 59_000;
    await vi.advanceTimersByTimeAsync(250);
    const tabs = await Promise.all([service.mine(owner), service.mine(owner)]);
    for (const tab of tabs) {
      expect(state(tab).clockNow).toBe(1_059_000);
      expect(state(tab).snapshot.game?.dayStage).toBe('chat');
    }
    wallNow += 1000;
    await vi.advanceTimersByTimeAsync(250);
    sim = state(await service.mine(owner));
    expect(sim.clockNow).toBe(1_060_000);
    expect(sim.snapshot.game?.dayStage).toBe('chat');
    const task = sim.tasks.find(task => task.action === 'progress')!;
    expect(task).toMatchObject({ actorId: sim.hostId, label: expect.stringContaining('进入提名') });
    sim = state(await service.operate(owner, sim.id, { type: 'progress', taskId: task.id }));
    expect(sim.snapshot.game?.dayStage).toBe('nominations');
    await expect(service.operate(owner, sim.id, { type: 'progress', taskId: task.id })).rejects.toMatchObject({ code: 'invalid-game' });
  });

  it('keeps player decisions and every voting seat under manual control as time advances', async () => {
    const service = fixture();
    const prepared = await prepare(service);
    let sim = prepared.sim;
    const { run } = prepared;
    await expect.poll(async () => state(await service.mine(owner)).snapshot.game?.lifecycle).toBe('ready');
    const player = sim.actors.find(actor => actor.seat === 1)!;
    const privateView = state(await service.operate(owner, sim.id, { type: 'snapshot', actorId: player.id }));
    expect(privateView.snapshot.game?.self).toMatchObject({ seat: 1, role: 'slayer' });
    expect(privateView.snapshot.game?.players.every(candidate => candidate.role === undefined)).toBe(true);
    sim = state(await run(sim.hostId, 'game.command', { command: { type: 'enterNight' } }));
    for (let step = 0; step < 12; step++) {
      await expect.poll(async () => {
        sim = state(await service.mine(owner));
        return sim.snapshot.game?.decisions.length || (sim.snapshot.game?.busy === false ? 'done' : 0);
      }).toBeTruthy();
      const decision = sim.snapshot.game?.decisions[0];
      if (!decision) break;
      const responsible = decision.ownerSeat === undefined ? sim.hostId : sim.actors.find(candidate => candidate.seat === decision.ownerSeat)!.id;
      expect(sim.tasks.find(task => task.id === decision.id)).toMatchObject({ actorId: responsible });
      if (decision.ownerSeat !== undefined) {
        expect(decision.canAnswer).toBe(false);
        await expect(run(sim.hostId, 'decision.answer', { decisionId: decision.id, answer: [2] })).rejects.toMatchObject({ code: 'forbidden' });
        await expect(run(sim.hostId, 'decision.abandon', { decisionId: decision.id })).rejects.toMatchObject({ code: 'forbidden' });
        const playerView = state(await service.operate(owner, sim.id, { type: 'snapshot', actorId: responsible }));
        expect(playerView.snapshot.game?.decisions[0]).toMatchObject({ id: decision.id, canAnswer: true });
        expect(playerView.snapshot.game?.decisions[0]?.delegated).not.toBe(true);
        const clock = sim.clockNow;
        sim = state(await service.operate(owner, sim.id, { type: 'advance', seconds: 20 }));
        expect(sim.clockNow).toBe(clock + 20_000);
        expect(sim.snapshot.game?.decisions[0]?.id).toBe(decision.id);
        expect(sim.snapshot.game?.decisions[0]?.delegated).not.toBe(true);
        expect(sim.tasks.find(task => task.id === decision.id)).toMatchObject({ actorId: responsible, panel: 'role' });
        const foreign = sim.actors.find(candidate => candidate.seat === 1)!;
        await expect(run(foreign.id, 'decision.answer', { decisionId: decision.id, answer: [2] })).rejects.toMatchObject({ code: 'decision-not-owner' });
      }
      const answer = decision.type === 'choosePlayer' ? [2] : decision.type === 'bluffs' ? decision.roles.slice(0, 3)
        : decision.type === 'confirmation' ? { confirmed: true } : true;
      sim = state(await run(responsible, 'decision.answer', { decisionId: decision.id, answer }));
    }
    await expect.poll(async () => state(await service.mine(owner)).snapshot.game?.busy).toBe(false);
    sim = state(await run(sim.hostId, 'game.command', { command: { type: 'enterDay' } }));
    await expect.poll(async () => state(await service.mine(owner)).snapshot.game?.dayStage).toBe('chat');
    const pendingReview = state(await run(player.id, 'game.command', { command: { type: 'publicClaim', intentId: 'simulation-review', claim: { type: 'statement', text: '请说书人审核' } } }));
    expect(pendingReview.snapshot.game?.pendingDeclarationReview?.id).toBe('simulation-review');
    expect(pendingReview.tasks).toContainEqual(expect.objectContaining({ actorId: sim.hostId, panel: 'decisions', label: expect.stringContaining('审核公开声明') }));
    sim = state(await run(sim.hostId, 'game.command', { command: { type: 'reviewDeclaration', id: 'simulation-review', actor: 1, day: 1, allow: false } }));
    expect(sim.tasks.some(task => task.label.includes('审核公开声明'))).toBe(false);
    sim = state(await service.operate(owner, sim.id, { type: 'advance', seconds: 60 }));
    expect(sim.snapshot.game?.dayStage).toBe('chat');
    sim = state(await run(sim.hostId, 'game.command', { command: { type: 'nominations' } }));
    sim = state(await run(player.id, 'game.command', { command: { type: 'nominate', nominee: 2 } }));
    sim = state(await service.mine(owner));
    const acceptance = sim.snapshot.game!.decisions[0]!;
    sim = state(await run(sim.hostId, 'decision.answer', { decisionId: acceptance.id, answer: { confirmed: true } }));
    expect(sim.snapshot.game?.dayStage).toBe('debate');
    sim = state(await service.operate(owner, sim.id, { type: 'advance', seconds: 15 }));
    expect(sim.snapshot.game?.dayStage).toBe('debate');
    sim = state(await run(sim.hostId, 'game.command', { command: { type: 'startVote' } }));
    expect(sim.snapshot.game?.dayStage).toBe('vote');
    const voting = sim.snapshot.game!.voting!;
    const cursorActor = sim.actors.find(candidate => candidate.seat === voting.order[0])!;
    expect(sim.tasks.find(task => task.panel === 'vote')).toMatchObject({ actorId: cursorActor.id });
    const pausedTask = sim.tasks.find(task => task.action === 'progress')!;
    sim = state(await run(player.id, 'game.command', { command: { type: 'publicClaim', claim: { type: 'slayer', target: 3, intentId: 'paused-ballot' } } }));
    expect(sim.snapshot.game?.pendingDeclarationReview?.id).toBe('paused-ballot');
    expect(sim.tasks.some(task => task.action === 'progress')).toBe(false);
    await expect(service.operate(owner, sim.id, { type: 'progress', taskId: pausedTask.id })).rejects.toMatchObject({ code: 'invalid-game' });
    sim = state(await run(sim.hostId, 'game.command', { command: { type: 'reviewDeclaration', id: 'paused-ballot', actor: 1, day: 1, allow: false } }));
    expect(sim.snapshot.game?.voting?.cursor).toBe(0);
    expect(sim.tasks.find(task => task.action === 'progress')?.id).toBe(pausedTask.id);
    for (const actor of sim.actors.filter(candidate => candidate.seat !== null)) {
      await run(actor.id, 'vote.set', { voteId: voting.id, raised: true, useDeadVote: false });
    }
    sim = state(await service.operate(owner, sim.id, { type: 'advance', seconds: 5 }));
    expect(sim.snapshot.game?.voting?.cursor).toBe(0);
    await run(cursorActor.id, 'vote.set', { voteId: voting.id, raised: false, useDeadVote: false });
    await run(cursorActor.id, 'vote.set', { voteId: voting.id, raised: true, useDeadVote: false });
    const progress = () => sim.tasks.find(task => task.action === 'progress')!;
    sim = state(await service.operate(owner, sim.id, { type: 'progress', taskId: progress().id }));
    expect(sim.snapshot.game?.voting?.cursor).toBe(1);
    expect(sim.tasks.find(task => task.panel === 'vote')?.actorId).toBe(sim.actors.find(candidate => candidate.seat === voting.order[1])!.id);
    sim = state(await service.operate(owner, sim.id, { type: 'advance', seconds: 20 }));
    expect(sim.snapshot.game?.voting?.cursor).toBe(1);
    for (let seat = 1; seat < voting.order.length; seat++) {
      sim = state(await service.operate(owner, sim.id, { type: 'progress', taskId: progress().id }));
    }
    expect(sim.snapshot.game?.voting).toBeNull();
    expect(sim.snapshot.game?.pendingExecution).toBe(2);
    sim = state(await service.operate(owner, sim.id, { type: 'advance', seconds: 10 }));
    expect(sim.snapshot.game?.dayStage).toBe('nominations');
    sim = state(await service.operate(owner, sim.id, { type: 'progress', taskId: progress().id }));
    expect(sim.snapshot.game?.dayStage).toBe('execution');
    const journal = await run(player.id, 'session.journal', { afterOffset: 0, epoch: privateView.snapshot.game!.journalEpoch });
    expect(journal.result).toMatchObject({ hasMore: false });
    sim = state(await run(sim.hostId, 'game.command', { command: { type: 'forceEnd', winner: 'good', reason: 'Simulation finished' } }));
    await expect.poll(async () => state(await service.mine(owner)).snapshot.room.status).toBe('finished');
    for (const actor of sim.actors) expect((await service.stats.getStats(actor.id as AccountId)).total.games).toBe(0);
    expect((await service.stats.getStats(owner.id as AccountId)).total.games).toBe(0);
  });

  it('surfaces an engine failure after start admission instead of silently returning accepted forever', async () => {
    const registry = createOfficialRegistry();
    const soldier = registry.get('soldier' as RoleId)!;
    registry.register({ ...soldier, hooks: { ...soldier.hooks, onSetup: async () => {
      await new Promise<void>(resolve => setImmediate(resolve));
      throw new Error('intentional setup failure');
    } } });
    const service = fixture({ registry });
    await expect(prepare(service)).rejects.toMatchObject({ code: 'internal-error' });
    const restored = state(await service.mine(owner));
    expect(restored.snapshot.room.status).toBe('lobby');
    expect(restored.snapshot.game).toBeNull();
  });

  it('jumps from approved storyteller grimoire preparation to the authorized spy identity', async () => {
    const service = fixture();
    const { run, sim: initial } = await prepare(service, ['slayer', 'soldier', 'mayor', 'spy', 'imp']);
    let sim = state(await run(initial.hostId, 'game.command', { command: { type: 'enterNight' } }));
    for (let step = 0; step < 8 && !sim.snapshot.game?.grimoire; step++) {
      const decision = sim.snapshot.game!.decisions[0]!;
      expect(decision).toBeDefined();
      sim = state(await run(sim.hostId, 'decision.answer', { decisionId: decision.id,
        answer: decision.type === 'bluffs' ? decision.roles.slice(0, 3) : true }));
    }
    const preparation = sim.snapshot.game!.decisions[0]!;
    expect(preparation.type).toBe('grimoire');
    sim = state(await run(sim.hostId, 'decision.answer', { decisionId: preparation.id, answer: { confirmed: true } }));
    const spy = sim.actors.find(actor => actor.seat === 4)!;
    expect(sim.tasks.find(task => task.panel === 'role')).toMatchObject({ actorId: spy.id });
    const grantId = sim.snapshot.game!.grimoire!.id!;
    sim = state(await run(spy.id, 'grimoire.open', { grantId }));
    expect(sim.snapshot.game?.grimoire?.players?.find(player => player.seat === 5)?.role).toBe('imp');
    const outsider = sim.actors.find(actor => actor.seat === 1)!;
    await expect(run(outsider.id, 'grimoire.open', { grantId })).rejects.toMatchObject({ code: 'forbidden' });
    sim = state(await run(spy.id, 'grimoire.finish', { grantId }));
    expect(sim.snapshot.game?.grimoire).toBeUndefined();
    expect(sim.tasks).toContainEqual(expect.objectContaining({ action: 'progress', label: expect.stringContaining('进入白天') }));
  });

  it('disposes an in-flight initializer once and rejects queued work during shutdown', async () => {
    let entered!: () => void;
    const enteredRequest = new Promise<void>(resolve => { entered = resolve; });
    let release!: () => void;
    const gate = new Promise<void>(resolve => { release = resolve; });
    let runtimeDisposals = 0;
    const services = createAccountServices(
      createInMemoryAccountRepository(), createInMemoryFriendRepository(), createMemoryRecordRepositories(),
      createInMemoryInvitationCodeRepository(), createInMemorySessionStore(),
      { sessionTtlMs: 60_000, admissionPluginStateRepository: createInMemoryAdmissionPluginStateRepository(), aiSettingsRepository: createInMemoryAiSettingsRepository(), aiPresetRepository: createInMemoryAiPresetRepository(), avatarFrameRepository: createInMemoryAvatarFrameRepository(), bubbleThemeRepository: createInMemoryBubbleThemeRepository(), cardBackRepository: createInMemoryCardBackRepository(), customScriptRepository: createInMemoryCustomScriptRepository() },
    );
    const service = createSinglePlayerService({ createRuntime(now) {
      const runtime = createApplication(services, 'session', { now, manualClock: true, recordGame: false });
      return { ...runtime, application: { ...runtime.application, async request(actor, command) {
        if (command.type === 'room.create') { entered(); await gate; }
        return runtime.application.request(actor, command);
      } }, dispose() { runtimeDisposals++; runtime.dispose(); } };
    } });
    cleanup.push(() => service.dispose());
    const creation = service.create(owner);
    const queued = service.create(owner);
    const creationFailure = expect(creation).rejects.toMatchObject({ status: 503 });
    const queuedFailure = expect(queued).rejects.toMatchObject({ status: 503 });
    await enteredRequest;
    service.dispose();
    release();
    await Promise.all([creationFailure, queuedFailure]);
    expect(runtimeDisposals).toBe(1);
  });
});
