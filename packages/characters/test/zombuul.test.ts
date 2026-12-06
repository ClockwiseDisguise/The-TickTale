import { describe, expect, it } from 'vitest';
import { baseWinVerdict, createDayBus, createGameEngine, journalEntriesFor, projectGameView, runNight, type DeathTag, type EffectId, type GameId, type Player } from '@ticktale/core';
import { createStubDecisionGateway } from '@ticktale/core/testing';
import { testPlayer, testState } from '../../core/test/night-test-kit.js';
import { createTestHost } from '../../core/test/production-test-host.js';
import { executeSeat } from '../../core/src/day/execution.js';
import { createOfficialRegistry } from '../src/registry.js';
import { zombuul } from '../src/demons/zombuul.js';
import { mastermind } from '../src/minions/mastermind.js';

async function roleRegistry() {
  const registry = createOfficialRegistry();
  registry.register(zombuul);
  registry.register(mastermind);
  return registry;
}

async function harness(players: Player[], answers: readonly unknown[] = []) {
  const state = testState('day', 1, players);
  const registry = await roleRegistry();
  const host = createTestHost(state, registry, createStubDecisionGateway(answers, { autoConfirm: true }));
  const playerAt = (seat: number) => state.players.find(player => player.seat === seat)!;
  const context = (seat: number) => host.factory.buildContext(playerAt(seat));
  const bus = createDayBus(state, { registry, buildContext: player => host.factory.buildContext(player) });
  const attack = (seat: number, tags: readonly DeathTag[] = []) => host.deathResolver.submit({
    target: { seat, alive: playerAt(seat).alive }, source: 'test:attack' as never, sourceSeat: null, tags,
  });
  const execute = (seat: number) => executeSeat(state, seat, { bus, deathResolver: host.deathResolver });
  const night = async (nightNumber: number) => {
    state.phase = 'night';
    state.dayNumber = nightNumber - 1;
    await runNight(state, { registry, buildContext: request => host.factory.buildNightContext(request) });
  };
  const afflict = async (kind: 'drunk' | 'poisoned') => {
    let id!: EffectId;
    await context(1).update(draft => { id = draft.effects.create({ target: 1, kind }); });
    return () => context(1).update(draft => draft.effects.end(id));
  };
  return { ...host, state, registry, playerAt, context, attack, execute, night, afflict };
}

const table = () => [
  testPlayer(1, { role: 'zombuul', alignment: 'evil' }), testPlayer(2, { role: 'assassin', alignment: 'evil' }),
  testPlayer(3, { role: 'soldier' }), testPlayer(4, { role: 'chef' }), testPlayer(5, { role: 'fool' }),
];

describe('僵怖的首次死亡与规则生死', () => {
  it.each<{ tags: readonly DeathTag[] }>([{ tags: [] }, { tags: ['execution'] }, { tags: ['pierce'] }])('首次真实死亡后隐藏存活，第二次真正死亡：$tags', async ({ tags }) => {
    const h = await harness(table());
    const first = await h.attack(1, tags);
    expect(first.actuallyDied.some(player => player.seat === 1)).toBe(true);
    expect(h.playerAt(1).alive).toBe(true);
    expect(h.context(1).self.alive).toBe(true);
    expect(h.context(3).players.find(player => player.seat === 1)).toMatchObject({ alive: false, actualAlive: true });
    expect(h.context(1).state.usesRemaining?.zombuul).toBe(0);
    expect(h.playerAt(1).votes).toBe(1);
    expect(baseWinVerdict(h.state, h.registry)).toBeNull();
    await h.attack(1, tags);
    expect(h.playerAt(1).alive).toBe(false);
    expect(baseWinVerdict(h.state, h.registry)?.winner).toBe('good');
  });

  it.each(['drunk', 'poisoned'] as const)('%s 时首次死亡就真正死亡', async kind => {
    const h = await harness(table());
    await h.afflict(kind);
    await h.attack(1);
    expect(h.playerAt(1).alive).toBe(false);
    expect(baseWinVerdict(h.state, h.registry)?.winner).toBe('good');
  });

  it.each(['drunk', 'poisoned'] as const)('已假死后 %s 不会公开复活，恢复也不重置首次死亡', async kind => {
    const h = await harness(table());
    await h.execute(1);
    const recover = await h.afflict(kind);
    expect(h.context(3).players.find(player => player.seat === 1)?.alive).toBe(false);
    expect(projectGameView(h.state, { kind: 'spectator' }).players.find(player => player.seat === 1)?.alive).toBe(false);
    await recover();
    await h.attack(1);
    expect(h.playerAt(1).alive).toBe(false);
  });

  it('未发生真正死亡时不消耗首次死亡机会', async () => {
    const players = table();
    players[1]!.role = 'tealady';
    players[1]!.alignment = 'good';
    players[0]!.alignment = 'good';
    const h = await harness(players);
    await h.attack(1);
    expect(h.playerAt(1).alive).toBe(true);
    expect(h.context(1).state.usesRemaining?.zombuul).toBeUndefined();
    await h.attack(2);
    await h.attack(1);
    expect(h.context(1).state.usesRemaining?.zombuul).toBe(0);
  });

  it('首次死亡按真实死亡触发其他角色反应，主谋不因假死而误判延长', async () => {
    const players = table();
    players[1]!.role = 'mastermind';
    const h = await harness(players);
    await h.execute(1);
    expect(h.context(1).history.deaths).toContainEqual({ day: 1, phase: 'day', seat: 1, role: 'zombuul', team: 'demon', tags: ['execution'] });
    expect(h.context(2).state.mastermind).toBeUndefined();
  });

  it('模拟首次死亡不能复活玩家或建立假死', async () => {
    const players = table();
    players[0]!.alive = false;
    const h = await harness(players);
    await h.registry.get('zombuul')!.hooks.onDeath!(h.context(1).simulate('zombuul', ['simulation']), {
      player: { seat: 1, alive: false }, sourceSeat: null, tags: [], phase: 'day',
    });
    expect(h.playerAt(1).alive).toBe(false);
    expect(h.context(1).state.usesRemaining?.zombuul).toBeUndefined();
  });

  it('假死者仍计入真实胜负人数：两名其他活人时继续，只剩一名其他活人时邪恶胜', async () => {
    const players = table();
    players[3]!.alive = false;
    players[4]!.alive = false;
    const h = await harness(players);
    await h.attack(1);
    expect(baseWinVerdict(h.state, h.registry)).toBeNull();
    await h.attack(2);
    expect(baseWinVerdict(h.state, h.registry)?.winner).toBe('evil');
  });
});

describe('僵怖的条件夜杀', () => {
  it('首夜仅安排互认和伪装，不选择杀人', async () => {
    const h = await harness(table(), [true, true, ['washerwoman', 'librarian', 'investigator']]);
    await h.night(1);
    expect(h.state.journal.entries.filter(entry => entry.event.type === 'choice.made')).toEqual([]);
    expect(journalEntriesFor(h.state.journal, { kind: 'player', seat: 1 }).filter(entry => entry.event.type === 'information.received')).toHaveLength(2);
    expect(h.state.players.every(player => player.alive)).toBe(true);
  });

  it('白天无人死亡时夜156选择目标，产生恶魔能力死亡', async () => {
    const h = await harness(table(), [[4], []]);
    await h.night(2);
    expect(h.playerAt(4).alive).toBe(false);
    expect(h.state.journal.entries.find(entry => entry.event.type === 'death.resolved')?.event).toMatchObject({ seat: 4, tags: ['demon-ability'] });
  });

  it.each<{ tags: readonly DeathTag[] }>([{ tags: [] }, { tags: ['execution'] }, { tags: ['pierce'] }])('前白天任意原因死亡都不唤醒：$tags', async ({ tags }) => {
    const h = await harness(table(), [[]]);
    await h.attack(4, tags);
    await h.night(2);
    expect(h.state.journal.entries.filter(entry => entry.event.type === 'choice.made' && entry.event.chooserSeat === 1)).toEqual([]);
  });

  it('自己的首次假死也算今日死亡，但再下一天无人死亡就可行动', async () => {
    const h = await harness(table(), [[], [4], []]);
    await h.execute(1);
    await h.night(2);
    expect(h.state.journal.entries.filter(entry => entry.event.type === 'choice.made' && entry.event.chooserSeat === 1)).toEqual([]);
    await h.night(3);
    expect(h.playerAt(4).alive).toBe(false);
  });

  it('处决普通死者没有死亡，僵怖仍会行动', async () => {
    const players = table();
    players[3]!.alive = false;
    const h = await harness(players, [[2]]);
    await h.execute(4);
    await h.night(2);
    expect(h.playerAt(2).alive).toBe(false);
  });

  it('弄臣被处决但免死时，僵怖仍会行动', async () => {
    const h = await harness(table(), [[4], []]);
    await h.execute(5);
    await h.night(2);
    expect(h.playerAt(4).alive).toBe(false);
  });

  it('其他夜晚的死亡不被当作今日白天死亡', async () => {
    const h = await harness(table(), [[2]]);
    h.state.phase = 'night';
    await h.attack(4);
    await h.night(2);
    expect(h.playerAt(2).alive).toBe(false);
  });

  it('可选择自己并隐藏存活，假死后仍能在以后夜晚行动', async () => {
    const h = await harness(table(), [[1], [], [4], []]);
    await h.night(2);
    expect(h.playerAt(1).alive).toBe(true);
    expect(h.context(3).players.find(player => player.seat === 1)?.alive).toBe(false);
    await h.night(3);
    expect(h.playerAt(4).alive).toBe(false);
  });

  it('可选普通死者，但不会制造额外死亡', async () => {
    const players = table();
    players[3]!.alive = false;
    const h = await harness(players, [[4], []]);
    await h.night(2);
    expect(h.state.journal.entries.some(entry => entry.event.type === 'life.changed')).toBe(false);
  });

  it('士兵的恶魔保护能阻止僵怖击杀', async () => {
    const h = await harness(table(), [[3], []]);
    await h.night(2);
    expect(h.playerAt(3).alive).toBe(true);
  });

  it.each(['drunk', 'poisoned', 'simulated'] as const)('%s 时合法选择仍发生，但不击杀', async kind => {
    const h = await harness(table(), [[4], []]);
    if (kind === 'simulated') {
      h.state.phase = 'night';
      await h.registry.get('zombuul')!.hooks.onNight!({ ...h.context(1).simulate('zombuul', ['simulation']), nightNumber: 2 });
    }
    else { await h.afflict(kind); await h.night(2); }
    expect(h.playerAt(4).alive).toBe(true);
    expect(h.state.journal.entries.filter(entry => entry.event.type === 'choice.made' && entry.event.chooserSeat === 1)).toHaveLength(1);
  });

  it('驱魔压制后不选择、不击杀', async () => {
    const players = table();
    players[4]!.role = 'exorcist';
    const h = await harness(players, [[1], []]);
    await h.night(2);
    expect(h.state.journal.entries.filter(entry => entry.event.type === 'choice.made' && entry.event.chooserSeat === 1)).toEqual([]);
    expect(h.state.players.every(player => player.alive)).toBe(true);
  });

  it('白天死亡后才换成僵怖，仍回溯该白天而不获得夜杀', async () => {
    const players = table();
    players[0]!.role = 'imp';
    const h = await harness(players, [[]]);
    await h.attack(4);
    await h.context(1).changeRole({ seat: 1, alive: true }, 'zombuul');
    await h.night(2);
    expect(h.state.journal.entries.filter(entry => entry.event.type === 'choice.made' && entry.event.chooserSeat === 1)).toEqual([]);
  });
});

it('真实引擎公开表现死亡、保持夜杀、限制提名，并在第二次死亡后善良获胜', async () => {
  const engine = createGameEngine({
    registry: await roleRegistry(),
    gateway: createStubDecisionGateway([true, true, ['washerwoman', 'librarian', 'investigator'], [], [3], []], { autoConfirm: true }),
    random: { next: () => 0, int: min => min, pick: items => items[0]!, shuffle: items => items },
  });
  await engine.start({
    gameId: 'zombuul-hidden-life' as GameId,
    script: { roles: ['zombuul', 'assassin', 'soldier', 'fool', 'chef', 'washerwoman', 'librarian', 'investigator'], minPlayers: 5, maxPlayers: 5 },
    seats: [{ seat: 1, role: 'zombuul' }, { seat: 2, role: 'assassin' }, { seat: 3, role: 'soldier' }, { seat: 4, role: 'fool' }, { seat: 5, role: 'chef' }],
    options: { spectatorVisibility: 'public' },
  });
  const actor = { kind: 'storyteller' } as const;
  await engine.dispatch({ type: 'enterDay', actor });
  await engine.dispatch({ type: 'storytellerKill', actor, target: 1 });
  expect(engine.state.status).toBe('running');
  expect(engine.state.players.find(player => player.seat === 1)?.alive).toBe(true);
  expect(projectGameView(engine.state, { kind: 'spectator' }).players.find(player => player.seat === 1)?.alive).toBe(false);
  expect(journalEntriesFor(engine.state.journal, { kind: 'spectator', fullTruth: false }).some(entry =>
    entry.event.type === 'life.announced' && entry.event.seat === 1 && entry.event.alive)).toBe(false);
  await expect(engine.dispatch({ type: 'nominate', actor: { kind: 'player', seat: 1 }, nominee: 3 })).rejects.toThrow();
  await engine.dispatch({ type: 'endDay', actor });
  await engine.dispatch({ type: 'enterNight', actor });
  await engine.dispatch({ type: 'enterDay', actor });
  await engine.dispatch({ type: 'endDay', actor });
  await engine.dispatch({ type: 'enterNight', actor });
  expect(engine.state.players.find(player => player.seat === 3)?.alive).toBe(true);
  expect(engine.state.journal.entries.some(entry => entry.event.type === 'choice.made' && entry.event.chooserSeat === 1)).toBe(true);
  await engine.dispatch({ type: 'storytellerKill', actor, target: 1 });
  expect(engine.state.verdict?.winner).toBe('good');
});

it('猎手首枪命中僵怖时公开声明死亡，保留真实存活且游戏继续', async () => {
  const engine = createGameEngine({
    registry: await roleRegistry(),
    gateway: createStubDecisionGateway([true, true, ['washerwoman', 'librarian', 'investigator']], { autoConfirm: true }),
    random: { next: () => 0, int: min => min, pick: items => items[0]!, shuffle: items => items },
  });
  await engine.start({
    gameId: 'zombuul-slayer-public-result' as GameId,
    script: { roles: ['zombuul', 'assassin', 'slayer', 'fool', 'chef', 'washerwoman', 'librarian', 'investigator'], minPlayers: 5, maxPlayers: 5 },
    seats: [{ seat: 1, role: 'zombuul' }, { seat: 2, role: 'assassin' }, { seat: 3, role: 'slayer' }, { seat: 4, role: 'fool' }, { seat: 5, role: 'chef' }],
    options: { spectatorVisibility: 'public' },
  });
  await engine.dispatch({ type: 'enterDay', actor: { kind: 'storyteller' } });
  await engine.dispatch({
    type: 'publicClaim', actor: { kind: 'player', seat: 3 },
    claim: { type: 'slayer', target: 1, intentId: 'zombuul-slayer-first-shot' },
  });
  expect(engine.state.players.find(player => player.seat === 1)?.alive).toBe(true);
  expect(engine.state.status).toBe('running');
  const publicView = projectGameView(engine.state, { kind: 'spectator' });
  expect(publicView.players.find(player => player.seat === 1)?.alive).toBe(false);
  expect(publicView.journal.find(entry => entry.event.type === 'life.announced' && entry.event.seat === 1)?.event).toMatchObject({
    type: 'life.announced', seat: 1, alive: false,
  });
  expect(publicView.journal.find(entry => entry.event.type === 'declaration.resolved' && entry.event.intentId === 'zombuul-slayer-first-shot')?.event).toMatchObject({
    type: 'declaration.resolved', actor: 3, ability: 'slayer', target: 1, died: true,
  });
});
