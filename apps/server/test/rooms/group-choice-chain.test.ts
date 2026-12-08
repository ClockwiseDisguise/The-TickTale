import { expect, it } from 'vitest';
import { createGameSession } from '@ticktale/room';
import type { AccountId, GameId, RoomId } from '@ticktale/core';
import { createTestRandom, createTestRegistry } from '../../../../packages/room/test/test-kit.js';
import { mapGameSnapshot } from '../../src/application/rooms/view-mapper.js';
import { planPlayerActions, actionCommand } from '../../src/application/ai-player/runtime/room-ai-actions.js';
import { parseDecisionAnswer } from '@ticktale/llm/player';
import type { SnapshotDto } from '@ticktale/protocol';
import { createStorytellerBridge } from '../../src/application/storyteller/storyteller-bridge.js';

it('freezing a sequential group closes every remaining seat before another observer or question runs', async () => {
  const registry = createTestRegistry(); const observed: number[] = []; const questions: number[] = [];
  let results: ReadonlyMap<number, unknown> | undefined;
  registry.register({ id: 'washerwoman', team: 'townsfolk', firstNightOrder: 1, hooks: { onFirstNight: async ctx => {
    results = await ctx.collectChoices({ seats: [1, 2], mode: 'sequential', visibility: 'sealed', prompt: '依次选择',
      beforeEach: async seat => { observed.push(seat); },
      questionFor: seat => { questions.push(seat); return { type: 'option', options: [{ id: 'yes', label: '是' }] }; } });
  } } });
  const game = createGameSession({ roomId: '100001' as RoomId, gameId: 'freeze-all' as GameId, registry, random: createTestRandom() });
  await game.start({ gameId: 'freeze-all' as GameId, script: { roles: ['washerwoman', 'librarian', 'investigator', 'poisoner', 'imp'], minPlayers: 5, maxPlayers: 5 }, seats: ['washerwoman', 'librarian', 'investigator', 'poisoner', 'imp'].map((role, index) => ({ seat: index + 1, role })), options: {spectatorVisibility: 'public'} });
  const night = game.dispatch({ type: 'enterNight' }, { kind: 'storyteller' }); void night.catch(() => {});
  try {
    await expect.poll(() => game.pending[0]?.ownerSeat).toBe(1);
    const initial = mapGameSnapshot(game.snapshot({ kind: 'storyteller' }))!;
    await game.dispatch({ type: 'groupChoiceClock', groupId: initial.decisions[0]!.group!.id, freeze: true }, { kind: 'storyteller' });
    await expect.poll(() => results !== undefined).toBe(true); await night;
    expect([...results!]).toEqual([[1, undefined], [2, undefined]]);
    expect(observed).toEqual([1]); expect(questions).toEqual([1]); expect(game.pending).toEqual([]);
  } finally { game.close(); await night.catch(() => {}); }
});

it('room → protocol → AI keeps one shared countdown, revisable public pointers and timeout abstention without votes', async () => {
  let now = 1000; let results: ReadonlyMap<number, unknown> | undefined;
  const registry = createTestRegistry();
  registry.register({ id: 'washerwoman', team: 'townsfolk', firstNightOrder: 1, hooks: { onFirstNight: async ctx => {
    results = await ctx.collectChoices({ seats: [1, 2, 3], mode: 'parallel', visibility: 'public', prompt: '指向存活玩家',
      timeoutMs: 10_000, mutableUntilDeadline: true, questionFor: () => ({ type: 'player', candidates: ctx.players }) });
  } } });
  const game = createGameSession({ roomId: '100001' as RoomId, gameId: 'groups' as GameId, registry, random: createTestRandom(), now: () => now });
  await game.start({ gameId: 'groups' as GameId, script: { roles: ['washerwoman', 'librarian', 'investigator', 'poisoner', 'imp'], minPlayers: 5, maxPlayers: 5 },
    seats: ['washerwoman', 'librarian', 'investigator', 'poisoner', 'imp'].map((role, index) => ({ seat: index + 1, role })), options: {spectatorVisibility: 'public'} });
  const night = game.dispatch({ type: 'enterNight' }, { kind: 'storyteller' });
  void night.catch(() => {});
  try {
    await expect.poll(() => game.pending.length).toBe(3);
    const snapshot = () => mapGameSnapshot(game.snapshot({ kind: 'player', seat: 1 }))!;
    const initial = snapshot();
    expect(initial.actionCards?.some(card => card.canSubmit && card.decisionId === initial.decisions[0]!.id)).toBe(true);
    expect(initial.decisions[0]).toMatchObject({ deadline: 11000, group: { startedAt: 1000, deadlineAt: 11000, mutableUntilDeadline: true } });
    const plan = planPlayerActions({ room: { status: 'playing' }, setup: {}, game: initial } as SnapshotDto, false, now)[0]!;
    const answer = parseDecisionAnswer({ kind: 'choosePlayers', seats: [2] }, plan.task);
    const command = actionCommand(plan, answer, 'first');
    expect(command.type).toBe('decision.answer');
    if (command.type !== 'decision.answer') throw Error('expected decision');
    game.answer(game.pending[0]!.id, command.answer);
    game.answer(game.pending[0]!.id, [3]);
    now = 7000;
    expect(snapshot().decisions[0]).toMatchObject({ deadline: 11000, group: { ownDraft: 3 } });
    expect(game.snapshot({ kind: 'spectator' }).groupChoices?.[0]?.drafts).toContainEqual({ seat: 1, value: 3 });
    game.dispatch({ type: 'groupChoiceClock', groupId: initial.decisions[0]!.group!.id, deadlineAt: 13000 }, { kind: 'storyteller' });
    now = 11000; game.tick(); expect(game.pending).toHaveLength(3);
    now = 13000; game.tick(); await night;
    expect([...results!]).toEqual([[1, 3], [2, undefined], [3, undefined]]);
    expect(game.snapshot({ kind: 'storyteller' }).voting).toBeNull();
  } finally { game.close(); await night.catch(() => {}); }
});

it('a participating host cannot inspect a sealed opponent answer through drafts, cards or journals', async () => {
  const registry = createTestRegistry();
  registry.register({ id: 'washerwoman', team: 'townsfolk', firstNightOrder: 1, hooks: { onFirstNight: async ctx => {
    await ctx.collectChoices({ seats: [1, 0], mode: 'parallel', visibility: 'sealed', prompt: '盲选',
      questionFor: () => ({ type: 'option', options: [{ id: 'rock', label: '石头' }, { id: 'paper', label: '布' }] }) });
  } } });
  const game = createGameSession({ roomId: '100001' as RoomId, gameId: 'host-blind' as GameId, registry, random: createTestRandom() });
  await game.start({ gameId: 'host-blind' as GameId, script: { roles: ['washerwoman', 'librarian', 'investigator', 'poisoner', 'imp'], minPlayers: 5, maxPlayers: 5 }, seats: ['washerwoman', 'librarian', 'investigator', 'poisoner', 'imp'].map((role, index) => ({ seat: index + 1, role })), options: {spectatorVisibility: 'public'} });
  const night = game.dispatch({ type: 'enterNight' }, { kind: 'storyteller' }); void night.catch(() => {});
  try {
    await expect.poll(() => game.pending.length).toBe(2);
    game.answer(game.pending[0]!.id, 'rock'); await Promise.resolve();
    const host = mapGameSnapshot(game.snapshot({ kind: 'storyteller' }))!;
    expect(host.groupChoices?.[0]).not.toHaveProperty('drafts');
    expect(host.actionCards?.some(card => card.content.type === 'statement' && card.content.text === '石头')).toBe(false);
    expect(game.getStorytellerContext().journal.some(entry => entry.event.type === 'group-choice.resolved')).toBe(false);
    expect(host.decisions[0]).toMatchObject({ ownerSeat: 0, canAnswer: true });
    game.answer(game.pending[0]!.id, 'paper', true); await night;
  } finally { game.close(); await night.catch(() => {}); }
});

it('option decisions carry only authorized teammate drafts through protocol and standard AI ability choices', async () => {
  const registry = createTestRegistry();
  registry.register({ id: 'washerwoman', team: 'townsfolk', firstNightOrder: 1, hooks: { onFirstNight: async ctx => {
    await ctx.collectChoices({ seats: [1, 2], mode: 'parallel', visibility: 'sealed', shareDrafts: true, prompt: '协商',
      questionFor: () => ({ type: 'option', options: [{ id: 'keep', label: '照看' }, { id: 'pass', label: '交出' }] }) });
  } } });
  const game = createGameSession({ roomId: '100001' as RoomId, gameId: 'drafts' as GameId, registry, random: createTestRandom() });
  await game.start({ gameId: 'drafts' as GameId, script: { roles: ['washerwoman', 'librarian', 'investigator', 'poisoner', 'imp'], minPlayers: 5, maxPlayers: 5 }, seats: ['washerwoman', 'librarian', 'investigator', 'poisoner', 'imp'].map((role, index) => ({ seat: index + 1, role })), options: {spectatorVisibility: 'public'} });
  const night = game.dispatch({ type: 'enterNight' }, { kind: 'storyteller' });
  void night.catch(() => {});
  try {
    await expect.poll(() => game.pending.length).toBe(2);
    const first = game.pending[0]!; game.answer(first.id, 'keep');
    const own = mapGameSnapshot(game.snapshot({ kind: 'player', seat: 2 }))!;
    expect(own.decisions[0]).toMatchObject({ type: 'chooseOption', options: [{ id: 'keep', label: '照看' }, { id: 'pass', label: '交出' }], group: { drafts: [{ seat: 1, value: 'keep' }] } });
    expect(game.snapshot({ kind: 'player', seat: 3 }).groupChoices).toEqual([]);
    const plan = planPlayerActions({ room: { status: 'playing' }, setup: {}, game: own } as SnapshotDto, false, 0)[0]!;
    expect(plan.task).toMatchObject({ kind: 'ability', group: { drafts: [{ seat: 1, value: 'keep' }] } });
    const answer = parseDecisionAnswer({ kind: 'ability', optionId: 'keep' }, plan.task);
    expect(actionCommand(plan, answer, 'second')).toMatchObject({ type: 'decision.answer', answer: 'keep' });
    game.answer(game.pending[0]!.id, 'keep'); await night;
  } finally { game.close(); await night.catch(() => {}); }
});

it('host zero uses the standard automated storyteller bridge and serialized future participants remain undisclosed', async () => {
  const registry = createTestRegistry(); let stage = 0;
  registry.register({ id: 'washerwoman', team: 'townsfolk', firstNightOrder: 1, hooks: { onFirstNight: async ctx => {
    await ctx.collectChoices({ seats: [0, 2], mode: 'sequential', visibility: 'sealed', prompt: '对决', beforeEach: async () => { stage++; },
      questionFor: () => ({ type: 'option', options: [{ id: 'rock', label: '石头' }, { id: 'paper', label: '布' }] }) });
  } } });
  let release!: () => void; const blocked = new Promise<void>(resolve => { release = resolve; });
  const bridge = createStorytellerBridge({ decide: (async (question: import('@ticktale/core').StorytellerQuestion) => {
    await blocked;
    if (question.type !== 'freeform') throw Error('expected bounded freeform');
    return question.schema.parse('rock');
  }) as import('@ticktale/core').Storyteller['decide'] });
  const game = createGameSession({ roomId: '100001' as RoomId, gameId: 'host-zero' as GameId, registry, random: createTestRandom(),
    automatedHost: true, decideStoryteller: bridge });
  await game.start({ gameId: 'host-zero' as GameId, script: { roles: ['washerwoman', 'librarian', 'investigator', 'poisoner', 'imp'], minPlayers: 5, maxPlayers: 5 }, seats: ['washerwoman', 'librarian', 'investigator', 'poisoner', 'imp'].map((role, index) => ({ seat: index + 1, role })), options: {spectatorVisibility: 'public'} });
  const night = game.dispatch({ type: 'enterNight' }, { kind: 'storyteller' }); void night.catch(() => {});
  try {
    await expect.poll(() => game.pending[0]?.ownerSeat).toBe(0);
    expect(mapGameSnapshot(game.snapshot({ kind: 'storyteller' }))!.decisions[0]).toMatchObject({ ownerSeat: 0 });
    expect(game.snapshot({ kind: 'player', seat: 2 }).groupChoices).toEqual([]);
    expect(stage).toBe(1); release();
    await expect.poll(() => game.pending[0]?.ownerSeat).toBe(2);
    expect(stage).toBe(2);
    expect(game.seatHistory(2, 'p2' as AccountId).some(event => event.kind === 'journal' && event.entry.event.type === 'group-choice.resolved')).toBe(false);
    game.answer(game.pending[0]!.id, 'paper'); await night;
  } finally { release(); game.close(); await night.catch(() => {}); }
});
