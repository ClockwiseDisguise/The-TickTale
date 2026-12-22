import { describe, expect, it } from 'vitest';
import { artist, baron, juggler, klutz, philosopher, savant } from '@ticktale/characters';
import type { AccountId, RoomId } from '@ticktale/core';
import type { SnapshotDto } from '@ticktale/protocol';
import { createInMemoryJoinThrottle, createInMemoryRoomRepository, createRoomManager } from '@ticktale/room';
import { createHumanRoom, createTestGameIds, createTestRandom, createTestRegistry, createTestRoomKeyHasher, setTestPreset, startTestGame } from '../../../../packages/room/test/test-kit.js';
import { actionCommand, createSeatActionBindings, defaultAnswer, planPlayerActions } from '../../src/application/ai-player/runtime/room-ai-actions.js';
import { mapGameSnapshot } from '../../src/application/rooms/view-mapper.js';
import { reviewDeclarationInRoomForTest } from '../../../../packages/room/test/day-test-helpers.js';
import { declarationClock } from '../support/declaration-clock.js';

type DayAbility = { role: 'artist' | 'savant' | 'juggler' | 'klutz' | 'fisherman'; epoch: string; remaining: number; firstDay?: number; usedToday?: boolean; publiclyDead?: boolean };
function snapshot(role: string, ability?: DayAbility): SnapshotDto {
  return { room: { status: 'playing' }, setup: { script: { roles: ['artist', 'savant', 'juggler', 'klutz', 'imp', 'chef'] } }, roles: [],
    game: { id: 'snv-ai', lifecycle: 'running', busy: false, phase: 'day', dayNumber: 3, dayStage: 'chat',
      self: { seat: 1, role, alignment: 'good', usedDeclarationsToday: [], ...(ability ? { dayAbilities: [ability] } : {}) },
      players: [{ seat: 1, alive: role !== 'klutz' }, { seat: 2, alive: true }, { seat: 3, alive: false }],
      journalHead: 0, journalEpoch: 'public', actions: [], decisions: [], voting: null, nominations: [], pendingExecution: null, executionResolved: false, verdict: null },
  } as unknown as SnapshotDto;
}
const find = (current: SnapshotDto, ability: string, death = false) => planPlayerActions(current, death, 1000).find(plan => plan.ability === ability);
const artistAnswer = { type: 'artistAnswer', question: '2号玩家是善良阵营吗？', answer: 'yes' } as const;

describe('Sects & Violets AI formal actions', () => {
  it('Fisherman offers one private advice visit and respects its delivered quota', () => {
    const current=snapshot('fisherman',{role:'fisherman',epoch:'fish-1',remaining:1});
    const plan=find(current,'fisherman');
    expect(plan).toBeDefined();
    expect(actionCommand(plan!,{kind:'ability',optionId:'visit'},'fish-op')).toEqual({type:'privateVisit',intentId:'fish-op',request:{type:'fisherman'}});
    current.game!.self!.dayAbilities![0]!.remaining=0;
    expect(find(current,'fisherman')).toBeUndefined();
  });
  it('Artist offers only public seat alignment questions and maps a listed choice to a private visit', () => {
    const current = snapshot('artist', { role: 'artist', epoch: 'identity-1', remaining: 1 });
    const plan = find(current, 'artist');
    expect(plan?.task.kind).toBe('ability');
    if (plan?.task.kind !== 'ability') throw Error('missing Artist plan');
    expect(plan.task.options).toHaveLength(6);
    const option = plan.task.options.find(option => option.id === 'seat-2-good')!;
    expect(option.description).toBe('2号玩家是善良阵营吗？');
    expect(actionCommand(plan, { kind: 'ability', optionId: option.id }, 'artist-op')).toEqual({ type: 'privateVisit', intentId: 'artist-op', request: { type: 'artist', question: option.description } });
    expect(() => actionCommand(plan, { kind: 'ability', optionId: '任意注入问题' }, 'invalid')).toThrow();
    expect(defaultAnswer(plan.task)).toBeUndefined();
    current.game!.dayStage = 'nominations';
    expect(find(current, 'artist')?.key).toBe(plan.key);
  });

  it('Savant offers one daily private visit, including for a Philosopher who knowingly gained the ability', () => {
    const current = snapshot('philosopher', { role: 'savant', epoch: 'choice-12', remaining: 1, usedToday: false });
    const plan = find(current, 'savant');
    expect(plan?.task).toMatchObject({ kind: 'ability', options: [{ id: 'visit', description: expect.any(String) }], allowSkip: true });
    expect(actionCommand(plan!, { kind: 'ability', optionId: 'visit' }, 'savant-op')).toEqual({ type: 'privateVisit', intentId: 'savant-op', request: { type: 'savant' } });
    current.game!.self!.dayAbilities![0]!.usedToday = true;
    expect(find(current, 'savant')).toBeUndefined();
  });

  it('Juggler includes every public script role and seat on a newly gained first day, with stable quota keys', () => {
    const current = snapshot('philosopher', { role: 'juggler', epoch: 'new-ability', firstDay: 3, remaining: 5 });
    const plan = find(current, 'juggler');
    expect(plan?.task.kind).toBe('ability');
    if (plan?.task.kind !== 'ability') throw Error('missing Juggler plan');
    expect(plan.task.options).toHaveLength(18);
    const commands = plan.task.options.map(option => actionCommand(plan, { kind: 'ability', optionId: option.id }, 'guess-op'));
    expect(commands).toContainEqual({ type: 'publicClaim', intentId: 'guess-op', claim: { type: 'roleGuess', guesses: [{ target: 3, role: 'chef' }] } });
    const previousKey = plan.key;
    current.game!.self!.usedDeclarationsToday = ['roleGuess'];
    current.game!.self!.dayAbilities![0]!.remaining = 4;
    expect(find(current, 'juggler')?.key).not.toBe(previousKey);
    current.game!.self!.dayAbilities![0]!.remaining = 0;
    expect(find(current, 'juggler')).toBeUndefined();
    current.game!.self!.dayAbilities![0]!.remaining = 5; current.game!.dayNumber = 4;
    expect(find(current, 'juggler')).toBeUndefined();
  });

  it('bounds a full 72 role by 20 seat Juggler prompt without dropping late script roles', () => {
    const current = snapshot('juggler', { role: 'juggler', epoch: 'all-roles', firstDay: 3, remaining: 5 });
    current.setup.script!.roles = Array.from({ length: 72 }, (_, index) => `role${index}`);
    current.game!.players = Array.from({ length: 20 }, (_, index) => ({ seat: index + 1, alive: true }));
    const plan = find(current, 'juggler');
    if (plan?.task.kind !== 'ability') throw Error('missing Juggler plan');
    expect(plan.task.options).toHaveLength(1440);
    expect(JSON.stringify(plan.task).length).toBeLessThan(90_000);
    expect(plan.task.options.some(option => {
      const command = actionCommand(plan, { kind: 'ability', optionId: option.id }, 'last-role');
      return command.type === 'publicClaim' && command.claim.type === 'roleGuess' && command.claim.guesses[0]?.role === 'role71';
    })).toBe(true);
  });

  it('Klutz requires its own publicly learned death and offers living targets only', () => {
    const current = snapshot('klutz', { role: 'klutz', epoch: 'death-1', remaining: 1, publiclyDead: false });
    expect(find(current, 'klutz')).toBeUndefined();
    current.game!.self!.dayAbilities![0]!.publiclyDead = true;
    const plan = find(current, 'klutz');
    expect(plan?.task).toMatchObject({ kind: 'ability', options: [{ id: '2', description: expect.any(String) }] });
    expect(defaultAnswer(plan!.task)).toEqual({ kind: 'ability', optionId: '2' });
    expect(actionCommand(plan!, { kind: 'ability', optionId: '2' }, 'klutz-op')).toEqual({ type: 'publicClaim', intentId: 'klutz-op', claim: { type: 'custom', tag: 'klutz', text: '2' } });
    current.game!.self!.dayAbilities![0]!.remaining = 0;
    expect(find(current, 'klutz', true)).toBeUndefined();
  });

  it.each(['night', 'busy', 'dead', 'used', 'execution'] as const)('blocks optional Artist visits during %s', blocked => {
    const current = snapshot('artist', { role: 'artist', epoch: 'identity-1', remaining: 1 });
    if (blocked === 'night') current.game!.phase = 'night';
    else if (blocked === 'busy') current.game!.busy = true;
    else if (blocked === 'dead') current.game!.players[0]!.alive = false;
    else if (blocked === 'used') current.game!.self!.dayAbilities![0]!.remaining = 0;
    else current.game!.dayStage = 'execution';
    expect(find(current, 'artist')).toBeUndefined();
  });
});

it.each([artist, savant])('dispatches $id private visits through the real bound seat command and delivers only a private receipt', async plugin => {
  const registry = createTestRegistry(); registry.register(plugin);
  const rid = '123456' as RoomId, host = 'host' as AccountId, actor = 'p1' as AccountId;
  const manager = createRoomManager({ registry, repository: createInMemoryRoomRepository(), joinThrottle: createInMemoryJoinThrottle(), random: createTestRandom(), keys: createTestRoomKeyHasher(), manualProgression: true, roomId: () => rid, gameId: createTestGameIds(), now: () => 1000 });
  try {
    await createHumanRoom(manager, { accountId: host, displayName: host }, { title: 'SNV AI', roomKey: 'Night-26', seatCount: 5 });
    const roles = [plugin.id, 'librarian', 'investigator', 'poisoner', 'imp'];
    for (const [index, role] of roles.entries()) { const id = `p${index + 1}` as AccountId; await manager.join(rid, { accountId: id, displayName: id }, 'Night-26'); await manager.sit(rid, id, index + 1); setTestPreset(manager, rid, index + 1, role); }
    await manager.setScript(rid, host, { id: 'custom', name: 'SNV', roles, minPlayers: 5, maxPlayers: 5 });
    const { gameId } = await startTestGame(manager, rid, host).completed;
    await manager.dispatch(rid, host, { type: 'enterNight' }).completed;
    await manager.dispatch(rid, host, { type: 'enterDay' }).completed;
    const read = async () => ({ ...snapshot(plugin.id), game: mapGameSnapshot(await manager.getGameSnapshot(rid, actor)) });
    const plan = find(await read(), plugin.id)!;
    expect(plan, 'the real private projection offers the granted role ability').toBeDefined();
    const command = actionCommand(plan, { kind: 'ability', optionId: plugin.id === 'artist' ? 'seat-2-good' : 'visit' }, 'private-op');
    const bound = createSeatActionBindings(manager).bind(actor, rid, gameId, 1);
    const operation = bound.execute('private-op', command, () => true);
    await operation.accepted;
    const pending = async () => (await manager.pendingDecisions(rid, host)).find(decision => decision.kind === 'storyteller');
    await expect.poll(pending).toBeDefined();
    await manager.answerDecision(rid, host, (await pending())!.id, plugin.id === 'artist'
      ? { reference: artistAnswer, message: artistAnswer }
      : { type: 'savantStatements', statements: ['2号是善良的', '3号是邪恶的'], truths: [true, false] });
    await operation.completed;
    const own = await manager.getSeatHistory(rid, actor, gameId, 1);
    const other = await manager.getSeatHistory(rid, 'p2' as AccountId, gameId, 2);
    const receiptType = plugin.id === 'artist' ? 'artistAnswer' : 'savantStatements';
    expect(own.events.some(event => event.kind === 'journal' && event.entry.event.type === 'information.received' && event.entry.event.actualMessage.type === receiptType)).toBe(true);
    expect(other.events.some(event => event.kind === 'journal' && event.entry.event.type === 'information.received' && event.entry.event.actualMessage.type === receiptType)).toBe(false);
    expect(find(await read(), plugin.id)).toBeUndefined();
    expect(bound.execute('private-op', command, () => true)).toBe(operation);
  } finally { manager.dispose(); }
});

it.each([juggler, klutz])('submits $id AI declarations through the real room and respects its visible quota', async plugin => {
  const registry = createTestRegistry(); registry.register(plugin);
  if (plugin.id === 'klutz') registry.register(baron);
  const rid = '123456' as RoomId, host = 'host' as AccountId, actor = 'p1' as AccountId;
  const clock = declarationClock();
  const manager = createRoomManager({ registry, repository: createInMemoryRoomRepository(), joinThrottle: createInMemoryJoinThrottle(), random: createTestRandom(), keys: createTestRoomKeyHasher(), manualProgression: true, roomId: () => rid, gameId: createTestGameIds(), now: clock.now });
  try {
    await createHumanRoom(manager, { accountId: host, displayName: host }, { title: 'SNV declaration', roomKey: 'Night-26', seatCount: 5 });
    const roles = plugin.id === 'klutz' ? ['klutz', 'butler', 'investigator', 'baron', 'imp'] : [plugin.id, 'librarian', 'investigator', 'poisoner', 'imp'];
    for (const [index, role] of roles.entries()) { const id = `p${index + 1}` as AccountId; await manager.join(rid, { accountId: id, displayName: id }, 'Night-26'); await manager.sit(rid, id, index + 1); setTestPreset(manager, rid, index + 1, role); }
    await manager.setScript(rid, host, { id: 'custom', name: 'SNV', roles, minPlayers: 5, maxPlayers: 5 });
    const { gameId } = await startTestGame(manager, rid, host).completed;
    await manager.dispatch(rid, host, { type: 'enterNight' }).completed;
    await manager.dispatch(rid, host, { type: 'enterDay' }).completed;
    const read = async () => ({ ...snapshot(plugin.id), setup: { script: { roles } }, game: mapGameSnapshot(await manager.getGameSnapshot(rid, actor)) }) as SnapshotDto;
    if (plugin.id === 'klutz') {
      expect(find(await read(), 'klutz')).toBeUndefined();
      await manager.dispatch(rid, host, { type: 'storytellerKill', target: 1 }).completed;
    }
    const keys: string[] = [];
    const bound = createSeatActionBindings(manager).bind(actor, rid, gameId, 1);
    const count = plugin.id === 'juggler' ? 5 : 1;
    for (let index = 0; index < count; index++) {
      const plan = find(await read(), plugin.id);
      expect(plan?.task.kind).toBe('ability');
      if (plan?.task.kind !== 'ability') throw Error('missing formal declaration');
      keys.push(plan.key);
      const command = actionCommand(plan, { kind: 'ability', optionId: plan.task.options[0]!.id }, `formal-${index}`);
      const operation = bound.execute(`formal-${index}`, command, () => true);
      await operation.accepted;
      const pending = async () => (await manager.getGameSnapshot(rid, host)).pendingDeclarationReview;
      await expect.poll(pending).toBeDefined();
      await reviewDeclarationInRoomForTest(manager, rid, host);
      await clock.publish(manager, rid, host);
      await operation.completed;
    }
    expect(new Set(keys).size).toBe(count);
    expect(find(await read(), plugin.id)).toBeUndefined();
    const history = await manager.getSeatHistory(rid, actor, gameId, 1);
    expect(history.events.filter(event => event.kind === 'journal' && event.entry.event.type === 'public.claim'
      && (plugin.id === 'juggler' ? event.entry.event.claim.type === 'roleGuess' : event.entry.event.claim.type === 'custom' && event.entry.event.claim.tag === 'klutz'))).toHaveLength(count);
  } finally { manager.dispose(); }
});

it('offers and consumes a Philosopher Artist visit from its real delivered choice without changing its perceived identity', async () => {
  const registry = createTestRegistry(); registry.register(philosopher); registry.register(artist);
  const rid = '123456' as RoomId, host = 'host' as AccountId, actor = 'p1' as AccountId;
  const manager = createRoomManager({ registry, repository: createInMemoryRoomRepository(), joinThrottle: createInMemoryJoinThrottle(), random: createTestRandom(), keys: createTestRoomKeyHasher(), manualProgression: true, roomId: () => rid, gameId: createTestGameIds(), now: () => 1000 });
  try {
    await createHumanRoom(manager, { accountId: host, displayName: host }, { title: 'Philosopher AI', roomKey: 'Night-26', seatCount: 5 });
    const seats = ['philosopher', 'librarian', 'investigator', 'poisoner', 'imp'];
    const roles = [...seats, 'artist'];
    for (const [index, role] of seats.entries()) { const id = `p${index + 1}` as AccountId; await manager.join(rid, { accountId: id, displayName: id }, 'Night-26'); await manager.sit(rid, id, index + 1); setTestPreset(manager, rid, index + 1, role); }
    await manager.setScript(rid, host, { id: 'custom', name: 'SNV', roles, minPlayers: 5, maxPlayers: 5 });
    const { gameId } = await startTestGame(manager, rid, host).completed;
    const night = manager.dispatch(rid, host, { type: 'enterNight' });
    const pendingChoice = async () => (await manager.pendingDecisions(rid, actor)).find(decision => decision.kind === 'choose');
    await expect.poll(pendingChoice).toBeDefined();
    await manager.answerDecision(rid, actor, (await pendingChoice())!.id, 'artist');
    const pendingRuling = async () => (await manager.pendingDecisions(rid, host)).find(decision => decision.kind === 'storyteller');
    await expect.poll(pendingRuling).toMatchObject({ question: {
      form: { type: 'confirmation' }, reference: { action: 'gainAbility', role: 'artist' },
    } });
    await manager.answerDecision(rid, host, (await pendingRuling())!.id, { confirmed: true });
    await night.completed;
    await manager.dispatch(rid, host, { type: 'enterDay' }).completed;
    const read = async () => ({ ...snapshot('philosopher'), game: mapGameSnapshot(await manager.getGameSnapshot(rid, actor)) });
    const current = await read();
    expect(current.game!.self!.role).toBe('philosopher');
    const plan = find(current, 'artist');
    expect(plan).toBeDefined();
    const bound = createSeatActionBindings(manager).bind(actor, rid, gameId, 1);
    const operation = bound.execute('philo-artist', actionCommand(plan!, { kind: 'ability', optionId: 'seat-2-good' }, 'philo-artist'), () => true);
    await operation.accepted;
    await expect.poll(pendingRuling).toMatchObject({ question: { form: { type: 'subjectiveInformation', policy: 'truthful' } } });
    await manager.answerDecision(rid, host, (await pendingRuling())!.id, { reference: artistAnswer, message: artistAnswer });
    await operation.completed;
    expect((await read()).game!.self!.role).toBe('philosopher');
    expect(find(await read(), 'artist')).toBeUndefined();
  } finally { manager.dispose(); }
});
