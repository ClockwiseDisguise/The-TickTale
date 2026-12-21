import { expect, it } from 'vitest';
import type { AccountId, CharacterPlugin, GameId, RoomId } from '@ticktale/core';
import { gameActionSchema } from '@ticktale/protocol';
import { jinweijun } from '../../characters/src/minions/jinweijun.js';
import { createGameSession, createInMemoryJoinThrottle, createInMemoryRoomRepository, createRoomManager,
  type GameSession } from '../src/index.js';
import { createTestGameIds, createTestRandom, createTestRegistry, createTestRoomKeyHasher } from './test-kit.js';
import { nominateForTest } from './day-test-helpers.js';

const host = { kind: 'storyteller' } as const;
const viewer = { kind: 'player', seat: 4 } as const;
const roles = ['washerwoman', 'librarian', 'investigator', 'monk', 'slayer', 'jinweijun', 'imp'];
const witness = (phase: 'day' | 'night', at = 1000) => ({ type: 'judgeMadness', intentId: `witness-${at}`, target: 3,
  evidence: '别犹豫了，请大家处决我吧。', speech: { kind: 'witness', at, round: 1, phase } } as const);

async function table(...extra: CharacterPlugin[]) {
  const registry = createTestRegistry();
  registry.register(jinweijun);
  for (const plugin of extra) registry.register(plugin);
  let time = 1000;
  const members = roles.map((_, index) => ({ accountId: `p${index + 1}` as AccountId, seat: index + 1, displayName: `玩家${index + 1}` }));
  const game = createGameSession({ roomId: '100001' as RoomId, gameId: 'game-1' as GameId, now: () => time,
    registry, members, random: createTestRandom(), deliveryDelay: { minSeconds: 0, maxSeconds: 0 } });
  await game.start({ gameId: game.gameId, script: { roles, minPlayers: 7, maxPlayers: 7 },
    seats: roles.map((role, index) => ({ seat: index + 1, role })), options: { spectatorVisibility: 'public' } });
  function say(seq: number, body: string) {
    game.recordChat({ seq, at: time, body, sender: members[2]! });
    return { type: 'judgeMadness', intentId: `speech-${seq}`, target: 3, evidence: body, speech: { kind: 'public', seq } } as const;
  }
  return { game, say, advance: (ms: number) => { time += ms; game.tick(); } };
}

async function question(game: GameSession) {
  await expect.poll(() => game.pending[0]?.id).toBeTruthy();
  return game.pending[0]!;
}

it('inserts a witnessed first-night execution, announces only this target before the next wake, and preserves the day ballot', async () => {
  const { game } = await table(
    { id: 'washerwoman', team: 'townsfolk', firstNightOrder: 1, hooks: { onFirstNight: async ctx => {
      await ctx.storyteller.decide({ type: 'chooseAlignment', prompt: '当前行动' });
      await ctx.kill(ctx.players[4]!);
    } } },
    { id: 'investigator', team: 'townsfolk', firstNightOrder: 2, hooks: { onFirstNight: async () => { throw Error('dead seat woke'); } } },
    { id: 'librarian', team: 'townsfolk', firstNightOrder: 3, hooks: { onFirstNight: async ctx => {
      await ctx.storyteller.decide({ type: 'chooseAlignment', prompt: '下一位' });
    } } },
  );
  try {
    const night = game.dispatch({ type: 'enterNight' }, host);
    const first = await question(game);
    const report = witness('night');
    gameActionSchema.parse(report);
    const review = game.dispatch(report, host);
    expect(game.snapshot(host).immediateMadness?.queued).toBe(true);
    expect(game.snapshot(viewer).immediateMadness).toBeUndefined();
    game.answer(first.id, 'good', true);
    const ruling = await question(game);
    expect(ruling.question).toMatchObject({ roleId: 'jinweijun', form: { type: 'madness', immediate: true, player: { seat: 3 }, evidence: report.evidence } });
    expect(game.snapshot(viewer).decisions).toEqual([]);
    game.answer(ruling.id, { execute: true }, true);
    await review;
    const next = await question(game);
    expect(next.question).toMatchObject({ prompt: '下一位' });
    expect(game.state.dayState.executedToday).toBe(false);
    const seen = game.snapshot(viewer);
    expect(seen.view?.players.filter(p => !p.alive).map(p => p.seat)).toEqual([3]);
    const entries = game.journalPage(viewer, { afterOffset: 0, limit: 100, epoch: seen.journalEpoch }).entries;
    expect(entries.filter(e => e.event.type === 'execution.resolved')).toMatchObject([
      { phase: 'night', audience: { kind: 'public' }, event: { seat: 3, died: true } },
    ]);
    expect(JSON.stringify(entries)).not.toContain('jinweijun');
    expect(JSON.stringify(entries)).not.toContain(report.evidence);
    game.answer(next.id, 'good', true);
    await night;
    await game.dispatch({ type: 'enterDay' }, host);
    expect(game.snapshot(viewer).dawn?.deaths).toEqual([5]);
    await expect(game.dispatch({ ...report, intentId: 'replay' }, host)).rejects.toThrow();
    await game.dispatch({ type: 'nominations' }, host);
    await nominateForTest(game, { type: 'nominate', nominee: 2 }, { kind: 'player', seat: 1 });
    const ballot = game.dispatch({ type: 'startVote' }, host);
    await expect.poll(() => game.snapshot(host).voting?.id).toBeTruthy();
    const vote = game.snapshot(host).voting!;
    for (const seat of vote.order) {
      if (![3, 5].includes(seat)) game.setVote(seat, vote.id, true, false);
      game.advanceVote(vote.id);
    }
    await ballot;
    await game.dispatch({ type: 'endNominations' }, host);
    await game.dispatch({ type: 'execute' }, host);
    expect(game.state.players[1]!.alive).toBe(false);
    expect(game.state.dayState.executedToday).toBe(true);
  } finally { game.close(); }
});

it('closes the suspended night exactly once if the resulting execution ends the game', async () => {
  const { game } = await table(
    { id: 'washerwoman', team: 'townsfolk', firstNightOrder: 1, hooks: { onFirstNight: async ctx => {
      await ctx.storyteller.decide({ type: 'chooseAlignment', prompt: '当前行动' });
    } } },
    { id: 'librarian', team: 'townsfolk', firstNightOrder: 2, hooks: { onFirstNight: async () => { throw Error('night continued'); } } },
  );
  try {
    const night = game.dispatch({ type: 'enterNight' }, host);
    const first = await question(game);
    const review = game.dispatch({ ...witness('night'), target: 7 }, host);
    game.answer(first.id, 'good', true);
    game.answer((await question(game)).id, { execute: true }, true);
    await Promise.all([night, review]);
    expect(game.lifecycle).toBe('ended');
    expect(game.state.verdict?.winner).toBe('good');
    expect(game.state.journal.entries.filter(e => e.event.type === 'game.ended')).toHaveLength(1);
  } finally { game.close(); }
});

it('requires a current, attributable utterance, rechecks retractions and expiry during a ruling, and consumes a reprieve', async () => {
  const { game, advance, say } = await table();
  try {
    await game.dispatch({ type: 'enterNight' }, host);
    await game.dispatch({ type: 'enterDay' }, host);
    const first = say(1, '请大家处决我');
    await expect(game.dispatch(first, viewer)).rejects.toThrow();
    await expect(game.dispatch({ ...first, target: 4 }, host)).rejects.toThrow();
    await expect(game.dispatch({ ...first, evidence: '篡改' }, host)).rejects.toThrow();
    await game.dispatch({ ...first, speech: undefined, intentId: 'plain' }, host);
    expect(game.pending).toEqual([]);
    const review = game.dispatch(first, host);
    const decision = await question(game);
    expect(game.snapshot(viewer).operation).toBeUndefined();
    say(2, '等等，我要活下去！');
    game.answer(decision.id, { execute: true }, true);
    await review;
    await expect(game.dispatch({ ...first, intentId: 'replay' }, host)).rejects.toThrow();
    const expired = say(3, '请投我');
    const work = game.dispatch(expired, host);
    await question(game);
    advance(30_001);
    await work;
    expect(game.pending).toEqual([]);
    await expect(game.dispatch({ ...expired, intentId: 'later' }, host)).rejects.toThrow();
    const reprieved = say(4, '今天就让我死吧');
    const reprieve = game.dispatch(reprieved, host);
    game.answer((await question(game)).id, { execute: false }, true);
    await reprieve;
    await game.dispatch(reprieved, host);
    await expect(game.dispatch({ ...reprieved, intentId: 'again' }, host)).rejects.toThrow();
    expect(game.state.players[2]!.alive).toBe(true);
    expect(game.state.dayState.executedToday).toBe(false);
    expect(game.state.journal.entries.some(e => e.event.type === 'execution.resolved')).toBe(false);
  } finally { game.close(); }
});

it('uses the day execution even if the death is prevented, without invoking unrelated madness roles', async () => {
  const { game, say } = await table({ id: 'monk', team: 'townsfolk', hooks: {
    onMadness: async () => { throw Error('ordinary madness triggered'); },
    onBeforeExecutionDeath: async () => ({ preventDeath: true }),
  } });
  try {
    await game.dispatch({ type: 'enterNight' }, host);
    await game.dispatch({ type: 'enterDay' }, host);
    const action = game.dispatch(say(1, '求大家处决我'), host);
    game.answer((await question(game)).id, { execute: true }, true);
    await action;
    expect(game.snapshot(host)).toMatchObject({ executedToday: true, executionResolved: true, dayStage: 'complete' });
    expect(game.state.players[2]!.alive).toBe(true);
    expect(game.snapshot(host).immediateMadness).toBeUndefined();
    await expect(game.dispatch(witness('day'), host)).rejects.toThrow();
  } finally { game.close(); }
});

it('AI host reviews only visible speech and can decline a keyword match', async () => {
  const registry = createTestRegistry();
  registry.register(jinweijun);
  let now = 1000;
  const questions: unknown[] = [];
  const manager = createRoomManager({
    registry, now: () => now, random: createTestRandom(), roomId: () => '123456' as RoomId, gameId: createTestGameIds(),
    repository: createInMemoryRoomRepository(), keys: createTestRoomKeyHasher(), joinThrottle: createInMemoryJoinThrottle(),
    aiAvailable: async () => true,
    decideStoryteller: (_id, _owner, context) => async decision => {
      questions.push({ question: decision.question, statements: context().publicStatements });
      return { execute: false };
    },
  });
  const actor = 'p1' as AccountId;
  try {
    const { id } = await manager.create({ accountId: actor, displayName: '房主' }, { title: '即时裁定', roomKey: 'test-key' });
    await manager.chooseStoryteller(id, actor, 'ai');
    await manager.sit(id, actor, 1);
    await manager.setScript(id, actor, { id: 'custom', name: '禁卫军', roles: roles.filter((_, i) => i !== 3 && i !== 4), minPlayers: 5, maxPlayers: 5 });
    for (let seat = 2; seat <= 5; seat++) {
      const accountId = `p${seat}` as AccountId;
      await manager.join(id, { accountId, displayName: accountId }, 'test-key');
      await manager.sit(id, accountId, seat);
    }
    await manager.startGame(id, actor).completed;
    const read = () => manager.getGameSnapshot(id, actor);
    manager.tick(); now += 2001; manager.tick();
    await expect.poll(async () => (await read()).lifecycle).toBe('running');
    manager.tick(); now += 2001; manager.tick();
    await expect.poll(async () => (await read()).view?.phase).toBe('day');
    await manager.chatSend(id, actor, { kind: 'direct', peerAccountId: 'p2' as AccountId }, '私下说请投我');
    manager.tick();
    await manager.chatSend(id, actor, { kind: 'public' }, '我只是在转述“请投我”');
    manager.tick();
    await expect.poll(() => questions.length).toBe(1);
    await expect.poll(async () => (await read()).busy).toBe(false);
    expect(questions).toMatchObject([{ question: { roleId: 'jinweijun', form: { evidence: '我只是在转述“请投我”', player: { seat: 1 } } } }]);
    expect(JSON.stringify(questions)).not.toContain('私下说');
    expect((await read()).executedToday).toBe(false);
    expect((await read()).immediateMadness).toBeUndefined();
  } finally { manager.dispose(); }
});
