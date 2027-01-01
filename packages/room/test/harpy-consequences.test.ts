import { describe, expect, it } from 'vitest';
import type { AccountId, CharacterPlugin, GameId, RoomId } from '@ticktale/core';
import { harpy } from '../../characters/src/minions/harpy.js';
import { vigormortis } from '../../characters/src/demons/vigormortis.js';
import {
  createGameSession, createInMemoryJoinThrottle, createInMemoryRoomRepository,
  createRoomCommandQueue, createRoomManager,
} from '../src/index.js';
import type { GameSession, RoomManager } from '../src/index.js';
import {
  createHumanRoom, createTestGameIds, createTestRandom, createTestRegistry,
  createTestRoomKeyHasher, setTestPreset, startTestGame,
} from './test-kit.js';
import { nominateForTest, nominateInRoomForTest } from './day-test-helpers.js';

const ST = { kind: 'storyteller' } as const;
const HOST = 'host' as AccountId;
const ROLES = ['washerwoman', 'librarian', 'investigator', 'monk', 'slayer', 'harpy', 'imp'] as const;
const ruling = (id = 'madness', target = 2) => ({ type: 'judgeMadness', target, evidence: '', intentId: id } as const);
const registry = () => { const value = createTestRegistry(); value.register(harpy); return value; };

async function answerSession(game: GameSession, kind: string, answer: unknown, work: Promise<unknown>) {
  await Promise.race([work, expect.poll(() => game.pending.some(value => value.kind === kind)).toBe(true)]);
  const question = game.pending.find(value => value.kind === kind);
  if (!question) throw new Error('operation finished without its expected decision');
  game.answer(question.id, answer, kind === 'storyteller');
}

async function session(marks = [2, 3], demon: 'imp' | 'vigormortis' = 'imp') {
  const plugins = registry();
  plugins.register(vigormortis);
  const roles = demon === 'imp' ? ROLES : [...ROLES.slice(0, 6), demon, 'juggler'];
  const game = createGameSession({ roomId: '100001' as RoomId, gameId: 'game-1' as GameId,
    registry: plugins, random: createTestRandom(), deliveryDelay: { minSeconds: 0, maxSeconds: 0 } });
  await game.start({ gameId: game.gameId, script: { roles: [...roles], minPlayers: roles.length, maxPlayers: roles.length },
    seats: roles.map((role, index) => ({ seat: index + 1, role })), options: { spectatorVisibility: 'public' } });
  const night = game.dispatch({ type: 'enterNight' }, ST);
  await answerSession(game, 'choose', marks, night);
  await answerSession(game, 'storyteller', { confirmed: true }, night);
  await night; await game.dispatch({ type: 'enterDay' }, ST);
  return game;
}

async function finishVote(game: GameSession, favor = false) {
  const work = game.dispatch({ type: 'startVote' }, ST);
  await expect.poll(() => game.snapshot(ST).voting?.id).toBeTruthy();
  const vote = game.snapshot(ST).voting!;
  for (const seat of vote.order) {
    if (favor) game.setVote(seat, vote.id, true, false);
    game.advanceVote(vote.id);
  }
  await work;
}

describe('Harpy consequences through the room session', () => {
  it('亡骨魔杀死鹰身女妖后，只给说书人展示仍可裁定的最新指认', async () => {
    const game = await session([2, 3], 'vigormortis');
    try {
      await game.dispatch({ type: 'endDay' }, ST);
      const night = game.dispatch({ type: 'enterNight' }, ST);
      await answerSession(game, 'choose', [3, 4], night);
      await answerSession(game, 'storyteller', { confirmed: true }, night);
      await answerSession(game, 'choose', [6], night);
      await answerSession(game, 'storyteller', { confirmed: true }, night);
      await answerSession(game, 'storyteller', [5], night);
      await night;
      await game.dispatch({ type: 'enterDay' }, ST);
      expect(game.state.players.find(p => p.seat === 6)?.alive).toBe(false);
      expect(game.snapshot(ST).madnessTasks).toEqual([{ sourceSeat: 6, target: 3, accused: 4 }]);
      expect(game.snapshot({ kind: 'player', seat: 2 }).madnessTasks).toBeUndefined();
      expect(game.snapshot({ kind: 'spectator' }).madnessTasks).toBeUndefined();
      const work = game.dispatch(ruling('harpy', 3), ST);
      await answerSession(game, 'storyteller', [4], work);
      await work;
      expect(game.state.players.find(p => p.seat === 4)?.alive).toBe(false);
    } finally { game.close(); }
  });

  it('鹰身女妖普通死亡后不再展示旧指认', async () => {
    const game = await session();
    try {
      expect(game.snapshot(ST).madnessTasks).toEqual([{ sourceSeat: 6, target: 2, accused: 3 }]);
      await game.dispatch({ type: 'storytellerKill', target: 6 }, ST);
      expect(game.snapshot(ST).madnessTasks).toEqual([]);
    } finally { game.close(); }
  });

  it('admits a storyteller judgment during debate and preserves the accepted nomination and later nominations', async () => {
    const game = await session();
    try {
      await game.dispatch({ type: 'nominations' }, ST);
      await nominateForTest(game, { type: 'nominate', nominee: 3 }, { kind: 'player', seat: 1 });
      const accepted = { ...game.state.dayState.acceptedNomination! };
      const work = game.dispatch(ruling(), ST);
      await answerSession(game, 'storyteller', [3], work); await work;
      expect(game.snapshot(ST)).toMatchObject({ lifecycle: 'running', dayStage: 'debate', executionResolved: false, pendingNomination: { nominator: 1, nominee: 3 } });
      expect(game.state.dayState.acceptedNomination).toEqual(accepted);
      for (const viewer of [{ kind: 'spectator' } as const, { kind: 'player', seat: 4 } as const]) {
        expect(game.snapshot(viewer).view?.players.find(player => player.seat === 3)?.alive).toBe(false);
      }
      await finishVote(game);
      expect(game.snapshot(ST)).toMatchObject({ dayStage: 'nominations', executionResolved: false });
      expect(game.state.dayState.nominations).toMatchObject([{ nominator: 1, nominee: 3, result: 'rejected' }]);
      await nominateForTest(game, { type: 'nominate', nominee: 5 }, { kind: 'player', seat: 4 });
      expect(game.snapshot(ST).dayStage).toBe('debate');
      expect(game.state.dayState.executedToday).toBe(false);
    } finally { game.close(); }
  });

  it('publishes direct deaths after a normal execution and replays the completed judgment once', async () => {
    const game = await session();
    try {
      await game.dispatch({ type: 'nominations' }, ST);
      await nominateForTest(game, { type: 'nominate', nominee: 5 }, { kind: 'player', seat: 1 });
      await finishVote(game, true);
      await game.dispatch({ type: 'endNominations' }, ST); await game.dispatch({ type: 'execute' }, ST);
      const work = game.dispatch(ruling(), ST);
      await answerSession(game, 'storyteller', [3], work); await work;
      expect(game.snapshot({ kind: 'spectator' })).toMatchObject({ lifecycle: 'running', dayStage: 'complete', executionResolved: true,
        view: { players: expect.arrayContaining([expect.objectContaining({ seat: 3, alive: false }), expect.objectContaining({ seat: 5, alive: false })]) } });
      expect(game.state.journal.entries.filter(entry => entry.event.type === 'execution.resolved')).toHaveLength(1);
      const count = game.state.journal.entries.length;
      await game.dispatch(ruling(), ST); expect(game.state.journal.entries).toHaveLength(count);
      await expect(game.dispatch({ ...ruling(), evidence: 'changed' }, ST)).rejects.toThrow('已用于其他内容');
    } finally { game.close(); }
  });

  it('keeps direct consequences available after dusk without creating an execution', async () => {
    const game = await session();
    try {
      await game.dispatch({ type: 'endDay' }, ST);
      const work = game.dispatch(ruling(), ST);
      await answerSession(game, 'storyteller', [2, 3], work); await work;
      expect(game.snapshot(ST)).toMatchObject({ lifecycle: 'running', dayStage: 'complete', executionResolved: true });
      expect(game.state.dayState).toMatchObject({ dayEnded: true, executedToday: false });
      expect(game.state.journal.entries.some(entry => entry.event.type === 'execution.resolved')).toBe(false);
      expect(game.snapshot({ kind: 'spectator' }).view?.players.filter(player => !player.alive).map(player => player.seat)).toEqual([2, 3]);
    } finally { game.close(); }
  });
});

async function managerRoom(marks = [2, 3], extra: readonly CharacterPlugin[] = []) {
  const plugins = registry();
  for (const plugin of extra) plugins.register(plugin);
  const manager = createRoomManager({ repository: createInMemoryRoomRepository(), queue: createRoomCommandQueue(),
    registry: plugins, random: createTestRandom(), roomId: () => '100001' as RoomId, gameId: createTestGameIds(), now: () => 1000,
    keys: createTestRoomKeyHasher(), joinThrottle: createInMemoryJoinThrottle() });
  let room = await createHumanRoom(manager, { accountId: HOST, displayName: '主持' }, { title: '疯狂后果', roomKey: 'Night-26', seatCount: 7 });
  for (let seat = 1; seat <= 7; seat++) {
    const accountId = `p${seat}` as AccountId;
    await manager.join(room.id, { accountId, displayName: accountId }, 'Night-26');
    room = await manager.sit(room.id, accountId, seat);
  }
  await manager.setScript(room.id, HOST, { id: 'custom', name: 'Custom', roles: [...ROLES, 'gossip', 'artist', 'fisherman'], minPlayers: 7, maxPlayers: 7 });
  for (const [index, role] of ROLES.entries()) await setTestPreset(manager, room.id, index + 1, role);
  await startTestGame(manager, room.id, HOST).completed;
  const night = manager.dispatch(room.id, HOST, { type: 'enterNight' });
  await night.accepted;
  for (const [kind, answer] of [['choose', marks], ['storyteller', { confirmed: true }]] as const) {
    await expect.poll(async () => (await manager.pendingDecisions(room.id, HOST)).some(value => value.kind === kind)).toBe(true);
    const question = (await manager.pendingDecisions(room.id, HOST)).find(value => value.kind === kind)!;
    await manager.answerDecision(room.id, kind === 'choose' ? 'p6' as AccountId : HOST, question.id, answer);
  }
  await night.completed; await manager.dispatch(room.id, HOST, { type: 'enterDay' }).completed;
  await manager.dispatch(room.id, HOST, { type: 'nominations' }).completed;
  await nominateInRoomForTest(manager, room.id, HOST, 'p1' as AccountId, 5);
  return { manager, roomId: room.id };
}

async function answerManagerRuling(manager: RoomManager, roomId: RoomId, selected: readonly number[], work: Promise<unknown>) {
  await Promise.race([work, expect.poll(async () => (await manager.pendingDecisions(roomId, HOST)).some(value => value.kind === 'storyteller')).toBe(true)]);
  const question = (await manager.pendingDecisions(roomId, HOST)).find(value => value.kind === 'storyteller');
  if (!question) throw new Error('judgment finished without a ruling');
  await manager.answerDecision(roomId, HOST, question.id, selected);
}

describe('storyteller madness during a manager-owned ballot', () => {
  it('closes a ballot without tallying or scheduling another execution when a generic judgment executes', async () => {
    const execution: CharacterPlugin = { id: 'washerwoman', team: 'townsfolk', hooks: {
      onMadness: async (ctx, event) => {
        if (event.executionAllowed === false) return;
        const selected = await ctx.storyteller.decide({ type: 'choosePlayer', prompt: '选择立即处决目标',
          candidates: [{ seat: 4, alive: true }], count: { min: 1, max: 1 } });
        return { immediateExecution: selected[0]! };
      },
    } };
    const { manager, roomId } = await managerRoom([2, 3], [execution]);
    try {
      const ballot = manager.dispatch(roomId, HOST, { type: 'startVote' }); await ballot.accepted;
      await expect.poll(async () => (await manager.getGameSnapshot(roomId, HOST)).voting?.id).toBeTruthy();
      const judgment = manager.dispatch(roomId, HOST, ruling('execution')); await judgment.accepted;
      await answerManagerRuling(manager, roomId, [4], judgment.completed);
      await judgment.completed; await ballot.completed;
      const after = await manager.getGameSnapshot(roomId, HOST);
      expect(after).toMatchObject({ lifecycle: 'running', dayStage: 'complete', executionResolved: true, voting: null });
      expect(after.view?.players.find(player => player.seat === 4)?.alive).toBe(false);
      expect(after.pendingNomination).toBeUndefined();
      expect(await manager.pendingDecisions(roomId, HOST)).toEqual([]);
      const page = await manager.getGameJournal(roomId, HOST, 0, after.journalEpoch, 500);
      expect(page.entries.filter(entry => entry.event.type === 'execution.resolved')).toHaveLength(1);
      expect(page.entries.some(entry => entry.event.type === 'vote.cast')).toBe(false);
      await expect(manager.dispatch(roomId, HOST, { type: 'execute' }).completed).rejects.toThrow();
    } finally { manager.dispose(); }
  });

  it('uses the ballot writer, pauses voting, deduplicates judgments and resumes the existing vote', async () => {
    const { manager, roomId } = await managerRoom();
    try {
      const ballot = manager.dispatch(roomId, HOST, { type: 'startVote' }); await ballot.accepted;
      await expect.poll(async () => (await manager.getGameSnapshot(roomId, HOST)).voting?.id).toBeTruthy();
      const before = (await manager.getGameSnapshot(roomId, HOST)).voting!;
      const judgment = manager.dispatch(roomId, HOST, ruling()); await judgment.accepted;
      const duplicate = manager.dispatch(roomId, HOST, ruling()); await duplicate.accepted;
      await expect.poll(async () => (await manager.getGameSnapshot(roomId, 'p4' as AccountId)).voting?.writePaused).toBe(true);
      await expect(manager.advanceVote(roomId, HOST, before.id)).rejects.toThrow();
      await expect(manager.dispatch(roomId, 'p2' as AccountId, ruling('unauthorized')).completed).rejects.toThrow();
      await expect(manager.dispatch(roomId, HOST, ruling('second-writer')).completed).rejects.toThrow();
      await answerManagerRuling(manager, roomId, [3], judgment.completed);
      await judgment.completed; await duplicate.completed;
      expect((await manager.getGameSnapshot(roomId, HOST)).voting).toMatchObject({ id: before.id, cursor: before.cursor, threshold: before.threshold });
      expect((await manager.getGameSnapshot(roomId, 'p4' as AccountId)).view?.players.find(player => player.seat === 3)?.alive).toBe(false);
      for (const _seat of before.order) await manager.advanceVote(roomId, HOST, before.id);
      await ballot.completed;
      const after = await manager.getGameSnapshot(roomId, HOST);
      expect(after).toMatchObject({ lifecycle: 'running', dayStage: 'nominations', executionResolved: false, voting: null });
      await nominateInRoomForTest(manager, roomId, HOST, 'p4' as AccountId, 2);
      expect((await manager.getGameSnapshot(roomId, HOST)).dayStage).toBe('debate');
    } finally { manager.dispose(); }
  });

  it('finishes the whole death batch and closes an active ballot when the Demon dies', async () => {
    const { manager, roomId } = await managerRoom([7, 6]);
    try {
      const ballot = manager.dispatch(roomId, HOST, { type: 'startVote' }); await ballot.accepted;
      await expect.poll(async () => (await manager.getGameSnapshot(roomId, HOST)).voting?.id).toBeTruthy();
      const judgment = manager.dispatch(roomId, HOST, ruling('terminal', 7)); await judgment.accepted;
      await answerManagerRuling(manager, roomId, [7, 6], judgment.completed);
      expect(await judgment.completed).toMatchObject({ ended: true, verdict: { winner: 'good', reason: 'all-demons-dead' } });
      await ballot.completed;
      expect(await manager.getGameSnapshot(roomId, 'p4' as AccountId)).toMatchObject({ lifecycle: 'ended', voting: null,
        view: { players: expect.arrayContaining([expect.objectContaining({ seat: 7, alive: false }), expect.objectContaining({ seat: 6, alive: false })]) } });
      expect(await manager.pendingDecisions(roomId, HOST)).toEqual([]);
      expect(await manager.dispatch(roomId, HOST, ruling('terminal', 7)).completed).toMatchObject({ ended: true });
    } finally { manager.dispose(); }
  });
});
