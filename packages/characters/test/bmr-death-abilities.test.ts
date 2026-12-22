import { describe, expect, it } from 'vitest';
import { createGameEngine, journalEntriesFor, type DeathTag, type EffectId, type GameId, type Player } from '@ticktale/core';
import { createStubDecisionGateway } from '@ticktale/core/testing';
import { testPlayer, testState } from '../../core/test/night-test-kit.js';
import { createTestHost } from '../../core/test/production-test-host.js';
import { createOfficialRegistry } from '../src/registry.js';
import { drunk, drunkDisguiseCandidates } from '../src/outsiders/drunk.js';

function harness(players: Player[], answers: readonly unknown[] = []) {
  const state = testState('night', 1, players);
  const registry = createOfficialRegistry();
  const host = createTestHost(state, registry, createStubDecisionGateway(answers, { autoConfirm: true }));
  const playerAt = (seat: number) => state.players.find(player => player.seat === seat)!;
  const context = (seat: number) => host.factory.buildContext(playerAt(seat));
  const attack = (seat: number, tags: readonly DeathTag[] = ['demon-ability']) => host.deathResolver.submit({
    target: { seat, alive: playerAt(seat).alive }, source: 'test:attack' as never, sourceSeat: null, tags,
  });
  const afflict = async (seat: number, kind: 'drunk' | 'poisoned') => {
    let effectId!: EffectId;
    await context(seat).update(draft => { effectId = draft.effects.create({ target: seat, kind }); });
    return () => context(seat).update(draft => draft.effects.end(effectId));
  };
  const assassinNight = async () => {
    const hook = registry.get('assassin')?.hooks.onNight;
    expect(hook).toBeTypeOf('function');
    await hook!(host.factory.buildNightContext({
      owner: playerAt(1), role: 'assassin', nightNumber: 2,
      night: { insert() {}, suppress() {}, suppressWake() {}, awaken() {} },
    }));
  };
  return { ...host, state, registry, playerAt, context, attack, afflict, assassinNight };
}

const teaTable = () => [
  testPlayer(1, { role: 'tealady' }),
  testPlayer(2, { role: 'fool' }),
  testPlayer(3, { role: 'washerwoman' }),
  testPlayer(4, { role: 'imp', alignment: 'evil' }),
  testPlayer(5, { role: 'chef' }),
];

it('新镇民可作为酒鬼的剧本内伪装候选', () => {
  expect(drunkDisguiseCandidates({ registry: createOfficialRegistry(), seats: [], scriptRoles: ['drunk', 'fool', 'tealady'] }).toSorted()).toEqual(['fool', 'tealady']);
});

it.each(['fool', 'tealady'])('酒鬼可按新镇民 %s 发牌而不获得真实保护', async disguise => {
  const h = harness([
    testPlayer(1, { role: 'drunk' }), testPlayer(2), testPlayer(3),
    testPlayer(4, { role: 'imp', alignment: 'evil' }), testPlayer(5),
  ], [disguise]);
  expect(await drunk.hooks.onSetup!(h.context(1))).toEqual({ role: disguise, alignment: 'good' });
  const target = disguise === 'fool' ? 1 : 2;
  await h.attack(target);
  expect(h.playerAt(target).alive).toBe(false);
});

describe('茶艺师的动态邻座保护', () => {
  it('间谍邻座的保护待裁量，弄臣的确定免死不受影响，实际下刀才登记并保护', async () => {
    const players = teaTable(); players[4]!.role = 'spy'; players[4]!.alignment = 'evil';
    const h = harness(players, [{ alignment: 'good' }]);
    const before = h.state.journal.entries.length;
    await expect(h.context(4).preview.death({ seat: 5, alive: true })).resolves.toEqual({
      state: 'needsRuling', protected: false, reasons: [],
    });
    await expect(h.context(4).preview.death({ seat: 2, alive: true })).resolves.toEqual({
      state: 'knownProtected', protected: true, reasons: [{ sourceSeat: 2, roleId: 'fool' }],
    });
    expect(h.state.journal.entries).toHaveLength(before);
    expect(h.context(2).state.usesRemaining?.fool).toBeUndefined();
    const result = await h.attack(2);
    expect(result.preventedBy).toContainEqual({ player: { seat: 1, alive: true }, plugin: 'tealady' });
    expect(h.context(2).state.usesRemaining?.fool).toBeUndefined();
    expect(h.playerAt(2).alive).toBe(true);
    expect(h.state.journal.entries.find(entry => entry.event.type === 'registration.resolved' && entry.event.seat === 5)).toMatchObject({
      audience: { kind: 'truth' }, event: { after: { alignment: 'good' } },
    });
  });
  it.each<{ tags: readonly DeathTag[] }>([{ tags: ['demon-ability'] }, { tags: ['execution'] }, { tags: [] }])('保护左右邻座免于死亡（$tags）', async ({ tags }) => {
    const h = harness(teaTable());
    for (const seat of [2, 5]) {
      const result = await h.attack(seat, tags);
      expect(result.actuallyDied).toEqual([]);
      expect(h.playerAt(seat).alive).toBe(true);
      expect(result.preventedBy).toContainEqual({ player: { seat: 1, alive: true }, plugin: 'tealady' });
    }
  });

  it('跳过死亡座位，按当前存活邻座重新保护', async () => {
    const players = teaTable();
    players[1]!.alive = false;
    const h = harness(players);
    await h.attack(3);
    expect(h.playerAt(3).alive).toBe(true);
    h.playerAt(3).alignment = 'evil';
    await h.attack(5);
    expect(h.playerAt(5).alive).toBe(false);
  });

  it('任一邻座邪恶时双方都失去保护', async () => {
    const players = teaTable();
    players[1]!.role = 'washerwoman';
    players[4]!.alignment = 'evil';
    const h = harness(players);
    await h.attack(2);
    expect(h.playerAt(2).alive).toBe(false);
  });

  it.each(['drunk', 'poisoned'] as const)('%s 时保护失效，恢复健康后重新生效', async kind => {
    const players = teaTable();
    players[1]!.role = 'washerwoman';
    const h = harness(players);
    const recover = await h.afflict(1, kind);
    await h.attack(2);
    expect(h.playerAt(2).alive).toBe(false);
    await recover();
    await h.attack(3);
    expect(h.playerAt(3).alive).toBe(true);
  });

  it('不保护自己，死亡后也不再保护原邻座', async () => {
    const h = harness(teaTable());
    await h.attack(1);
    await h.attack(5);
    expect(h.playerAt(1).alive).toBe(false);
    expect(h.playerAt(5).alive).toBe(false);
  });

  it('使用阵营登记：间谍可被当作善良邻座', async () => {
    const players = teaTable();
    players[1]!.role = 'spy';
    players[1]!.alignment = 'evil';
    const h = harness(players, [{ alignment: 'good' }]);
    await h.attack(5);
    expect(h.playerAt(5).alive).toBe(true);
  });

  it('使用阵营登记：陌客可被当作邪恶邻座', async () => {
    const players = teaTable();
    players[1]!.role = 'recluse';
    const h = harness(players, [{ alignment: 'evil' }]);
    await h.attack(5);
    expect(h.playerAt(5).alive).toBe(false);
  });

  it('模拟能力不能保护玩家', async () => {
    const h = harness(teaTable());
    const ctx = h.context(1).simulate('tealady', ['simulation']);
    expect(await h.registry.get('tealady')?.hooks.passive?.deathImmunity?.(ctx, {
      target: { seat: 5, alive: true }, source: 'test:attack' as never, sourceSeat: null, tags: [],
    }, 'night')).toBe(false);
  });
});

describe('弄臣的首次免死', () => {
  it.each<{ tags: readonly DeathTag[] }>([{ tags: ['demon-ability'] }, { tags: ['execution'] }])('仅首次真正将要死亡时免死（$tags）', async ({ tags }) => {
    const h = harness([testPlayer(1, { role: 'fool' }), testPlayer(2)]);
    await h.attack(1, tags);
    expect(h.playerAt(1).alive).toBe(true);
    await h.attack(1, tags);
    expect(h.playerAt(1).alive).toBe(false);
  });

  it('其他保护优先，不消耗弄臣的免死机会', async () => {
    const h = harness(teaTable());
    await h.attack(2);
    await h.attack(1);
    await h.attack(2);
    expect(h.playerAt(2).alive).toBe(true);
    await h.attack(2);
    expect(h.playerAt(2).alive).toBe(false);
  });

  it('死亡预览不消耗免死机会', async () => {
    const h = harness([testPlayer(1, { role: 'fool' }), testPlayer(2)]);
    await h.context(2).preview.death({ seat: 1, alive: true });
    await h.attack(1);
    expect(h.playerAt(1).alive).toBe(true);
  });

  it.each(['drunk', 'poisoned'] as const)('%s 时首次死亡仍消耗机会，恢复后不能重新免死', async kind => {
    const h = harness([testPlayer(1, { role: 'fool' }), testPlayer(2)]);
    const recover = await h.afflict(1, kind);
    await h.attack(1);
    expect(h.playerAt(1).alive).toBe(false);
    await recover();
    expect(h.context(1).state.usesRemaining?.fool).toBe(0);
  });

  it('模拟能力不免死，且记账不污染真实角色状态', async () => {
    const h = harness([testPlayer(1, { role: 'fool' }), testPlayer(2)]);
    const ctx = h.context(1).simulate('fool', ['simulation']);
    const hook = h.registry.get('fool')?.hooks.onWillDeath;
    expect(hook).toBeTypeOf('function');
    expect(await hook!(ctx, {
      target: { seat: 1, alive: true }, source: 'test:attack' as never, sourceSeat: null, tags: [],
    }, 'night')).toBe(false);
    expect(h.context(1).state.usesRemaining?.fool).toBeUndefined();
  });

  it('免死原因只写入机制日志，不向玩家透露角色能力', async () => {
    const h = harness([testPlayer(1, { role: 'fool' }), testPlayer(2)]);
    await h.attack(1);
    expect(h.playerAt(1).alive).toBe(true);
    expect(journalEntriesFor(h.state.journal, { kind: 'player', seat: 1 })).toEqual([]);
    expect(h.state.journal.entries.some(entry => entry.event.type === 'rule.applied' && entry.event.rule === 'abilityConsumed')).toBe(true);
  });
});

describe('刺客的限次穿透击杀', () => {
  const assassinTable = () => [
    testPlayer(1, { role: 'assassin', alignment: 'evil' }),
    testPlayer(2, { role: 'fool' }),
    testPlayer(3, { role: 'tealady' }),
    testPlayer(4, { role: 'soldier' }),
    testPlayer(5, { role: 'mayor' }),
  ];

  it('穿透弄臣和茶艺师的保护，且不触发弄臣免死', async () => {
    const h = harness(assassinTable(), [[2]]);
    await h.assassinNight();
    expect(h.playerAt(2).alive).toBe(false);
    expect(h.context(2).state.usesRemaining?.fool).toBeUndefined();
    expect(h.state.journal.entries.find(entry => entry.event.type === 'death.resolved')?.event).toMatchObject({
      seat: 2, outcome: 'killed', tags: ['pierce'], bypassedPreventions: [{ seat: 3, role: 'tealady' }],
    });
  });

  it('穿透死亡不触发镇长转移', async () => {
    const h = harness(assassinTable(), [[5]]);
    await h.assassinNight();
    expect(h.playerAt(5).alive).toBe(false);
    expect(h.playerAt(1).alive).toBe(true);
  });

  it('选择放弃后，下一晚仍可发动', async () => {
    const h = harness(assassinTable(), [[], [4]]);
    await h.assassinNight();
    expect(h.playerAt(4).alive).toBe(true);
    await h.assassinNight();
    expect(h.playerAt(4).alive).toBe(false);
  });

  it('发动后不再要求选择，也不会重复击杀', async () => {
    const h = harness(assassinTable(), [[4]]);
    await h.assassinNight();
    const count = h.state.journal.entries.length;
    await h.assassinNight();
    expect(h.state.journal.entries).toHaveLength(count);
  });

  it.each(['drunk', 'poisoned'] as const)('%s 时仍消耗能力，但目标不死', async kind => {
    const h = harness(assassinTable(), [[4]]);
    const recover = await h.afflict(1, kind);
    await h.assassinNight();
    expect(h.playerAt(4).alive).toBe(true);
    await recover();
    await h.assassinNight();
    expect(h.playerAt(4).alive).toBe(true);
    expect(h.context(1).state.usesRemaining?.assassin).toBe(0);
  });

  it('选择死者也消耗能力', async () => {
    const players = assassinTable();
    players[3]!.alive = false;
    const h = harness(players, [[4]]);
    await h.assassinNight();
    expect(h.context(1).state.usesRemaining?.assassin).toBe(0);
    expect(h.state.journal.entries.filter(entry => entry.event.type === 'life.changed')).toEqual([]);
  });

  it('通过真实引擎完成首夜互认、次夜行动与第三夜限次跳过', async () => {
    const engine = createGameEngine({
      registry: createOfficialRegistry(),
      gateway: createStubDecisionGateway([
        [2], [2], // 次夜：小恶魔先被茶艺师保护挡刀，刺客随后穿透保护
        [2], // 第三夜：小恶魔选死者；刺客已消耗，无需再给选择
      ], { autoConfirm: true }),
      random: { next: () => 0, int: min => min, pick: items => items[0]!, shuffle: items => items },
    });
    await engine.start({
      gameId: 'bmr-death-integration' as GameId,
      script: {
        roles: ['assassin', 'fool', 'tealady', 'soldier', 'imp', 'washerwoman', 'librarian', 'investigator'],
        minPlayers: 5, maxPlayers: 5,
      },
      seats: [
        { seat: 1, role: 'assassin' }, { seat: 2, role: 'fool' }, { seat: 3, role: 'tealady' },
        { seat: 4, role: 'soldier' }, { seat: 5, role: 'imp' },
      ],
      options: { spectatorVisibility: 'public' },
    });
    expect(engine.state.players.every(player => player.alive)).toBe(true);
    expect(journalEntriesFor(engine.state.journal, { kind: 'player', seat: 1 }).some(entry => entry.event.type === 'choice.made')).toBe(false);
    const actor = { kind: 'storyteller' } as const;
    for (let night = 2; night <= 3; night++) {
      await engine.dispatch({ type: 'enterDay', actor });
      await engine.dispatch({ type: 'endDay', actor });
      await engine.dispatch({ type: 'enterNight', actor });
    }
    expect(engine.state.players.find(player => player.seat === 2)?.alive).toBe(false);
    expect(engine.state.players.filter(player => player.alive)).toHaveLength(4);
    const own = journalEntriesFor(engine.state.journal, { kind: 'player', seat: 1 });
    expect(own.filter(entry => entry.event.type === 'choice.made')).toHaveLength(1);
    expect(own.some(entry => entry.event.type === 'death.resolved' || entry.event.type === 'action.resolved')).toBe(false);
  });
});
