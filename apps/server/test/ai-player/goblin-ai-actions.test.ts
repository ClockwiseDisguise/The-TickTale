import { describe, expect, it } from 'vitest';
import type { AccountId, RoomId } from '@ticktale/core';
import type { SnapshotDto } from '@ticktale/protocol';
import { createInMemoryJoinThrottle, createInMemoryRoomRepository, createRoomManager } from '@ticktale/room';
import { goblin } from '../../../../packages/characters/src/minions/goblin.js';
import { nominateInRoomForTest, reviewDeclarationInRoomForTest } from '../../../../packages/room/test/day-test-helpers.js';
import { createHumanRoom, createTestGameIds, createTestRandom, createTestRegistry, createTestRoomKeyHasher, setTestPreset, startTestGame } from '../../../../packages/room/test/test-kit.js';
import { actionCommand, createSeatActionBindings, defaultAnswer, planPlayerActions } from '../../src/application/ai-player/runtime/room-ai-actions.js';
import { mapGameSnapshot } from '../../src/application/rooms/view-mapper.js';
import { declarationClock } from '../support/declaration-clock.js';

function snapshot(role: string | null = 'goblin', alive = true): SnapshotDto {
  return {
    room: { status: 'playing' }, setup: { script: { roles: ['goblin', 'washerwoman', 'poisoner', 'imp'] } }, roles: [],
    game: {
      id: 'goblin-ai', lifecycle: 'running', busy: false, phase: 'day', dayNumber: 3, dayStage: 'debate',
      phaseDeadline: 30_000, pendingNomination: { nominator: 2, nominee: 1 },
      self: { seat: 1, role, alignment: 'good', usedDeclarationsToday: [] },
      players: [{ seat: 1, alive }, { seat: 2, alive: true }, { seat: 3, alive: false }],
      journalHead: 0, journalEpoch: 'public', actions: [], decisions: [], voting: null, nominations: [],
      pendingExecution: null, executionResolved: false, verdict: null,
    },
  } as unknown as SnapshotDto;
}

const find = (current: SnapshotDto) => planPlayerActions(current, false, 1000).find(plan => plan.ability === 'goblin');

describe('Goblin AI public nomination declarations', () => {
  it.each([
    ['goblin', true], ['goblin', false], ['washerwoman', true], ['washerwoman', false], ['poisoner', true], [null, false],
  ] as const)('offers a skippable public bluff for a %s nominee with alive=%s', (role, alive) => {
    const plan = find(snapshot(role, alive));
    expect(plan?.task).toMatchObject({ kind: 'ability', allowSkip: true, options: [{ id: 'claim', description: expect.any(String) }] });
    expect(plan?.deadlineAt).toBe(30_000);
    expect(defaultAnswer(plan!.task)).toBeUndefined();
    expect(actionCommand(plan!, { kind: 'ability', optionId: 'claim' }, 'goblin-op')).toEqual({
      type: 'publicClaim', intentId: 'goblin-op', claim: { type: 'custom', tag: 'goblin', text: '我是哥布林。' },
    });
    expect(() => actionCommand(plan!, { kind: 'ability', optionId: 'other' }, 'invalid')).toThrow();
  });

  it('explains that the public claim does not establish possession of the ability', () => {
    const plan = find(snapshot('washerwoman'));
    expect(plan?.task.kind).toBe('ability');
    if (plan?.task.kind !== 'ability') throw Error('missing Goblin declaration plan');
    expect(plan.task.prompt).toMatch(/公开/);
    expect(plan.task.prompt).toMatch(/不代表.*能力/);
  });

  it.each([
    'night', 'chat', 'nominations', 'accepting', 'vote', 'execution', 'complete', 'busy', 'no-nomination',
    'other-nominee', 'ballot', 'declaration', 'review', 'ended', 'no-seat',
  ] as const)('does not offer a claim outside the free pre-vote nominee window: %s', blocked => {
    const current = snapshot();
    const game = current.game!;
    if (blocked === 'night') game.phase = 'night';
    else if (blocked === 'busy') game.busy = true;
    else if (blocked === 'no-nomination') game.pendingNomination = undefined;
    else if (blocked === 'other-nominee') game.pendingNomination!.nominee = 2;
    else if (blocked === 'ballot') game.voting = { id: 'v', nominator: 2, nominee: 1, order: [1, 2, 3], cursor: 0, deadline: 10_000, ballots: [] };
    else if (blocked === 'declaration') game.pendingDeclaration = { actor: 2, ability: 'slayer', target: 1, intentId: 'other' };
    else if (blocked === 'review') game.pendingDeclarationReview = { id: 'review', actor: 1, day: 3, claim: { type: 'custom', tag: 'goblin', text: '我是哥布林。' } };
    else if (blocked === 'ended') game.lifecycle = 'ended';
    else if (blocked === 'no-seat') game.players = game.players.filter(player => player.seat !== 1);
    else game.dayStage = blocked;
    expect(find(current)).toBeUndefined();
  });

  it('keeps one opportunity per public nomination and refreshes it for a new day or pair', () => {
    const current = snapshot();
    const initial = find(current)!;
    expect(initial).toBeDefined();
    current.game!.journalHead = 7;
    current.game!.self!.usedDeclarationsToday = ['goblin'];
    expect(find(current)?.key).toBe(initial.key);
    current.game!.dayNumber = 4;
    const nextDay = find(current)!;
    expect(nextDay.key).not.toBe(initial.key);
    current.game!.dayNumber = 3;
    current.game!.pendingNomination!.nominator = 3;
    const nextNominator = find(current)!;
    expect(nextNominator.key).not.toBe(initial.key);
    current.game!.pendingNomination = { nominator: 2, nominee: 3 };
    current.game!.self!.seat = 3;
    expect(find(current)?.key).not.toBe(initial.key);
  });

  it('keeps ordinary private visits and nominations closed during the Goblin window', () => {
    const current = snapshot('artist');
    current.game!.self!.dayAbilities = [{ role: 'artist', epoch: 'artist-1', remaining: 1 }];
    expect(planPlayerActions(current, false, 1000).map(plan => plan.ability)).toEqual(['goblin']);
    current.game!.dayStage = 'chat';
    current.game!.pendingNomination = undefined;
    const ordinary = planPlayerActions(current, false, 1000);
    expect(ordinary.some(plan => plan.ability === 'artist')).toBe(true);
    expect(ordinary.some(plan => plan.ability === 'goblin')).toBe(false);
  });
});

it.each([
  ['goblin', true], ['washerwoman', true], ['washerwoman', false],
] as const)('submits a %s claim with alive=%s through the real seat binding once and closes it at voting', async (role, alive) => {
  const registry = createTestRegistry(); registry.register(goblin);
  const rid = '123456' as RoomId, host = 'host' as AccountId, actor = 'p1' as AccountId;
  const clock = declarationClock();
  const manager = createRoomManager({ registry, repository: createInMemoryRoomRepository(), joinThrottle: createInMemoryJoinThrottle(),
    random: createTestRandom(), keys: createTestRoomKeyHasher(), manualProgression: true, roomId: () => rid,
    gameId: createTestGameIds(), now: clock.now });
  try {
    await createHumanRoom(manager, { accountId: host, displayName: host }, { title: 'Goblin AI', roomKey: 'Night-26', seatCount: 5 });
    const seats = [role, 'librarian', 'investigator', role === 'goblin' ? 'washerwoman' : 'poisoner', 'imp'];
    const roles = [...new Set([...seats, 'goblin'])];
    for (const [index, seatRole] of seats.entries()) {
      const id = `p${index + 1}` as AccountId;
      await manager.join(rid, { accountId: id, displayName: id }, 'Night-26');
      await manager.sit(rid, id, index + 1);
      setTestPreset(manager, rid, index + 1, seatRole);
    }
    await manager.setScript(rid, host, { id: 'custom', name: 'Goblin', roles, minPlayers: 5, maxPlayers: 5 });
    const { gameId } = await startTestGame(manager, rid, host).completed;
    await manager.dispatch(rid, host, { type: 'enterNight' }).completed;
    await manager.dispatch(rid, host, { type: 'enterDay' }).completed;
    if (!alive) await manager.dispatch(rid, host, { type: 'storytellerKill', target: 1 }).completed;
    const read = async (viewer = actor) => ({ ...snapshot(role, alive), setup: { script: { roles } },
      game: mapGameSnapshot(await manager.getGameSnapshot(rid, viewer)) }) as SnapshotDto;
    expect(find(await read())).toBeUndefined();
    await manager.dispatch(rid, host, { type: 'nominations' }).completed;
    await nominateInRoomForTest(manager, rid, host, 'p2' as AccountId, 1);
    const plan = find(await read());
    expect(plan, 'the nominated seat may publicly claim irrespective of its actual role or life').toBeDefined();
    expect(find(await read('p2' as AccountId))).toBeUndefined();
    const command = actionCommand(plan!, { kind: 'ability', optionId: 'claim' }, 'goblin-op');
    const bound = createSeatActionBindings(manager).bind(actor, rid, gameId, 1);
    const operation = bound.execute('goblin-op', command, () => true);
    await operation.accepted;
    await expect.poll(async () => (await manager.getGameSnapshot(rid, actor)).pendingDeclarationReview).toBeDefined();
    expect(find(await read())).toBeUndefined();
    const review = await reviewDeclarationInRoomForTest(manager, rid, host);
    expect(review.claim).toEqual({ type: 'custom', tag: 'goblin', text: '我是哥布林。' });
    await clock.publish(manager, rid, host);
    await operation.completed;
    expect(bound.execute('goblin-op', command, () => false)).toBe(operation);
    expect(await bound.lookup('goblin-op')).toMatchObject({ accepted: true, operationId: 'goblin-op' });
    expect(find(await read())?.key).toBe(plan!.key);
    expect((await read()).game!.self!.role).toBe(role);
    const history = await manager.getSeatHistory(rid, actor, gameId, 1);
    expect(history.events.filter(event => event.kind === 'journal' && event.entry.event.type === 'public.claim'
      && event.entry.event.claim.type === 'custom' && event.entry.event.claim.tag === 'goblin')).toHaveLength(1);
    const ballot = manager.dispatch(rid, host, { type: 'startVote' });
    await ballot.accepted;
    await expect.poll(async () => (await manager.getGameSnapshot(rid, actor)).voting?.id).toBeDefined();
    expect(find(await read())).toBeUndefined();
    const vote = (await read()).game!.voting!;
    for (let index = 0; index < vote.order.length; index++) await manager.advanceVote(rid, host, vote.id);
    await ballot.completed;
  } finally { manager.dispose(); }
});
