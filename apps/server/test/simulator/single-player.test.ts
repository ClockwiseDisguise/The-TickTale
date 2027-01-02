import { createMemoryRecordRepositories } from '../../src/infrastructure/record-repositories.js';
import { afterEach, describe, expect, it, vi } from 'vitest';
import {
  PROTOCOL_VERSION, clientRequestSchema, grimoireSchema, simulationResponseSchema,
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
async function prepare(service: ReturnType<typeof fixture>, assignment = roles, mode: 'manual' | 'live-storytelling' = 'manual') {
  const sim = state(await service.create(owner, { mode }));
  const roomId = sim.snapshot.room.id;
  const run = (actorId: string, type: ClientRequest['type'], payload: Record<string, unknown> = {}) =>
    service.operate(owner, sim.id, { type: 'request', actorId, request: request(type, { roomId, ...payload }) });
  for (let n = sim.snapshot.room.seatCount; n < assignment.length; n++) await run(sim.hostId, 'room.addSeat');
  const configured = await run(sim.hostId, 'game.start', { configuration: {
    seatCount: assignment.length, script: { id: 'single-test', name: 'Test script', roles: [...assignment, 'chef', 'empath', 'washerwoman'], minPlayers: 5, maxPlayers: 20 },
    times: { night: 15, chat: 60, nomination: 10, debate: 15, vote: 5 },
    rolePresets: assignment.map((role, index) => ({ seat: index + 1, role })),
  } });
  return { sim: state(configured), run };
}

describe('旅行者的模拟身份', () => {
  const assignment = ['slayer', 'soldier', 'mayor', 'boomdandy', 'imp'];
  const admit = { kind: 'admit', name: '旅人', role: 'bureaucrat', alignment: 'good', after: 2 };

  it('只由模拟器创建可行动的身份，旅行者不占普通发牌位置', async () => {
    const service = fixture();
    const lobby = state(await service.create(owner));
    const add = (action: object) => service.operate(owner, lobby.id, { type: 'request', actorId: owner.id,
      request: request('room.tableAction', { roomId: lobby.snapshot.room.id, action }) });
    await expect(add({ ...admit, accountId: 'foreign' })).rejects.toMatchObject({ code: 'forbidden' });
    const joined = state(await add(admit));
    const actor = joined.actors.find(member => member.name === '旅人')!;
    expect(actor.seat).toBe(6);
    expect(joined.snapshot.room).toMatchObject({ seatCount: 5, extras: { order: [1, 2, 6, 3, 4, 5] } });
    for (const count of [7, 5]) {
      const resized = state(await service.operate(owner, lobby.id, { type: 'request', actorId: owner.id,
        request: request('room.setSeatCount', { roomId: lobby.snapshot.room.id, seatCount: count }) }));
      expect(resized.actors.find(person => person.id === actor.id)?.seat).toBe(count + 1);
      expect(resized.snapshot.room.extras?.order.slice(0, 4)).toEqual([1, 2, count + 1, 3]);
    }
    const { sim, run } = await prepare(service, assignment);
    expect(sim.snapshot.game?.players).toHaveLength(6);
    const firstNight = state(await run(owner.id, 'game.command', { command: { type: 'enterNight' } }));
    const task = firstNight.tasks.find(task => task.actorId === actor.id)!;
    const personal = state(await service.operate(owner, lobby.id, { type: 'snapshot', actorId: actor.id }));
    expect(personal.snapshot.game?.self).toMatchObject({ seat: 6, role: 'bureaucrat', alignment: 'good' });
    expect(personal.snapshot.game?.decisions).toContainEqual(expect.objectContaining({ id: task.id, canAnswer: true }));
    await run(actor.id, 'decision.answer', { decisionId: task.id, answer: [2] });
  });

  it('线下首夜的最后一个行动结束时自动入座，回退到行动前仍保留预约', async () => {
    const service = fixture();
    const { sim, run } = await prepare(service, roles, 'live-storytelling');
    const night = state(await run(owner.id, 'game.command', { command: { type: 'enterNight' } }));
    const decision = night.snapshot.game!.decisions[0]!;
    const booked = state(await run(owner.id, 'room.tableAction', { action: { ...admit, role: 'judge', afterAction: true } }));
    expect(booked.snapshot.room.extras?.reservations).toMatchObject([{ name: '旅人', seat: 6 }]);
    expect(booked.actors.some(actor => actor.seat === 6)).toBe(false);
    expect(booked.snapshot.game!.decisions[0]?.id).toBe(decision.id);
    const next = state(await run(owner.id, 'decision.answer', { decisionId: decision.id, answer: [2] }));
    expect(next.actors.find(actor => actor.seat === 6)?.name).toBe('旅人');
    expect(next.snapshot.room.extras?.order).toEqual([1, 2, 6, 3, 4, 5]);
    expect(next.snapshot.room.extras?.reservations).toBeUndefined();
    expect((await service.operate(owner, sim.id, { type: 'reveal', seat: 6 })).result)
      .toMatchObject({ identity: { role: 'judge', alignment: 'good' } });
    const restored = state(await service.operate(owner, sim.id, {
      type: 'undo', expectedVersion: next.liveSave!.version, step: Math.max(...next.liveUndo!.map(item => item.step)),
    }));
    expect(restored.snapshot.room.extras?.reservations).toMatchObject([{ name: '旅人', seat: 6 }]);
    expect(restored.snapshot.room.extras?.travelers).toEqual([]);
  });

  it('线下存档保留旅行者身份，遮屏、复制和回退不带出已移除的身份', async () => {
    const service = fixture();
    const { sim, run } = await prepare(service, assignment, 'live-storytelling');
    const action = { ...admit, role: 'judge', alignment: 'evil' };
    const joined = state(await run(owner.id, 'room.tableAction', { action }));
    const person = joined.snapshot.room.extras!.travelers[0]!;
    const step = joined.liveUndo!.find(item => item.label === '旅行者入场')!;
    expect(joined.liveSave?.seatCount).toBe(5);
    expect((await service.operate(owner, sim.id, { type: 'reveal', seat: person.seat })).result)
      .toMatchObject({ identity: { role: 'judge', alignment: 'evil' } });
    const moved = state(await run(owner.id, 'room.tableAction', { action: { kind: 'move', id: person.id, after: 3 } }));
    const move = moved.liveUndo!.find(item => item.label === '移动旅行者')!;
    await service.operate(owner, sim.id, { type: 'rename', memberId: person.accountId!, name: '青梅' });
    const locked = state(await service.operate(owner, sim.id, { type: 'lock', pin: '1024' }));
    expect(locked.snapshot.room.extras).toBeUndefined();
    const unlocked = state(await service.operate(owner, sim.id, { type: 'unlock', pin: '1024' }));
    const { id, version } = unlocked.liveSave!;
    const copy = state(await service.manageSave(owner, { type: 'copy', id, version }));
    expect(copy.actors.some(actor => actor.id === person.accountId)).toBe(false);
    expect(copy.snapshot.room.extras?.travelers).toEqual([]);
    const reopened = state(await service.manageSave(owner, { type: 'open', id, version }));
    expect(reopened.snapshot.room.extras?.travelers).toEqual([{ ...person, name: '青梅' }]);
    const restored = state(await service.operate(owner, reopened.id, {
      type: 'undo', expectedVersion: reopened.liveSave!.version, step: move.step,
    }));
    expect(restored.actors.find(actor => actor.id === person.accountId)?.name).toBe('青梅');
    expect(restored.snapshot.room.extras?.order).toEqual([1, 2, 6, 3, 4, 5]);
    const rewound = state(await service.operate(owner, restored.id, {
      type: 'undo', expectedVersion: restored.liveSave!.version, step: step.step,
    }));
    expect(rewound.snapshot.room.extras?.travelers).toEqual([]);
    expect(rewound.snapshot.game?.players).toHaveLength(5);
  });

  it('线下说书人可以主持流放，不混入提名和处决', async () => {
    const service = fixture();
    const { run } = await prepare(service, assignment, 'live-storytelling');
    const table = (action: object) => run(owner.id, 'room.tableAction', { action }).then(state);
    const joined = await table({ ...admit, role: 'judge' });
    const traveler = joined.snapshot.room.extras!.travelers[0]!;
    for (const type of ['enterNight', 'enterDay']) await run(owner.id, 'game.command', { command: { type } });
    const poll = await table({ kind: 'exile', id: traveler.id });
    expect(poll.snapshot.room.extras?.exile).toEqual({ seat: 6, proposer: 0, threshold: 3, supporters: [] });
    for (const seat of [1, 2, 3]) await table({ kind: 'support', seat, support: true });
    const result = await table({ kind: 'settleExile' });
    expect(result.snapshot.room.extras?.exiledToday).toEqual([6]);
    expect(result.snapshot.game?.players.find(player => player.seat === 6)?.alive).toBe(false);
    expect(result.snapshot.game).toMatchObject({ nominations: [], pendingExecution: null });
  });

  it('主教在场时说书人可直接提名，投票顺序包含旅行者且不包含说书人', async () => {
    const service = fixture();
    const { run } = await prepare(service, assignment, 'live-storytelling');
    await run(owner.id, 'room.tableAction', { action: { ...admit, role: 'bishop' } });
    const command = (type: string, args = {}) => run(owner.id, 'game.command', { command: { type, ...args } }).then(state);
    await command('enterNight');
    await command('enterDay');
    const open = await command('nominations');
    expect(open.snapshot.game?.nominationCandidates).toEqual([1, 2, 3, 4, 5]);
    const debate = await command('nominate', { nominee: 1 });
    expect(debate.snapshot.game?.pendingNomination).toMatchObject({ nominator: 0, nominee: 1 });
    expect(debate.liveUndo?.at(-1)?.label).toBe('说书人 提名 1 号');
    const vote = await command('startVote');
    expect(vote.snapshot.game?.voting?.order).toEqual([2, 6, 3, 4, 5, 1]);
  });
});

describe('幽魂的夜间观察', () => {
  async function secondNight(mode: 'manual' | 'live-storytelling') {
    const service = fixture();
    const { sim, run } = await prepare(service, ['monk', 'soldier', 'slayer', 'wraith', 'imp'], mode);
    const who = (seat: number) => sim.actors.find(a => a.seat === seat)!.id;
    const host = (type: string) => run(owner.id, 'game.command', { command: { type } }).then(state);
    const view = (seat: number) => service.operate(owner, sim.id, { type: 'snapshot', actorId: who(seat) }).then(state);
    const eyes = (seat: number, open: boolean, night = 2) =>
      service.operate(owner, sim.id, { type: 'nightEyes', actorId: who(seat), open, night }).then(state);
    const answer = async (seat: number, value: unknown) => {
      const pending = state(await service.mine(owner, mode)).snapshot.game!.decisions[0]!;
      return state(await run(seat && mode === 'manual' ? who(seat) : owner.id, 'decision.answer', { decisionId: pending.id, answer: value }));
    };
    for (const phase of ['enterNight', 'enterDay', 'nominations', 'endNominations', 'execute', 'enterNight']) await host(phase);
    return { answer, view, eyes, host, read: () => service.mine(owner, mode).then(state) };
  }

  it('恶魔互认和伪装是一次同醒，刷新及进入下一步不重复唤醒', async () => {
    const service = fixture();
    const { sim, run } = await prepare(service, ['monk', 'soldier', 'slayer', 'mayor', 'virgin', 'wraith', 'imp']);
    const actorId = sim.actors.find(a => a.seat === 6)!.id;
    const view = () => service.operate(owner, sim.id, { type: 'snapshot', actorId }).then(state);
    const answer = async (answer: unknown) => {
      const decisionId = state(await service.mine(owner)).snapshot.game!.decisions[0]!.id;
      await run(owner.id, 'decision.answer', { decisionId, answer });
    };
    await run(owner.id, 'game.command', { command: { type: 'enterNight' } });
    await answer(true);
    expect((await view()).nightObservation?.together).toEqual([7]);
    await service.operate(owner, sim.id, { type: 'nightEyes', actorId, night: 1, open: false });
    await answer(true);
    expect((await view()).nightObservation?.open).toBe(false);
    await answer(['chef', 'empath', 'washerwoman']);
    expect((await view()).nightObservation?.seen).toEqual([{ seat: 7, targets: [] }]);
  });

  it('线下在恶魔行动前提示同醒，善良行动不插卡，事后不产生观察回执', async () => {
    const { read, eyes, answer } = await secondNight('live-storytelling');
    expect((await read()).wakeCues ?? []).toEqual([]);
    await expect(eyes(4, true)).rejects.toMatchObject({ code: 'forbidden' });
    const attack = await answer(1, [2]);
    expect(attack.snapshot.game!.decisions[0]?.ownerSeat).toBe(5);
    expect(attack.wakeCues).toContainEqual(expect.objectContaining({ observers: [4], waking: [5] }));
    const completed = await answer(5, [2]);
    expect(completed.snapshot.game!.actionCards?.some(a => a.content.type === 'information' && a.content.message.type === 'nightWake')).toBe(false);
  });

  it('线下幽魂中毒后私下展示本人的失能通知，撤销后续同醒提醒', async () => {
    const service = fixture();
    const { sim, run } = await prepare(service, ['monk', 'soldier', 'slayer', 'mayor', 'virgin', 'ravenkeeper', 'undertaker',
      'poisoner', 'wraith', 'imp'], 'live-storytelling');
    let current = state(await run(sim.hostId, 'game.command', { command: { type: 'enterNight' } }));
    for (const answer of [true, true, ['chef', 'empath', 'washerwoman'], [9]]) {
      const decisionId = current.snapshot.game!.decisions[0]!.id;
      current = state(await run(sim.hostId, 'decision.answer', { decisionId, answer }));
    }
    expect(current.wakeCues).toBeUndefined();
    const notice = current.snapshot.game!.actionCards?.find(c => c.content.type === 'information' && c.content.message.type === 'abilityState');
    expect(notice).toMatchObject({ displayRoleId: 'wraith', storytellerDetails: { recipientSeat: 9 },
      content: { message: { active: false } } });
  });

  it('幽魂在第二夜中毒后，侧栏仍不显示下一位行动者，不能强行睁眼', async () => {
    const service = fixture();
    const { sim, run } = await prepare(service, ['monk', 'soldier', 'slayer', 'mayor', 'virgin', 'ravenkeeper', 'undertaker',
      'poisoner', 'wraith', 'imp']);
    const actor = (seat: number) => sim.actors.find(a => a.seat === seat)!.id;
    const command = (type: string) => run(sim.hostId, 'game.command', { command: { type } });
    async function answer(value: unknown) {
      const pending = state(await service.mine(owner)).snapshot.game!.decisions[0]!;
      await run(pending.ownerSeat ? actor(pending.ownerSeat) : sim.hostId, 'decision.answer', { decisionId: pending.id, answer: value });
    }
    await command('enterNight');
    for (const value of [true, true, ['chef', 'empath', 'washerwoman'], [2], { confirmed: true }]) await answer(value);
    for (const phase of ['enterDay', 'nominations', 'endNominations', 'execute', 'enterNight']) await command(phase);
    await answer([9]);
    await answer({ confirmed: true });
    const current = state(await service.operate(owner, sim.id, { type: 'snapshot', actorId: actor(9) }));
    expect(current.nightObservation).toBeUndefined();
    expect(current.tasks).toMatchObject([{ label: '切换到当前行动', hideActor: true }]);
    await expect(service.operate(owner, sim.id, { type: 'nightEyes', actorId: actor(9), night: 2, open: true }))
      .rejects.toMatchObject({ code: 'forbidden' });
  });

  it.each([false, true])('单人模拟按当时的睁眼状态 %s 观察，只给幽魂本人，自动同醒不要求提交', async open => {
    const { view, eyes, answer, host } = await secondNight('manual');
    expect((await view(1)).nightObservation).toBeUndefined();
    await expect(eyes(1, true)).rejects.toMatchObject({ code: 'forbidden' });
    await expect(eyes(4, true, 1)).rejects.toMatchObject({ code: 'invalid-game' });
    const closed = await view(4);
    expect(closed.nightObservation).toMatchObject({ open: false, awake: [], seen: [] });
    expect(closed.tasks.map(t => t.label)).toEqual(['切换到当前行动']);
    if (open) expect((await eyes(4, true)).nightObservation?.awake).toEqual([1]);
    await answer(1, [2]);
    await answer(0, { confirmed: true });
    const observer = await view(4);
    expect(observer.tasks.map(t => t.label)).toEqual(['切换到当前行动']);
    expect(observer.nightObservation).toMatchObject({ open: true, awake: [5], together: [5] });
    expect(observer.nightObservation?.seen.filter(row => row.seat === 1)).toEqual(open ? [{ seat: 1, targets: [2] }] : []);
    expect(observer.tasks.some(task => task.actorId === observer.actors.find(a => a.seat === 4)!.id)).toBe(false);
    expect(observer.snapshot.game!.nightObservers).toBeUndefined();
    await answer(5, [2]);
    await answer(0, { confirmed: true });
    const end = (await view(4)).nightObservation!;
    expect(end).toMatchObject({ open: false, awake: [], together: [] });
    expect(end.seen.at(-1)).toEqual({ seat: 5, targets: [2] });
    expect((await view(2)).nightObservation).toBeUndefined();
    await host('enterDay');
    expect((await view(4)).nightObservation).toBeUndefined();
  });
});

describe('live storytelling', () => {
  const mode = 'live-storytelling';
  it('isolates named seats and keeps the host projection through seating and restart', async () => {
    const service = fixture();
    const manual = state(await service.create(owner));
    const sim = state(await service.create(owner, { mode }));
    const memberId = sim.actors.find(member => member.seat === 1)!.id;
    const rename = { type: 'rename', memberId, name: ' 秋山 ' } as const;
    await expect(service.operate(owner, manual.id, rename)).rejects.toMatchObject({ code: 'forbidden' });
    await expect(service.operate(owner, sim.id, { ...rename, memberId: owner.id })).rejects.toMatchObject({ code: 'forbidden' });
    await expect(service.operate(owner, sim.id, { ...rename, name: 'a\nb' })).rejects.toMatchObject({ code: 'invalid-request' });
    await expect(service.operate(owner, sim.id, { type: 'snapshot', actorId: memberId })).rejects.toMatchObject({ code: 'forbidden' });
    await service.operate(owner, sim.id, rename);
    const roomId = sim.snapshot.room.id;
    const swap = state(await service.operate(owner, sim.id, { type: 'request', actorId: owner.id,
      request: request('room.assignSeat', { roomId, targetId: memberId, seat: 2 }) }));
    expect(swap.actors.find(actor => actor.id === memberId)).toMatchObject({ seat: 2, name: '秋山' });
    expect(swap.actors.find(actor => actor.seat === 1)?.name).toBe('玩家 2');
    expect(state(await service.mine(owner, mode)).snapshot.room.members.find(member => member.seat === 2)?.displayName).toBe('秋山');
    expect(state(await service.operate(owner, sim.id, { ...rename, name: '' })).actors.find(actor => actor.id === memberId)?.name).toBe('玩家 1');
    expect(state(await service.operate(owner, sim.id, { type: 'restart' })).id).not.toBe(sim.id);
    expect(state(await service.mine(owner)).id).toBe(manual.id);
  });

  it('records a night choice and a ballot as the real seats and deduplicates advances', async () => {
    const service = fixture();
    const { sim, run } = await prepare(service, roles, mode);
    const roomId = sim.snapshot.room.id;
    const act = (seat: number, type: ClientRequest['type'], payload: object) => service.operate(owner, sim.id,
      { type: 'act', seat, request: request(type, { roomId, ...payload }) });
    const host = (type: string) => run(owner.id, 'game.command', { command: { type } }).then(state);
    let current = await host('enterNight');
    expect(current.snapshot.game?.confirmRoutineActions).toBe(false);
    const choice = current.snapshot.game!.decisions[0]!;
    expect(choice).toMatchObject({ ownerSeat: 4, canAnswer: true, type: 'choosePlayer' });
    expect(current.snapshot.game?.actionCards).toContainEqual(expect.objectContaining({ decisionId: choice.id, canSubmit: true }));
    await expect(act(4, 'game.command', { command: { type: 'enterDay' } })).rejects.toMatchObject({ code: 'forbidden' });
    await expect(run(owner.id, 'decision.answer', { decisionId: choice.id, answer: [19] })).rejects.toBeTruthy();
    current = state(await run(owner.id, 'decision.answer', { decisionId: choice.id, answer: [2] }));
    expect(current.snapshot.game?.decisions).toEqual([]);
    expect(current.snapshot.game?.players.find(player => player.seat === 2)?.poisoned).toBe(true);
    expect((await host('enterDay')).liveDay).toHaveLength(5);
    await host('nominations');
    current = state(await act(1, 'game.command', { command: { type: 'nominate', nominee: 2 } }));
    expect(current.snapshot.game?.dayStage).toBe('debate');
    current = await host('startVote');
    const voteId = current.snapshot.game!.voting!.id;
    for (const seat of [1, 2, 3]) await act(seat, 'vote.set', { voteId, votes: 1 });
    const advance = (expectedCursor: number) => ({ type: 'request' as const, actorId: owner.id, expectedCursor, request: request('vote.advance', { roomId, voteId }) });
    const first = advance(0);
    await service.operate(owner, sim.id, first);
    expect(state(await service.operate(owner, sim.id, first)).snapshot.game?.voting?.cursor).toBe(1);
    await expect(service.operate(owner, sim.id, { ...first, expectedCursor: 1 })).rejects.toMatchObject({ code: 'invalid-request' });
    await expect(service.operate(owner, sim.id, advance(0))).rejects.toMatchObject({ code: 'stale-vote' });
    await expect(service.operate(owner, sim.id, {
      type: 'act', seat: 1, expectedStage: { day: 1, stage: 'vote', voteId, cursor: 0 }, request: request('vote.set', { roomId, voteId, votes: 0 }),
    })).rejects.toMatchObject({ code: 'stale-vote' });
    const before = state(await service.mine(owner, mode)).snapshot.game!;
    const renamed = state(await service.operate(owner, sim.id, {
      type: 'rename', memberId: sim.actors.find(member => member.seat === 1)!.id, name: '秋山',
    }));
    expect(renamed.snapshot.room.members.find(member => member.seat === 1)?.displayName).toBe('秋山');
    expect(renamed.snapshot.game).toMatchObject({ voting: before.voting, journalHead: before.journalHead });
    const review = state(await act(1, 'game.command', { command: { type: 'publicClaim', claim: { type: 'slayer', target: 3, intentId: 'live-shot' } } }));
    expect(review.snapshot.game?.pendingDeclarationReview).toMatchObject({ actor: 1, id: 'live-shot' });
    await expect(service.operate(owner, sim.id, advance(1))).rejects.toMatchObject({ code: 'game-busy' });
    await run(owner.id, 'game.command', { command: { type: 'reviewDeclaration', id: 'live-shot', actor: 1, day: 1, allow: false } });
    for (let cursor = 1; cursor < 5; cursor++) current = state(await service.operate(owner, sim.id, advance(cursor)));
    expect(current.snapshot.game).toMatchObject({ voting: null, pendingExecution: 2, dayStage: 'nominations' });
  });

  it('returns only the selected spy’s authorized grimoire, never a player snapshot', async () => {
    const service = fixture();
    const { sim, run } = await prepare(service, ['slayer', 'soldier', 'mayor', 'spy', 'imp'], mode);
    const night = state(await run(owner.id, 'game.command', { command: { type: 'enterNight' } }));
    const approval = night.snapshot.game!.decisions[0]!;
    const ready = state(await run(owner.id, 'decision.answer', { decisionId: approval.id, answer: { confirmed: true } }));
    const grantId = ready.snapshot.game!.grimoire!.id!;
    const open = (seat: number) => service.operate(owner, sim.id, { type: 'act', seat,
      request: request('grimoire.open', { roomId: sim.snapshot.room.id, grantId }) });
    const reveal = (seat: number) => service.operate(owner, sim.id, { type: 'reveal', seat });
    await expect(service.operate(other, sim.id, { type: 'reveal', seat: 4 })).rejects.toMatchObject({ code: 'forbidden' });
    await expect(open(2)).rejects.toMatchObject({ code: 'forbidden' });
    expect(state(await open(4)).snapshot.game!.grimoire!.players).toBeUndefined();
    expect((await reveal(2)).result).not.toHaveProperty('grimoire.players');
    expect((await reveal(4)).result).toMatchObject({ seat: 4, identity: { role: 'spy' },
      grimoire: { id: grantId, state: 'viewing', players: expect.arrayContaining([expect.objectContaining({ seat: 5, role: 'imp' })]) } });
    const masked = state(await service.operate(owner, sim.id, { type: 'lock', pin: '0123' }));
    expect(masked).toMatchObject({ liveLocked: true, liveGrantId: grantId, snapshot: { game: null, roles: [] }, tasks: [] });
    expect(masked.snapshot).not.toHaveProperty('configuration');
    expect(masked.snapshot.room.members).toHaveLength(1);
    expect(state(await service.mine(owner, mode)).liveLocked).toBe(true);
    await expect(reveal(4)).rejects.toMatchObject({ code: 'forbidden' });
    await expect(service.operate(owner, sim.id, { type: 'restart' })).rejects.toMatchObject({ code: 'forbidden' });
    await expect(run(owner.id, 'grimoire.finish', { grantId })).rejects.toMatchObject({ code: 'forbidden' });
    await expect(service.operate(owner, sim.id, { type: 'unlock', pin: '0000' })).rejects.toMatchObject({ code: 'forbidden' });
    expect(state(await service.operate(owner, sim.id, { type: 'unlock', pin: '0123' }))).toMatchObject({ liveLocked: false, livePinSet: true });
    await run(owner.id, 'grimoire.finish', { grantId });
    expect((await reveal(4)).result).not.toHaveProperty('grimoire.players');
  });

  it.each([
    { showBluffs: false, masked: false },
    { showBluffs: true, masked: false },
    { showBluffs: true, masked: true },
  ])('线下间谍只获悉已授权的日志、双目标和标记（伪装 $showBluffs，遮挡 $masked）', async ({ showBluffs, masked }) => {
    const service = fixture();
    const { sim, run } = await prepare(service, ['librarian', 'fortuneteller', masked ? 'magician' : 'monk',
      'soldier', 'mayor', 'butler', 'spy', 'imp'], mode);
    let current = state(await run(owner.id, 'game.command', { command: { type: 'enterNight' } }));
    const pending = () => current.snapshot.game!.decisions[0]!;
    const answer = async (value: unknown) => {
      current = state(await run(owner.id, 'decision.answer', { decisionId: pending().id, answer: value }));
    };
    const inform = async () => {
      const plan = pending().informationPlan!.plan;
      const choice = plan.options.find(({ message }) => message.type === 'twoPlayersOneRole'
        ? message.role === 'butler' && message.players.map(row => row.seat).join(',') === '3,6'
        : message.type === 'demonAmongTwo')!;
      await answer({ planId: plan.id, revision: plan.revision, optionId: choice.id,
        ...(choice.registrationVariantIds.length ? { registrationVariantId: choice.registrationVariantIds[0] } : {}) });
    };
    const bluffs = ['chef', 'empath', 'washerwoman'];
    for (const value of [true, true, bluffs]) await answer(value);
    await inform();
    await answer([4]);
    await answer([3, 5]);
    await inform();
    await answer([1]);
    expect(pending().grimoire?.canShowBluffs).toBe(masked ? undefined : true);
    await answer({ confirmed: true, ...(showBluffs ? { showBluffs } : {}) });
    const grantId = current.snapshot.game!.grimoire!.id!;
    const reveal = async (seat: number) => (await service.operate(owner, sim.id, { type: 'reveal', seat })).result;
    expect(await reveal(7)).not.toHaveProperty('grimoire.records');
    expect(await reveal(7)).not.toHaveProperty('grimoire.timeline');
    const operate = (type: 'grimoire.open' | 'grimoire.close') => service.operate(owner, sim.id, { type: 'act', seat: 7,
      request: request(type, { roomId: sim.snapshot.room.id, grantId }) });
    const presenter = state(await operate('grimoire.open')).snapshot.game!.grimoire;
    expect(presenter?.records).toBeUndefined();
    expect(presenter?.timeline).toBeUndefined();
    const other = await reveal(6);
    expect(other).not.toHaveProperty('grimoire.records');
    expect(other).not.toHaveProperty('grimoire.timeline');
    const recipient = await reveal(7);
    const timeline = grimoireSchema.parse((recipient as { grimoire: unknown }).grimoire).timeline!;
    expect(timeline).toBeDefined();
    expect(JSON.stringify(timeline)).not.toMatch(/referenceMessage|actualMessage|consideredSeats|ruling.made|registration.resolved|demonAmongTwo|choiceRedirected|demonBluffs|washerwoman/);
    const divination = timeline.filter(e => e.event.type === 'choice.made' && e.event.displayRole === 'fortuneteller');
    if (masked) expect(divination).toEqual([]);
    else expect(divination).toMatchObject([{ event: { selection: { seats: [3, 5] } } }]);
    expect(recipient).toHaveProperty('grimoire.records', [
      ...(masked ? [] : [{ kind: 'pair', sourceSeat: 1, targets: [3, 6] }]),
      { kind: 'redHerring', sourceSeat: 2, targetSeat: 4 },
      { kind: 'master', sourceSeat: 6, targetSeat: 1 },
      ...(showBluffs && !masked ? [{ kind: 'bluffs', sourceSeat: 8, roles: bluffs }] : []),
    ]);
    await operate('grimoire.close');
    const closed = await reveal(7);
    expect(closed).not.toHaveProperty('grimoire.records');
    expect(closed).not.toHaveProperty('grimoire.timeline');
  });

  it('中毒间谍的展示副本不混入真实记录，后续夜晚只展示当晚有效保护', async () => {
    const service = fixture();
    const { sim, run } = await prepare(service, ['monk', 'soldier', 'slayer', 'mayor', 'virgin', 'ravenkeeper', 'fool',
      'poisoner', 'spy', 'imp'], mode);
    const host = (type: string) => run(owner.id, 'game.command', { command: { type } }).then(state);
    let current = await host('enterNight');
    const answer = async (value: unknown) => {
      current = state(await run(owner.id, 'decision.answer', { decisionId: current.snapshot.game!.decisions[0]!.id, answer: value }));
    };
    const display = async () => {
      const grantId = current.snapshot.game!.grimoire!.id!;
      await service.operate(owner, sim.id, { type: 'act', seat: 9,
        request: request('grimoire.open', { roomId: sim.snapshot.room.id, grantId }) });
      const { result } = await service.operate(owner, sim.id, { type: 'reveal', seat: 9 });
      await run(owner.id, 'grimoire.finish', { grantId });
      return result;
    };
    for (const value of [true, true, ['chef', 'empath', 'washerwoman'], [9]]) await answer(value);
    const form = current.snapshot.game!.decisions[0]!.grimoire!;
    expect(form.editable).toBe(true);
    expect(form.canShowBluffs).toBeUndefined();
    await answer({ confirmed: true, showBluffs: true, players: form.players.map(row => ({ ...row, poisoned: false })) });
    const fake = await display();
    expect(fake).not.toHaveProperty('grimoire.records');
    expect(fake).not.toHaveProperty('grimoire.timeline');
    expect(fake).toHaveProperty('grimoire.players.8.poisoned', false);
    for (const impaired of [false, true]) {
      for (const phase of ['enterDay', 'nominations', 'endNominations', 'execute', 'enterNight']) current = await host(phase);
      for (const choice of [[impaired ? 1 : 3], [4], [2]]) await answer(choice);
      await answer({ confirmed: true });
      expect(await display()).toHaveProperty('grimoire.records', impaired ? [] : [{ kind: 'protection', sourceSeat: 1, targetSeat: 4 }]);
    }
  });

  it('一次提交线下举手和计票，拒绝过期与非法批次，恢复存档后仍保留结果', async () => {
    const service = fixture();
    const { sim, run } = await prepare(service, ['slayer', 'soldier', 'mayor', 'boomdandy', 'imp'], mode);
    const host = (type: string) => run(owner.id, 'game.command', { command: { type } }).then(state);
    await host('enterNight');
    await host('enterDay');
    await host('nominations');
    await service.operate(owner, sim.id, { type: 'act', seat: 1, request: request('game.command', {
      roomId: sim.snapshot.room.id, command: { type: 'nominate', nominee: 2 },
    }) });
    const current = await host('startVote');
    const vote = current.snapshot.game!.voting!;
    expect(vote.order).toEqual([3, 4, 5, 1, 2]);
    const batch = { type: 'finishVote' as const, voteId: vote.id, expectedCursor: 0,
      changes: [1, 2, 3].map(seat => ({ seat, votes: 1, useDeadVote: false })) };
    const manual = state(await service.create(owner));
    await expect(service.operate(owner, manual.id, batch)).rejects.toMatchObject({ code: 'forbidden' });
    await expect(service.operate(owner, sim.id, { ...batch, expectedCursor: 1 })).rejects.toMatchObject({ code: 'stale-vote' });
    await expect(service.operate(owner, sim.id, {
      ...batch, changes: [...batch.changes, { seat: 5, votes: 2, useDeadVote: false }],
    })).rejects.toMatchObject({ code: 'invalid-game' });
    expect(state(await service.mine(owner, mode)).snapshot.game!.voting).toEqual(vote);
    const result = state(await service.operate(owner, sim.id, batch));
    expect(result.liveSave!.version).toBe(current.liveSave!.version + 1);
    expect(result.snapshot.game).toMatchObject({ voting: null, pendingExecution: 2, dayStage: 'nominations' });
    await expect(service.operate(owner, sim.id, batch)).rejects.toMatchObject({ code: 'stale-vote' });
    await service.manageSave(owner, { type: 'new' });
    const { id, version } = result.liveSave!;
    const reopened = state(await service.manageSave(owner, { type: 'open', id, version }));
    expect(reopened.snapshot.game).toMatchObject({ voting: null, pendingExecution: 2, dayStage: 'nominations' });
  });

  it.each([{ seats: [] as number[] }, { seats: [2, 5] }])('records a live performance for the actual seat with signups $seats', async ({ seats }) => {
    const service = fixture();
    const { sim, run } = await prepare(service, ['geling', 'soldier', 'mayor', 'boomdandy', 'imp'], mode);
    const host = (command: object) => run(owner.id, 'game.command', { command }).then(state);
    await host({ type: 'enterNight' });
    const day = await host({ type: 'enterDay' });
    const performer = (view: typeof day) => view.liveDay!.find(row => row.self.seat === 1)!.self;
    expect(performer(day).dayAbilities).toContainEqual(expect.objectContaining({ role: 'geling', remaining: 1 }));
    const command = { type: 'publicClaim', intentId: 'live-show', claim: { type: 'custom', tag: 'geling', text: '我是歌伶，请大家来看我的演出。' } };
    const review = state(await service.operate(owner, sim.id, { type: 'act', seat: 1,
      request: request('game.command', { roomId: sim.snapshot.room.id, command }) }));
    expect(review.snapshot.game?.pendingDeclarationReview).toMatchObject({ actor: 1, id: 'live-show' });
    const group = await host({ type: 'reviewDeclaration', id: 'live-show', actor: 1, day: 1, allow: true });
    const decisions = group.snapshot.game!.decisions;
    expect(decisions).toHaveLength(5);
    const answers = decisions.map(({ id, ownerSeat }) => ({ decisionId: id,
      answer: seats.includes(ownerSeat!) ? 'attend' : ownerSeat === 4 ? null : 'skipShow' }));
    const pick = state(await service.operate(owner, sim.id, { type: 'group', answers }));
    let done = pick;
    if (seats.length) {
      const question = pick.snapshot.game!.decisions[0]!;
      expect(question).toMatchObject({ ownerSeat: 1, candidates: seats, min: 0 });
      done = state(await run(owner.id, 'decision.answer', { decisionId: question.id, answer: [2] }));
    } else expect(pick.snapshot.game!.decisions).toHaveLength(0);
    const publication = done.snapshot.game!.declarationPresentation!;
    expect(group.snapshot.game!.actionCards?.filter(card => card.canSubmit)).toHaveLength(5);
    expect(done.snapshot.game!.actionCards).toEqual(day.snapshot.game!.actionCards);
    expect(publication).toMatchObject({ id: 'live-show', stage: 'revealed', revealAt: publication.startedAt });
    expect(done.snapshot.game?.pendingDeclarationReview).toBeUndefined();
    expect(performer(done).dayAbilities).toContainEqual(expect.objectContaining({ role: 'geling', remaining: 0 }));
  });

  it('holds a timed parallel round until the physical deadline, preflights all seats and settles once', async () => {
    const service = fixture();
    const { sim, run } = await prepare(service, ['slayer', 'soldier', 'mayor', 'boomdandy', 'imp'], mode);
    const roomId = sim.snapshot.room.id;
    const act = (seat: number, type: ClientRequest['type'], payload: object) => service.operate(owner, sim.id,
      { type: 'act', seat, request: request(type, { roomId, ...payload }) });
    const host = (type: string) => run(owner.id, 'game.command', { command: { type } }).then(state);
    await host('enterNight');
    await host('enterDay');
    await host('nominations');
    await act(1, 'game.command', { command: { type: 'nominate', nominee: 4 } });
    const voteId = (await host('startVote')).snapshot.game!.voting!.id;
    for (const seat of [1, 2, 3]) await act(seat, 'vote.set', { voteId, votes: 1 });
    for (let expectedCursor = 0; expectedCursor < 5; expectedCursor++) await service.operate(owner, sim.id, {
      type: 'request', actorId: owner.id, expectedCursor, request: request('vote.advance', { roomId, voteId }),
    });
    await host('endNominations');
    const select = (await host('execute')).snapshot.game!.decisions[0]!;
    const round = state(await run(owner.id, 'decision.answer', { decisionId: select.id, answer: [1, 2] }));
    const decisions = round.snapshot.game!.decisions;
    const cards = round.snapshot.game!.actionCards!;
    const groupId = cards.find(card => card.decisionId === decisions[0]!.id)?.groupId;
    expect(groupId).toBeTruthy();
    // The explosion retains its own cause of death but belongs to the same invocation as the countdown.
    expect(cards).toContainEqual(expect.objectContaining({
      groupId, storytellerDetails: expect.objectContaining({ actualResult: expect.objectContaining({ type: 'death.resolved', sourceSeat: 4 }) }),
    }));
    expect(decisions).toHaveLength(5);
    const group = decisions[0]!.group!;
    expect(group.deadlineAt).toBeUndefined();
    const answers = decisions.map((decision, i) => ({ decisionId: decision.id, answer: i === 0 ? null : [5] }));
    const submit = () => service.operate(owner, sim.id, { type: 'group', answers });
    const start = () => run(owner.id, 'game.command', { command: { type: 'groupChoiceClock', groupId: group.id, deadlineAt: round.clockNow + 10000 } });
    await start();
    await expect(start()).rejects.toMatchObject({ code: 'invalid-game' });
    await expect(submit()).rejects.toMatchObject({ code: 'invalid-game' });
    await service.operate(owner, sim.id, { type: 'advance', seconds: 20 });
    await expect(service.operate(owner, sim.id, { type: 'group', answers: [...answers.slice(0, -1),
      { decisionId: answers.at(-1)!.decisionId, answer: [4] }] })).rejects.toMatchObject({ code: 'invalid-decision-answer' });
    const pending = state(await service.mine(owner, mode)).snapshot.game!.decisions;
    expect(pending).toHaveLength(5);
    expect(pending[0]?.group?.drafts).toEqual([]);
    expect(state(await submit()).snapshot.game!.verdict?.winner).toBe('good');
    expect(state(await submit()).snapshot.game!.verdict?.winner).toBe('good');
  });
});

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

  it('shrinks occupied simulation seats and reuses the displaced actors on expansion', async () => {
    const service = fixture();
    const sim = state(await service.create(owner));
    const roomId = sim.snapshot.room.id;
    const resize = async (seatCount: number) => state(await service.operate(owner, sim.id, {
      type: 'request', actorId: sim.hostId, request: request('room.setSeatCount', { roomId, seatCount }),
    }));
    const full = await resize(7);
    const smaller = await resize(5);
    expect(smaller.snapshot.room.seatCount).toBe(5);
    expect(smaller.snapshot.room.seatIds).toEqual(full.snapshot.room.seatIds!.slice(0, 5));
    for (const actor of full.actors.filter(actor => (actor.seat ?? 0) > 5)) {
      expect(smaller.actors.find(item => item.id === actor.id)?.seat).toBeNull();
    }
    const expanded = await resize(7);
    expect(expanded.actors).toHaveLength(full.actors.length);
    expect(expanded.actors.filter(actor => actor.seat !== null)).toHaveLength(7);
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
    expect(sim.snapshot.game?.grimoire?.records).toBeUndefined();
    expect(sim.snapshot.game?.grimoire?.timeline).toBeUndefined();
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
