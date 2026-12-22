import { describe, expect, it } from 'vitest';
import { createGameEngine, journalEntriesFor, runNight, type DeathTag, type EffectId, type GameId, type Player } from '@ticktale/core';
import { createStubDecisionGateway } from '@ticktale/core/testing';
import { testPlayer, testState } from '../../core/test/night-test-kit.js';
import { createTestHost } from '../../core/test/production-test-host.js';
import { createOfficialRegistry } from '../src/registry.js';
import { exorcist } from '../src/townsfolk/exorcist.js';
import { gambler } from '../src/townsfolk/gambler.js';
import { devilsAdvocate } from '../src/minions/devils-advocate.js';

async function registryWithNightRoles() {
  const registry = createOfficialRegistry();
  for (const plugin of [exorcist, gambler, devilsAdvocate]) registry.register(plugin);
  return registry;
}

async function harness(players: Player[], answers: readonly unknown[] = []) {
  const state = testState('night', 1, players);
  const registry = await registryWithNightRoles();
  const scriptRoles = players.map(player => player.role);
  const host = createTestHost(state, registry, createStubDecisionGateway(answers, { autoConfirm: true }), scriptRoles);
  const playerAt = (seat: number) => state.players.find(player => player.seat === seat)!;
  const context = (seat: number) => host.factory.buildContext(playerAt(seat));
  const act = async (seat: number, firstNight = false) => {
    const player = playerAt(seat);
    const hook = registry.get(player.role)?.hooks[firstNight ? 'onFirstNight' : 'onNight'];
    expect(hook).toBeTypeOf('function');
    await hook!(host.factory.buildNightContext({
      owner: player, role: player.role, nightNumber: firstNight ? 1 : state.dayNumber + 1,
      night: { insert() {}, suppress() {}, suppressWake() {}, awaken() {} },
    }));
  };
  const night = async (nightNumber: number) => {
    state.phase = 'night';
    state.dayNumber = nightNumber - 1;
    await runNight(state, { registry, buildContext: request => host.factory.buildNightContext(request) });
  };
  const attack = (seat: number, tags: readonly DeathTag[] = []) => host.deathResolver.submit({
    target: { seat, alive: playerAt(seat).alive }, source: 'test:attack' as never, sourceSeat: null, tags,
  });
  const afflict = async (seat: number, kind: 'drunk' | 'poisoned') => {
    let effectId!: EffectId;
    await context(seat).update(draft => { effectId = draft.effects.create({ target: seat, kind }); });
    return () => context(seat).update(draft => draft.effects.end(effectId));
  };
  const dusk = async (seat: number) => registry.get(playerAt(seat).role)?.hooks.onDusk?.(context(seat), {});
  return { ...host, state, registry, context, playerAt, act, night, attack, afflict, dusk };
}

const table = (role: string) => [
  testPlayer(1, { role, alignment: role === 'devilsadvocate' ? 'evil' : 'good' }),
  testPlayer(2, { role: 'imp', alignment: 'evil' }),
  testPlayer(3, { role: 'soldier' }), testPlayer(4, { role: 'chef' }), testPlayer(5, { role: 'baron', alignment: 'evil' }),
];

describe('驱魔人的夜醒压制', () => {
  it('首夜不行动，次夜在恶魔之前行动并仅向恶魔告知驱魔人', async () => {
    const h = await harness(table('exorcist'), [[2]]);
    await h.night(1);
    expect(h.state.journal.entries.filter(entry => entry.event.type === 'choice.made')).toEqual([]);
    const start = h.state.journal.entries.length;
    await h.night(2);
    expect(h.state.players.every(player => player.alive)).toBe(true);
    const entries = h.state.journal.entries.slice(start);
    expect(entries.filter(entry => entry.event.type === 'choice.made').map(entry => entry.actorSeat)).toEqual([1]);
    const demon = journalEntriesFor(h.state.journal, { kind: 'player', seat: 2 });
    expect(demon.some(entry => entry.event.type === 'information.received' &&
      entry.event.actualMessage.type === 'playerRole' && entry.event.actualMessage.player.seat === 1 &&
      entry.event.actualMessage.role === 'exorcist')).toBe(true);
    for (const viewer of [{ kind: 'player', seat: 1 }, { kind: 'player', seat: 3 }, { kind: 'spectator', fullTruth: false }] as const) {
      expect(journalEntriesFor({ ...h.state.journal, entries }, viewer).some(entry => entry.event.type === 'information.received')).toBe(false);
    }
  });

  it('没有命中恶魔时，恶魔仍正常选择并杀人', async () => {
    const h = await harness(table('exorcist'), [[4], [4]]);
    await h.night(2);
    expect(h.playerAt(4).alive).toBe(false);
  });

  it.each(['drunk', 'poisoned'] as const)('%s 时仍记住目标，不能连续选择同一人，也不压制恶魔', async kind => {
    const h = await harness(table('exorcist'), [[2], [2]]);
    await h.afflict(1, kind);
    await h.act(1);
    await expect(h.act(1)).rejects.toThrow('validation');
    expect(h.state.journal.entries.some(entry => entry.event.type === 'information.received')).toBe(false);
  });

  it.each(['drunk', 'poisoned'] as const)('%s 的驱魔人无法阻止恶魔主动行动', async kind => {
    const h = await harness(table('exorcist'), [[2], [4]]);
    await h.afflict(1, kind);
    await h.night(2);
    expect(h.playerAt(4).alive).toBe(false);
  });

  it('可选择自己或死者，死亡和换角清理连续选择限制', async () => {
    const h = await harness(table('exorcist'), [[1], [4], [4]]);
    await h.act(1);
    await h.attack(4);
    await h.act(1);
    await h.context(1).changeRole({ seat: 1, alive: true }, 'soldier');
    await h.context(1).changeRole({ seat: 1, alive: true }, 'exorcist');
    await h.act(1);
    await h.attack(1);
    expect(h.context(1).state.exorcist).toBeUndefined();
  });

  it('陌客按恶魔登记时，也会被通知且不会导致真实恶魔失去行动', async () => {
    const players = table('exorcist');
    players[3]!.role = 'recluse';
    const h = await harness(players, [[4], { team: 'demon' }, [3]]);
    await h.night(2);
    expect(h.state.journal.entries.some(entry => entry.event.type === 'information.received' && entry.event.recipientSeat === 4)).toBe(true);
    expect(h.state.journal.entries.some(entry => entry.event.type === 'choice.made' && entry.event.chooserSeat === 2)).toBe(true);
  });

  it('压制普卡的新选择，仍结算上一夜旧毒并解除中毒', async () => {
    const players = table('exorcist');
    players[1]!.role = 'pukka';
    const h = await harness(players, [[4], { type: 'evilNeighborPairs', count: 0 }, [2]]);
    await h.night(1);
    expect(h.context(4).self.status.poisoned).toBe(true);
    await h.night(2);
    expect(h.playerAt(4).alive).toBe(false);
    expect(h.context(4).self.status.poisoned).toBe(false);
    expect(h.state.journal.entries.filter(entry => entry.event.type === 'choice.made' && entry.event.chooserSeat === 2)).toHaveLength(1);
  });

  it('模拟驱魔人不能压制真实恶魔或给对方通知', async () => {
    const h = await harness(table('exorcist'), [[2], [4]]);
    const simulated = h.context(1).simulate('exorcist', ['simulation']);
    await h.registry.get('exorcist')!.hooks.onNight!({ ...simulated, nightNumber: 2 });
    await h.act(2);
    expect(h.playerAt(4).alive).toBe(false);
    expect(h.state.journal.entries.some(entry => entry.event.type === 'information.received')).toBe(false);
    expect(h.context(1).state.exorcist).toBeUndefined();
  });
});

describe('赌徒的角色猜测与普通死亡', () => {
  it('首夜不要求猜测，次夜在代言人和恶魔行动前猜错死亡', async () => {
    const players = table('gambler');
    players[4]!.role = 'devilsadvocate';
    const h = await harness(players, [[2], [3], 'chef', [4], [4]]);
    await h.night(1);
    expect(h.playerAt(1).alive).toBe(true);
    const start = h.state.journal.entries.length;
    await h.night(2);
    expect(h.playerAt(1).alive).toBe(false);
    expect(h.state.journal.entries.slice(start).filter(entry => entry.event.type === 'choice.made').map(entry => entry.actorSeat)).toEqual([1, 1, 5, 2]);
  });

  it.each([{ target: 1, guess: 'gambler' }, { target: 3, guess: 'soldier' }, { target: 4, guess: 'chef', dead: true }])('允许猜自己、他人或死者，猜对不死：$target', async ({ target, guess, dead }) => {
    const players = table('gambler');
    if (dead) players[3]!.alive = false;
    const h = await harness(players, [[target], guess]);
    await h.act(1);
    expect(h.playerAt(1).alive).toBe(true);
    expect(h.state.journal.entries.some(entry => entry.event.type === 'information.received')).toBe(false);
  });

  it('只能猜当前剧本内角色', async () => {
    const engine = createGameEngine({
      registry: await registryWithNightRoles(),
      gateway: createStubDecisionGateway([[3], 'clockmaker'], { autoConfirm: true }),
      random: { next: () => 0, int: min => min, pick: items => items[0]!, shuffle: items => items },
    });
    await engine.start({
      gameId: 'gambler-script-candidates' as GameId,
      script: { roles: ['gambler', 'imp', 'soldier', 'fool', 'assassin', 'washerwoman', 'librarian', 'investigator'], minPlayers: 5, maxPlayers: 5 },
      seats: [{ seat: 1, role: 'gambler' }, { seat: 2, role: 'imp' }, { seat: 3, role: 'soldier' }, { seat: 4, role: 'fool' }, { seat: 5, role: 'assassin' }],
      options: { spectatorVisibility: 'public' },
    });
    const actor = { kind: 'storyteller' } as const;
    await engine.dispatch({ type: 'enterDay', actor });
    await engine.dispatch({ type: 'endDay', actor });
    // 钟表匠虽在全局注册表中，但不在本剧本里，不能用作猜测。
    await expect(engine.dispatch({ type: 'enterNight', actor })).rejects.toThrow('validation');
  });

  it('猜错造成无恶魔或穿透标签的普通死亡', async () => {
    const h = await harness(table('gambler'), [[3], 'chef']);
    await h.act(1);
    expect(h.playerAt(1).alive).toBe(false);
    expect(h.state.journal.entries.find(entry => entry.event.type === 'death.resolved')?.event).toMatchObject({
      seat: 1, tags: [], outcome: 'killed',
    });
  });

  it('茶艺师的全来源保护能挡住猜错的死亡', async () => {
    const players = table('gambler');
    players[1]!.role = 'tealady';
    players[1]!.alignment = 'good';
    const h = await harness(players, [[4], 'soldier']);
    await h.act(1);
    expect(h.playerAt(1).alive).toBe(true);
    expect(h.state.journal.entries.some(entry => entry.event.type === 'death.resolved' && entry.event.outcome === 'prevented')).toBe(true);
  });

  it('陌客按所猜恶魔登记时，算作猜对', async () => {
    const players = table('gambler');
    players[3]!.role = 'recluse';
    const h = await harness(players, [[4], 'imp', { role: 'imp' }]);
    await h.act(1);
    expect(h.playerAt(1).alive).toBe(true);
  });

  it.each(['drunk', 'poisoned', 'simulated'] as const)('%s 时仍选择两次，猜错不会产生真实死亡', async kind => {
    const h = await harness(table('gambler'), [[3], 'chef']);
    if (kind === 'simulated') {
      await h.registry.get('gambler')!.hooks.onNight!({ ...h.context(1).simulate('gambler', ['simulation']), nightNumber: 2 });
    } else {
      await h.afflict(1, kind);
      await h.act(1);
    }
    expect(h.playerAt(1).alive).toBe(true);
    expect(h.state.journal.entries.filter(entry => entry.event.type === 'choice.made')).toHaveLength(2);
  });

  it('对错只由死亡表现，不给赌徒、其他玩家或旁观者私密结算答案', async () => {
    const h = await harness(table('gambler'), [[3], 'soldier']);
    await h.act(1);
    for (const viewer of [{ kind: 'player', seat: 1 }, { kind: 'player', seat: 3 }, { kind: 'spectator', fullTruth: false }] as const) {
      expect(journalEntriesFor(h.state.journal, viewer).some(entry => ['information.received', 'action.resolved', 'ruling.made'].includes(entry.event.type))).toBe(false);
    }
  });
});

describe('魔鬼代言人的处决保护', () => {
  it('正式提名处决成功而恶魔存活，下黄昏到期后隔日可正常处决恶魔', async () => {
    const engine = createGameEngine({
      registry: await registryWithNightRoles(),
      gateway: createStubDecisionGateway([
        [2],
        'inFavor', 'inFavor', 'inFavor', 'inFavor', 'inFavor',
        [1], [3],
        'inFavor', 'inFavor', 'inFavor', 'inFavor', 'inFavor',
      ], { autoConfirm: true }),
      random: { next: () => 0, int: min => min, pick: items => items[0]!, shuffle: items => items },
    });
    await engine.start({
      gameId: 'advocate-execution-integration' as GameId,
      script: { roles: ['devilsadvocate', 'imp', 'soldier', 'fool', 'chef', 'washerwoman', 'librarian', 'investigator'], minPlayers: 5, maxPlayers: 5 },
      seats: [{ seat: 1, role: 'devilsadvocate' }, { seat: 2, role: 'imp' }, { seat: 3, role: 'soldier' }, { seat: 4, role: 'fool' }, { seat: 5, role: 'chef' }],
      options: { spectatorVisibility: 'public' },
    });
    const actor = { kind: 'storyteller' } as const;
    await engine.dispatch({ type: 'enterDay', actor });
    await engine.dispatch({ type: 'nominate', actor: { kind: 'player', seat: 3 }, nominee: 2 });
    await engine.dispatch({ type: 'execute', actor });
    expect(engine.state.players.find(player => player.seat === 2)?.alive).toBe(true);
    expect(engine.state.dayState.executedToday).toBe(true);
    expect(engine.state.status).toBe('running');
    await engine.dispatch({ type: 'endDay', actor });
    await engine.dispatch({ type: 'enterNight', actor });
    await engine.dispatch({ type: 'enterDay', actor });
    await engine.dispatch({ type: 'nominate', actor: { kind: 'player', seat: 3 }, nominee: 2 });
    await engine.dispatch({ type: 'execute', actor });
    expect(engine.state.players.find(player => player.seat === 2)?.alive).toBe(false);
    expect(engine.state.verdict?.winner).toBe('good');
  });

  it('首夜即可保护自己，且次日处决免死', async () => {
    const h = await harness(table('devilsadvocate'), [[1]]);
    await h.act(1, true);
    h.state.phase = 'day';
    await h.attack(1, ['execution']);
    expect(h.playerAt(1).alive).toBe(true);
  });

  it.each([{ tags: [] }, { tags: ['demon-ability'] }, { tags: ['execution', 'pierce'] }] as { tags: DeathTag[] }[])('保护不拦普通死亡、恶魔死亡或穿透：$tags', async ({ tags }) => {
    const h = await harness(table('devilsadvocate'), [[4]]);
    await h.act(1);
    await h.attack(4, tags);
    expect(h.playerAt(4).alive).toBe(false);
  });

  it('保护在下一黄昏结束，但连续目标限制仍保留', async () => {
    const h = await harness(table('devilsadvocate'), [[4], [4]]);
    await h.act(1);
    await h.dusk(1);
    await h.attack(4, ['execution']);
    expect(h.playerAt(4).alive).toBe(false);
    h.playerAt(4).alive = true;
    await expect(h.act(1)).rejects.toThrow('validation');
  });

  it('不能选择死者', async () => {
    const players = table('devilsadvocate');
    players[3]!.alive = false;
    const h = await harness(players, [[4]]);
    await expect(h.act(1)).rejects.toThrow('validation');
  });

  it.each(['drunk', 'poisoned'] as const)('%s 选人只留下连续限制，恢复后也不补上这次保护', async kind => {
    const h = await harness(table('devilsadvocate'), [[4], [4]]);
    const recover = await h.afflict(1, kind);
    await h.act(1);
    await recover();
    await h.attack(4, ['execution']);
    expect(h.playerAt(4).alive).toBe(false);
    h.playerAt(4).alive = true;
    await expect(h.act(1)).rejects.toThrow('validation');
  });

  it.each(['drunk', 'poisoned', 'retarget'] as const)('已建立保护后发生 %s，处决原目标会真实死亡', async cause => {
    const h = await harness(table('devilsadvocate'), cause === 'retarget' ? [[4], [3]] : [[4]]);
    await h.act(1);
    if (cause === 'retarget') await h.act(1);
    else await h.afflict(1, cause);
    h.state.phase = 'day';
    await h.attack(4, ['execution']);
    expect(h.playerAt(4).alive).toBe(false);
  });

  it.each(['drunk', 'poisoned'] as const)('健康建立的保护在 %s 时暂停，恢复后仍有效', async kind => {
    const h = await harness(table('devilsadvocate'), [[4]]);
    await h.act(1);
    const recover = await h.afflict(1, kind);
    expect(await h.context(3).preview.death({ seat: 4, alive: true }, { tags: ['execution'] }))
      .toEqual({ state: 'needsRuling', reasons: [], protected: false });
    await recover();
    await h.attack(4, ['execution']);
    expect(h.playerAt(4).alive).toBe(true);
  });

  it.each(['death', 'roleChange'] as const)('%s 后解除保护与连续限制', async reason => {
    const h = await harness(table('devilsadvocate'), [[4]]);
    await h.act(1);
    if (reason === 'death') await h.attack(1);
    else await h.context(1).changeRole({ seat: 1, alive: true }, 'soldier');
    await h.attack(4, ['execution']);
    expect(h.playerAt(4).alive).toBe(false);
    expect(h.context(1).state.devilsAdvocate).toBeUndefined();
  });

  it('新的选择替换旧保护，且能隔夜重新选择先前目标', async () => {
    const h = await harness(table('devilsadvocate'), [[4], [3], [4]]);
    await h.act(1);
    await h.act(1);
    expect(await h.context(3).preview.death({ seat: 4, alive: true }, { tags: ['execution'] }))
      .toEqual({ state: 'needsRuling', reasons: [], protected: false });
    await h.act(1);
    await h.attack(4, ['execution']);
    expect(h.playerAt(4).alive).toBe(true);
  });

  it('模拟能力无法保护玩家，且不污染实际角色状态', async () => {
    const h = await harness(table('devilsadvocate'), [[4]]);
    await h.registry.get('devilsadvocate')!.hooks.onNight!({ ...h.context(1).simulate('devilsadvocate', ['simulation']), nightNumber: 2 });
    await h.attack(4, ['execution']);
    expect(h.playerAt(4).alive).toBe(false);
    expect(h.context(1).state.devilsAdvocate).toBeUndefined();
  });

  it('真实保护状态和免死原因只进入机制日志，不向被保者或旁观者透露来源', async () => {
    const h = await harness(table('devilsadvocate'), [[4]]);
    await h.act(1);
    await h.attack(4, ['execution']);
    expect(h.playerAt(4).alive).toBe(true);
    for (const viewer of [{ kind: 'player', seat: 1 }, { kind: 'player', seat: 4 }, { kind: 'spectator', fullTruth: false }] as const) {
      expect(journalEntriesFor(h.state.journal, viewer).some(entry => ['privateState.changed', 'action.resolved', 'death.resolved'].includes(entry.event.type))).toBe(false);
    }
    expect(h.state.journal.entries.some(entry => entry.event.type === 'privateState.changed')).toBe(true);
  });
});
