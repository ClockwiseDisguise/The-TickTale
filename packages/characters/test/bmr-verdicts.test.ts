import { describe, expect, it } from 'vitest';
import { baseWinVerdict, createDayBus, createGameEngine, evaluateWinCondition, journalEntriesFor, type DeathTag, type EffectId, type GameId, type Player, type WinCheckTrigger } from '@ticktale/core';
import { createStubDecisionGateway } from '@ticktale/core/testing';
import { testPlayer, testState } from '../../core/test/night-test-kit.js';
import { createTestHost } from '../../core/test/production-test-host.js';
import { executeSeat } from '../../core/src/day/execution.js';
import { createOfficialRegistry } from '../src/registry.js';
import { pacifist } from '../src/townsfolk/pacifist.js';
import { mastermind } from '../src/minions/mastermind.js';
import { zombuul } from '../src/demons/zombuul.js';

async function roleRegistry() {
  const registry = createOfficialRegistry();
  for (const plugin of [pacifist, mastermind, zombuul]) registry.register(plugin);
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
  const verdict = (trigger: WinCheckTrigger = 'execution') => evaluateWinCondition(state,
    { registry, buildContext: player => host.factory.buildContext(player) },
    { trigger, base: baseWinVerdict(state, registry) });
  const afflict = async (seat: number, kind: 'drunk' | 'poisoned') => {
    let id!: EffectId;
    await context(seat).update(draft => { id = draft.effects.create({ target: seat, kind }); });
    return () => context(seat).update(draft => draft.effects.end(id));
  };
  return { ...host, state, registry, playerAt, context, bus, attack, execute, verdict, afflict };
}

const table = (role: string) => [
  testPlayer(1, { role, alignment: role === 'mastermind' ? 'evil' : 'good' }),
  testPlayer(2, { role: 'imp', alignment: 'evil' }), testPlayer(3, { role: 'chef' }),
  testPlayer(4, { role: 'soldier' }), testPlayer(5, { role: 'fool' }),
];

describe('和平主义者的实际处决裁定', () => {
  it.each([{ answer: [3], alive: true }, { answer: [], alive: false }])('说书人可选择是否免死：$alive', async ({ answer, alive }) => {
    const h = await harness(table('pacifist'), [answer]);
    await h.execute(3);
    expect(h.playerAt(3).alive).toBe(alive);
    expect(h.state.dayState.executedToday).toBe(true);
  });

  it('死亡预览不打开裁定、不消耗真正处决的免死选择', async () => {
    const h = await harness(table('pacifist'), [[3]]);
    for (let index = 0; index < 2; index++) {
      expect(await h.context(4).preview.death({ seat: 3, alive: true }, { tags: ['execution'] })).toEqual({ protected: false });
    }
    expect(h.state.journal.entries).toEqual([]);
    await h.execute(3);
    expect(h.playerAt(3).alive).toBe(true);
  });

  it.each([{ target: 2, tags: ['execution'] }, { target: 3, tags: [] }, { target: 3, tags: ['demon-ability'] }, { target: 3, tags: ['execution', 'pierce'] }] as { target: number; tags: DeathTag[] }[])('邪恶、非处决或穿透死亡不打开裁定：$tags', async ({ target, tags }) => {
    const h = await harness(table('pacifist'));
    await h.attack(target, tags);
    expect(h.playerAt(target).alive).toBe(false);
  });

  it('已有确定保护时不要求和平主义者再次裁定', async () => {
    const players = table('pacifist');
    players[1]!.role = 'tealady';
    players[1]!.alignment = 'good';
    const h = await harness(players);
    await h.execute(3);
    expect(h.playerAt(3).alive).toBe(true);
  });

  it.each(['drunk', 'poisoned'] as const)('%s 时不打开裁定，健康后可再次免死', async kind => {
    const h = await harness(table('pacifist'), [[4]]);
    const recover = await h.afflict(1, kind);
    await h.execute(3);
    expect(h.playerAt(3).alive).toBe(false);
    await recover();
    await h.execute(4);
    expect(h.playerAt(4).alive).toBe(true);
  });

  it('可拯救自己', async () => {
    const h = await harness(table('pacifist'), [[1]]);
    await h.execute(1);
    expect(h.playerAt(1).alive).toBe(true);
  });

  it.each(['death', 'roleChange'] as const)('%s 后不再保护', async reason => {
    const h = await harness(table('pacifist'));
    if (reason === 'death') await h.attack(1);
    else await h.context(1).changeRole({ seat: 1, alive: true }, 'soldier');
    await h.execute(3);
    expect(h.playerAt(3).alive).toBe(false);
  });

  it('模拟能力不打开真实裁定', async () => {
    const h = await harness(table('pacifist'));
    expect(await h.registry.get('pacifist')!.hooks.onPreventDeath!(h.context(1).simulate('pacifist', ['simulation']), {
      target: { seat: 3, alive: true }, source: 'test:attack' as never, sourceSeat: null, tags: ['execution'],
    }, 'day')).toBe(false);
  });

  it('按阵营登记保护：间谍被当作善良时可免死', async () => {
    const players = table('pacifist');
    players[2]!.role = 'spy';
    players[2]!.alignment = 'evil';
    const h = await harness(players, [{ alignment: 'good' }, [3]]);
    await h.execute(3);
    expect(h.playerAt(3).alive).toBe(true);
  });

  it('按阵营登记拒绝：陌客被当作邪恶时不免死', async () => {
    const players = table('pacifist');
    players[2]!.role = 'recluse';
    const h = await harness(players, [{ alignment: 'evil' }]);
    await h.execute(3);
    expect(h.playerAt(3).alive).toBe(false);
  });

  it('说书人只能选被处决目标，不能转移为保护其他玩家', async () => {
    const h = await harness(table('pacifist'), [[4]]);
    await expect(h.execute(3)).rejects.toThrow('validation');
  });

  it('免死原因和说书人裁定只留在机制日志', async () => {
    const h = await harness(table('pacifist'), [[3]]);
    await h.execute(3);
    expect(h.playerAt(3).alive).toBe(true);
    for (const viewer of [{ kind: 'player', seat: 3 }, { kind: 'spectator', fullTruth: false }] as const) {
      expect(journalEntriesFor(h.state.journal, viewer).every(entry => entry.event.type === 'execution.resolved')).toBe(true);
    }
  });
});

describe('主谋的额外一夜一天', () => {
  it('最后恶魔死于处决后覆盖常规胜负，包含仅剩两人', async () => {
    const players = table('mastermind');
    players[3]!.alive = false;
    players[4]!.alive = false;
    const h = await harness(players);
    await h.execute(2);
    expect(h.state.players.filter(player => player.alive)).toHaveLength(2);
    expect(await h.verdict()).toEqual({ deferred: true, verdict: null });
    expect(await h.verdict('dusk')).toEqual({ deferred: true, verdict: null });
    h.state.phase = 'night';
    expect(await h.verdict('dawn')).toEqual({ deferred: true, verdict: null });
  });

  it('额外白天善良者被处决，即使弄臣免死也判邪恶获胜', async () => {
    const h = await harness(table('mastermind'));
    await h.execute(2);
    expect((await h.verdict()).deferred).toBe(true);
    h.state.dayNumber = 2;
    await h.execute(5);
    expect(h.playerAt(5).alive).toBe(true);
    expect(await h.verdict()).toMatchObject({ deferred: false, verdict: { winner: 'evil' } });
  });

  it('额外白天处决已死的邪恶恶魔，也会判善良获胜', async () => {
    const h = await harness(table('mastermind'));
    await h.execute(2);
    await h.verdict();
    h.state.dayNumber = 2;
    await h.execute(2);
    expect(await h.verdict()).toMatchObject({ deferred: false, verdict: { winner: 'good' } });
  });

  it('额外白天没有处决时等到黄昏，善良获胜', async () => {
    const h = await harness(table('mastermind'));
    await h.execute(2);
    await h.verdict();
    h.state.dayNumber = 2;
    expect((await h.verdict('ability')).deferred).toBe(true);
    expect(await h.verdict('dusk')).toMatchObject({ deferred: false, verdict: { winner: 'good' } });
  });

  it('被处决者使用实际阵营，善良阵营的爪牙被处决会令善良落败', async () => {
    const players = table('mastermind');
    players[2]!.role = 'assassin';
    players[2]!.alignment = 'good';
    const h = await harness(players);
    await h.execute(2);
    await h.verdict();
    h.state.dayNumber = 2;
    await h.execute(3);
    expect(await h.verdict()).toMatchObject({ verdict: { winner: 'evil' } });
  });

  it('额外日处决间谍按其真实邪恶阵营裁定，不触发阵营登记', async () => {
    const players = table('mastermind');
    players[2]!.role = 'spy';
    players[2]!.alignment = 'evil';
    const h = await harness(players);
    await h.execute(2);
    await h.verdict();
    h.state.dayNumber = 2;
    await h.execute(3);
    expect(await h.verdict()).toMatchObject({ verdict: { winner: 'good' } });
  });

  it.each<{ tags: readonly DeathTag[] }>([{ tags: [] }, { tags: ['demon-ability'] }, { tags: ['pierce'] }])('恶魔死于非处决不延长：$tags', async ({ tags }) => {
    const h = await harness(table('mastermind'));
    await h.attack(2, tags);
    expect(await h.verdict('death')).toMatchObject({ deferred: false, verdict: { winner: 'good' } });
  });

  it('还有其他活恶魔时不启动，也不会污染以后非处决死亡的胜负', async () => {
    const players = table('mastermind');
    players[2]!.role = 'pukka';
    players[2]!.alignment = 'evil';
    const h = await harness(players);
    await h.execute(2);
    expect(await h.verdict()).toEqual({ deferred: false, verdict: null });
    await h.attack(3);
    expect(await h.verdict('death')).toMatchObject({ deferred: false, verdict: { winner: 'good' } });
  });

  it('陌客登记成恶魔不会触发主谋', async () => {
    const players = table('mastermind');
    players[2]!.role = 'recluse';
    const h = await harness(players);
    await h.execute(3);
    expect(await h.verdict()).toEqual({ deferred: false, verdict: null });
  });

  it.each(['drunk', 'poisoned'] as const)('%s 时恶魔死于处决不延长', async kind => {
    const h = await harness(table('mastermind'));
    await h.afflict(1, kind);
    await h.execute(2);
    expect(await h.verdict()).toMatchObject({ deferred: false, verdict: { winner: 'good' } });
  });

  it.each(['drunk', 'poisoned', 'death', 'roleChange'] as const)('延长后来源 %s 则能力失效，善良恢复获胜', async reason => {
    const h = await harness(table('mastermind'));
    await h.execute(2);
    expect((await h.verdict()).deferred).toBe(true);
    if (reason === 'death') await h.attack(1);
    else if (reason === 'roleChange') await h.context(1).changeRole({ seat: 1, alive: true }, 'soldier');
    else await h.afflict(1, reason);
    expect(await h.verdict('ability')).toMatchObject({ deferred: false, verdict: { winner: 'good' } });
  });

  it('红唇女郎继任后不会留下稍后非处决死亡时误用的额外日', async () => {
    const players = table('mastermind');
    players[4]!.role = 'scarlet-woman';
    players[4]!.alignment = 'evil';
    const h = await harness(players);
    await h.execute(2);
    expect(h.playerAt(5).role).toBe('imp');
    expect(await h.verdict()).toEqual({ deferred: false, verdict: null });
    await h.attack(5);
    expect(await h.verdict('death')).toMatchObject({ deferred: false, verdict: { winner: 'good' } });
  });

  it('假死僵怖仍是真活恶魔，处决另一恶魔不触发主谋延日', async () => {
    const players = table('mastermind');
    players[2]!.role = 'zombuul';
    players[2]!.alignment = 'evil';
    const h = await harness(players);
    await h.attack(3);
    expect(h.context(1).players.find(player => player.seat === 3)).toMatchObject({ alive: false, actualAlive: true });
    await h.execute(2);
    expect(await h.verdict()).toEqual({ deferred: false, verdict: null });
    expect(h.context(1).state.mastermind).toBeUndefined();
  });

  it('模拟主谋不能延长真实胜负', async () => {
    const h = await harness(table('mastermind'));
    await h.execute(2);
    expect(await h.registry.get('mastermind')!.hooks.winCondition!(h.context(1).simulate('mastermind', ['simulation']), {
      trigger: 'execution', current: { winner: 'good', reason: 'all-demons-dead' },
    })).toBeNull();
  });

  it('真实引擎跨越恶魔处决、额外一夜和额外白天，处决免死者仍结束游戏', async () => {
    const engine = createGameEngine({
      registry: await roleRegistry(),
      gateway: createStubDecisionGateway([true, true, ['washerwoman', 'librarian', 'investigator'], ...Array(10).fill('inFavor')], { autoConfirm: true }),
      random: { next: () => 0, int: min => min, pick: items => items[0]!, shuffle: items => items },
    });
    await engine.start({
      gameId: 'mastermind-extra-day' as GameId,
      script: { roles: ['mastermind', 'imp', 'soldier', 'fool', 'chef', 'washerwoman', 'librarian', 'investigator'], minPlayers: 5, maxPlayers: 5 },
      seats: [{ seat: 1, role: 'mastermind' }, { seat: 2, role: 'imp' }, { seat: 3, role: 'soldier' }, { seat: 4, role: 'fool' }, { seat: 5, role: 'chef' }],
      options: { spectatorVisibility: 'public' },
    });
    const actor = { kind: 'storyteller' } as const;
    await engine.dispatch({ type: 'enterDay', actor });
    await engine.dispatch({ type: 'nominate', actor: { kind: 'player', seat: 3 }, nominee: 2 });
    const first = await engine.dispatch({ type: 'execute', actor });
    expect(first.ended).toBe(false);
    expect(first.checkpoints.some(checkpoint => checkpoint.deferred)).toBe(true);
    await engine.dispatch({ type: 'endDay', actor });
    await engine.dispatch({ type: 'enterNight', actor });
    await engine.dispatch({ type: 'enterDay', actor });
    expect(engine.state.dayNumber).toBe(2);
    await engine.dispatch({ type: 'nominate', actor: { kind: 'player', seat: 3 }, nominee: 4 });
    await engine.dispatch({ type: 'execute', actor });
    expect(engine.state.players.find(player => player.seat === 4)?.alive).toBe(true);
    expect(engine.state.verdict?.winner).toBe('evil');
  });
});
