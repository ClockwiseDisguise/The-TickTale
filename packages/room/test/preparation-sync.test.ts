import { randomRolePresets, roomConfigurationView } from '../src/preparation.js';
import { createHumanRoom, startTestGame, setTestPreset } from './test-kit.js';
import { nominateInRoomForTest } from './day-test-helpers.js';
import { describe, expect, it } from 'vitest';
import type { AccountId, RoomId } from '@ticktale/core';
import { createInMemoryJoinThrottle, createInMemoryRoomRepository, createRoomManager, type RoomRepository } from '../src/index.js';
import { createTestGameIds, createTestRandom, createTestRegistry, createTestRoomKeyHasher } from './test-kit.js';

async function setup(repository: RoomRepository = createInMemoryRoomRepository()) {
  const registry = createTestRegistry();
  registry.register({ id: 'baron', team: 'minion', hooks: {}, setup: { outsiderDelta: 2 } });
  const manager = createRoomManager({ registry, repository, random: createTestRandom(),
    roomId: () => '100001' as RoomId, gameId: createTestGameIds(), now: () => 1000,
    keys: createTestRoomKeyHasher(), joinThrottle: createInMemoryJoinThrottle() });
  const host = 'host' as AccountId;
  const room = await createHumanRoom(manager, { accountId: host, displayName: '主持' }, { title: '准备同步', roomKey: 'Night-26', seatCount: 5 });
  for (let seat = 1; seat <= 5; seat++) {
    const accountId = `p${seat}` as AccountId;
    await manager.join(room.id, { accountId, displayName: accountId }, 'Night-26');
    await manager.sit(room.id, accountId, seat);
  }
  await manager.setScript(room.id, host, { id: 'test', name: '测试', roles: registry.all().map(role => role.id), minPlayers: 5, maxPlayers: 15 });
  return { manager, host, id: room.id, registry, repository };
}

describe('preparation contract used by the original UI', () => {
  it('选用小剧本时自动缩减空座，拒绝超出自动上限的加座和开局请求', async () => {
    const { manager, host, id } = await setup();
    try {
      await manager.setSeatCount(id, host, 7);
      const roles = ['washerwoman', 'librarian', 'investigator', 'monk', 'slayer', 'butler', 'poisoner', 'imp'];
      const script = { id: 'small', name: '小镇', roles, minPlayers: 5, maxPlayers: 15 };
      const { times } = await manager.getConfiguration(id, host);
      await expect(startTestGame(manager, id, host, { seatCount: 7, script, times,
        rolePresets: roles.filter(role => role !== 'butler').map((role, i) => ({ seat: i + 1, role })),
      }).completed).rejects.toMatchObject({ code: 'invalid-player-count' });
      await manager.setScript(id, host, script);
      expect(await manager.getSetup(id, host)).toMatchObject({ seatCount: 6, script: { maxPlayers: 6 } });
      await expect(manager.addSeat(id, host)).rejects.toMatchObject({ code: 'invalid-player-count' });
      await expect(manager.setSeatCount(id, host, 7)).rejects.toMatchObject({ code: 'invalid-player-count' });
    } finally { manager.dispose(); }
  });

  it('randomizes a Baron-only minion pool using the modified outsider count', async () => {
    const { manager, host, id, registry, repository } = await setup();
    try {
      registry.register({ id: 'saint', team: 'outsider', hooks: {} });
      await manager.setScript(id, host, { id: 'baron', name: '男爵', roles: registry.all().map(role => role.id).filter(id => id !== 'poisoner'), minPlayers: 5, maxPlayers: 15 });
      const room = (await repository.find(id))!;
      const configuration = roomConfigurationView({ ...room, rolePresets: randomRolePresets(room, registry, createTestRandom()) }, registry);
      expect(configuration.readiness.canStart).toBe(true);
      expect(configuration.distribution.current).toEqual({ townsfolk: 1, outsider: 2, minion: 1, demon: 1 });
    } finally { manager.dispose(); }
  });
  it('accepts an entire local draft at start and leaves the lobby untouched on final rejection', async () => {
    const { manager, host, id } = await setup();
    try {
      const before = await manager.getConfiguration(id, host);
      const configuration = { seatCount: 5, script: before.script!, times: { ...before.times, chat: 180 },
        rolePresets: ['washerwoman', 'librarian', 'investigator', 'poisoner', 'imp'].map((role, i) => ({ seat: i + 1, role })) };
      await expect(startTestGame(manager, id, host, { ...configuration, rolePresets: configuration.rolePresets.map(preset => ({ ...preset, role: 'imp' })) }).completed).rejects.toThrow();
      expect(await manager.getConfiguration(id, host)).toEqual(before);
      await expect(startTestGame(manager, id, 'p1' as AccountId, configuration).completed).rejects.toThrow();
      await startTestGame(manager, id, host, configuration).completed;
      expect((await manager.getGameSnapshot(id, host)).view?.players).toEqual(expect.arrayContaining(configuration.rolePresets.map(preset => expect.objectContaining({ seat: preset.seat, role: preset.role }))));
      expect((await manager.getSetup(id, host)).times.chat).toBe(180);
    } finally { manager.dispose(); }
  });



  it('saves times for every viewer, applies them to the real day clock and enforces timing permissions', async () => {
    const { manager, host, id } = await setup();
    try {
      await manager.setTime(id, host, 'chat', 90);
      await manager.setTime(id, host, 'nomination', 20);
      await manager.setTime(id, host, 'debate', 25);
      await expect(manager.setTime(id, 'p1' as AccountId, 'chat', 100)).rejects.toThrow();
      await expect(manager.setTime(id, host, 'chat', 10)).rejects.toThrow();
      expect((await manager.getSetup(id, 'p1' as AccountId)).times.chat).toBe(90);
      for (const [i, role] of ['washerwoman', 'librarian', 'investigator', 'poisoner', 'imp'].entries()) await setTestPreset(manager, id, i + 1, role);
      await startTestGame(manager, id, host).completed;
      await manager.dispatch(id, host, { type: 'enterNight' }).completed;
      await manager.dispatch(id, host, { type: 'enterDay' }).completed;
      expect((await manager.getGameSnapshot(id, host)).phaseDeadline).toBe(91000);
      await manager.setTime(id, host, 'chat', 120);
      expect((await manager.getGameSnapshot(id, host)).phaseDeadline).toBe(121000);
      expect((await manager.getSetup(id, 'p1' as AccountId)).times.chat).toBe(120);
      await manager.dispatch(id, host, { type: 'nominations' }).completed;
      expect((await manager.getGameSnapshot(id, host)).phaseDeadline).toBe(21000);
      await expect(manager.setTime(id, host, 'chat', 180)).rejects.toThrow();
      await nominateInRoomForTest(manager, id, host, 'p1' as AccountId, 2);
      expect((await manager.getGameSnapshot(id, host)).phaseDeadline).toBe(26000);
    } finally { manager.dispose(); }
  });
});

describe('AI speech preparation', () => {
  it('defaults both freshly stored rooms and older room records without speech settings', async () => {
    const repository = createInMemoryRoomRepository();
    let readLegacyRecord = false;
    const { manager, host, id } = await setup({ ...repository, async find(id) {
      const room = await repository.find(id);
      if (room && readLegacyRecord) delete room.aiSpeech;
      return room;
    } });
    try {
      expect((await repository.find(id))?.aiSpeech).toEqual({ preset: 'balanced' });
      readLegacyRecord = true;
      expect((await manager.getSetup(id, 'p1' as AccountId)).aiSpeech).toEqual({ preset: 'balanced' });
      expect((await manager.getConfiguration(id, host)).aiSpeech).toEqual({ preset: 'balanced' });
    } finally { manager.dispose(); }
  });

  it('only lets the room host change speech settings when the human storyteller is a different member', async () => {
    const { manager, host, id } = await setup();
    try {
      const storyteller = 'p1' as AccountId;
      await manager.transferStoryteller(id, host, storyteller);
      await expect(manager.setAiSpeech(id, storyteller, { preset: 'brisk' })).rejects.toMatchObject({ code: 'forbidden' });
      await manager.setAiSpeech(id, host, { preset: 'relaxed' });
      expect((await manager.getConfiguration(id, storyteller)).aiSpeech).toEqual({ preset: 'relaxed' });
    } finally { manager.dispose(); }
  });

  it('stores and projects only the speech gap bounds from typed callers', async () => {
    const { manager, host, id, repository } = await setup();
    try {
      const publicGap = { minSeconds: 0.5, maxSeconds: 4.5, label: 'public chat' };
      const ambientGap = { minSeconds: 8, maxSeconds: 12, label: 'ambient chat' };
      await manager.setAiSpeech(id, host, { preset: 'brisk', publicGap, ambientGap });
      publicGap.minSeconds = 2;
      ambientGap.maxSeconds = 20;

      const expected = {
        preset: 'brisk',
        publicGap: { minSeconds: 0.5, maxSeconds: 4.5 },
        ambientGap: { minSeconds: 8, maxSeconds: 12 },
      };
      expect((await manager.getSetup(id, host)).aiSpeech).toStrictEqual(expected);
      expect((await repository.find(id))?.aiSpeech).toStrictEqual(expected);
    } finally { manager.dispose(); }
  });

  it('saves an independent copy of the selected speech settings and freezes it at game start', async () => {
    const { manager, host, id } = await setup();
    try {
      const before = await manager.get(id, host);
      const publicGap = { minSeconds: 0.5, maxSeconds: 4.5 };
      const saved = await manager.setAiSpeech(id, host, { preset: 'brisk', publicGap });
      expect(saved.version).toBe(before.version + 1);
      publicGap.minSeconds = 3;
      const expected = { preset: 'brisk', publicGap: { minSeconds: 0.5, maxSeconds: 4.5 } } as const;
      expect((await manager.getSetup(id, 'p1' as AccountId)).aiSpeech).toEqual(expected);
      expect((await manager.setAiSpeech(id, host, expected)).version).toBe(saved.version);
      await expect(manager.setAiSpeech(id, host, { preset: 'relaxed', ambientGap: { minSeconds: 3, maxSeconds: 2 } }))
        .rejects.toMatchObject({ code: 'invalid-configuration' });
      for (const [i, role] of ['washerwoman', 'librarian', 'investigator', 'poisoner', 'imp'].entries()) setTestPreset(manager, id, i + 1, role);
      await startTestGame(manager, id, host).completed;
      await expect(manager.setAiSpeech(id, host, { preset: 'balanced' })).rejects.toMatchObject({ code: 'room-started' });
      expect((await manager.getConfiguration(id, host)).aiSpeech).toEqual(expected);
    } finally { manager.dispose(); }
  });
});

it('freezes the complete save admitted before start and rejects a save after start takes the writer', async () => {
  const repository = createInMemoryRoomRepository();
  let saved!: () => void;
  let continueSave!: () => void;
  let hold = false;
  const saving = new Promise<void>(resolve => { saved = resolve; });
  const release = new Promise<void>(resolve => { continueSave = resolve; });
  const { manager, host, id } = await setup({ ...repository, save: async (room, version) => {
    if (hold) { hold = false; saved(); await release; }
    return repository.save(room, version);
  } });
  try {
    const draft = await manager.getConfiguration(id, host);
    const configuration = { seatCount: 5, script: draft.script!, times: draft.times,
      rolePresets: ['washerwoman', 'librarian', 'investigator', 'poisoner', 'imp'].map((role, i) => ({ seat: i + 1, role })) };
    hold = true;
    const save = manager.setDeliveryDelay(id, host, { minSeconds: 5, maxSeconds: 15 });
    await saving;
    const start = manager.startGame(id, host, configuration);
    await expect(manager.setDeliveryDelay(id, host, { minSeconds: 20, maxSeconds: 30 })).rejects.toMatchObject({ code: 'game-busy' });
    continueSave();
    await save;
    await start.completed;
    expect((await manager.getSetup(id, host)).deliveryDelay).toEqual({ minSeconds: 5, maxSeconds: 15 });
    await expect(manager.setDeliveryDelay(id, host, { minSeconds: 0, maxSeconds: 0 })).rejects.toThrow();
  } finally { continueSave(); manager.dispose(); }
});

it('restores the successfully saved range when an admitted game start fails', async () => {
  const { manager, host, id, registry } = await setup();
  try {
    await manager.setDeliveryDelay(id, host, { minSeconds: 5, maxSeconds: 5 });
    registry.register({ id: 'washerwoman', team: 'townsfolk', hooks: { onSetup: async () => { throw new Error('setup failed'); } } });
    for (const [i, role] of ['washerwoman', 'librarian', 'investigator', 'poisoner', 'imp'].entries()) await setTestPreset(manager, id, i + 1, role);
    await expect(startTestGame(manager, id, host).completed).rejects.toThrow('setup failed');
    expect((await manager.get(id, host)).status).toBe('lobby');
    expect((await manager.getSetup(id, host)).deliveryDelay).toEqual({ minSeconds: 5, maxSeconds: 5 });
    await manager.setDeliveryDelay(id, host, { minSeconds: 0, maxSeconds: 0 });
    expect((await manager.getSetup(id, host)).deliveryDelay).toEqual({ minSeconds: 0, maxSeconds: 0 });
  } finally { manager.dispose(); }
});

it('keeps two rooms ranges and publications independent', async () => {
  const registry = createTestRegistry();
  const repository = createInMemoryRoomRepository();
  let nextRoom = 100000;
  let now = 1000;
  const manager = createRoomManager({ registry, repository, random: createTestRandom(),
    roomId: () => String(++nextRoom) as RoomId, gameId: createTestGameIds(), now: () => now,
    keys: createTestRoomKeyHasher(), joinThrottle: createInMemoryJoinThrottle() });
  const rooms: { id: RoomId; host: AccountId }[] = [];
  try {
    for (const index of [0, 1]) {
      const host = `host-${index}` as AccountId;
      const room = await createHumanRoom(manager, { accountId: host, displayName: host }, { title: '独立范围', roomKey: 'Night-26', seatCount: 5 });
      rooms.push({ id: room.id, host });
      for (let seat = 1; seat <= 5; seat++) {
        const accountId = `p-${index}-${seat}` as AccountId;
        await manager.join(room.id, { accountId, displayName: accountId }, 'Night-26');
        await manager.sit(room.id, accountId, seat);
      }
      await manager.setScript(room.id, host, { id: 'test', name: '测试', roles: registry.all().map(role => role.id), minPlayers: 5, maxPlayers: 5 });
      for (const [i, role] of ['washerwoman', 'librarian', 'investigator', 'poisoner', 'imp'].entries()) await setTestPreset(manager, room.id, i + 1, role);
      await manager.setDeliveryDelay(room.id, host, { minSeconds: index * 5, maxSeconds: index * 5 });
      await startTestGame(manager, room.id, host).completed;
      await manager.dispatch(room.id, host, { type: 'enterNight' }).completed;
    }
    const [immediate, delayed] = rooms as [typeof rooms[number], typeof rooms[number]];
    expect((await manager.getSetup(immediate.id, immediate.host)).deliveryDelay).toEqual({ minSeconds: 0, maxSeconds: 0 });
    expect((await manager.getSetup(delayed.id, delayed.host)).deliveryDelay).toEqual({ minSeconds: 5, maxSeconds: 5 });
    const waiting = manager.dispatch(delayed.id, delayed.host, { type: 'enterDay' });
    await waiting.accepted;
    await manager.dispatch(immediate.id, immediate.host, { type: 'enterDay' }).completed;
    expect((await manager.getGameSnapshot(immediate.id, immediate.host)).view?.phase).toBe('day');
    expect((await manager.getGameSnapshot(delayed.id, delayed.host)).view?.phase).toBe('night');
    now += 100_000; manager.tick(); await waiting.completed;
    expect((await manager.getGameSnapshot(delayed.id, delayed.host)).view?.phase).toBe('day');
  } finally { manager.dispose(); }
});

it('saves the whole delivery range publicly and freezes it at start', async () => {
 const {manager,host,id}=await setup();
 try {
  await manager.setDeliveryDelay(id,host,{minSeconds:10,maxSeconds:30});
  await expect(manager.setDeliveryDelay(id,'p1' as AccountId,{minSeconds:0,maxSeconds:0})).rejects.toThrow();
  await expect(manager.setDeliveryDelay(id,host,{minSeconds:30,maxSeconds:10})).rejects.toThrow();
  expect((await manager.getSetup(id,'p1' as AccountId)).deliveryDelay).toEqual({minSeconds:10,maxSeconds:30});
  for(const [i,role] of ['washerwoman','librarian','investigator','poisoner','imp'].entries()) await setTestPreset(manager,id,i+1,role);
  await startTestGame(manager,id,host).completed;
  await expect(manager.setDeliveryDelay(id,host,{minSeconds:0,maxSeconds:0})).rejects.toThrow();
  expect((await manager.getConfiguration(id,host)).deliveryDelay).toEqual({minSeconds:10,maxSeconds:30});
 }finally{manager.dispose();}
});
