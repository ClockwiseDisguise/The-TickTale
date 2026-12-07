import { describe, expect, it } from 'vitest';
import {
  createDayBus, nominate, runNight, settleExecution,
  type CharacterPlugin, type DeathTag, type EffectId, type Phase, type Player,
} from '@ticktale/core';
import { createStubDecisionGateway } from '@ticktale/core/testing';
import { executeSeat } from '../../core/src/day/execution.js';
import { createTestHost } from '../../core/test/production-test-host.js';
import { testPlayer, testState } from '../../core/test/night-test-kit.js';
import { createCharacterRegistry } from '../src/registry.js';
import { imp } from '../src/demons/imp.js';
import { pukka } from '../src/demons/pukka.js';
import { mayor } from '../src/townsfolk/mayor.js';
import { philosopher } from '../src/townsfolk/philosopher.js';
import { princess } from '../src/townsfolk/princess.js';

async function harness(options: {
  roles?: readonly string[]; phase?: Phase; day?: number;
  answers?: readonly unknown[]; extra?: readonly CharacterPlugin[];
} = {}) {
  const registry = createCharacterRegistry([
    princess, imp, pukka, mayor, philosopher,
    { id: 'villager', team: 'townsfolk', hooks: {} },
    { id: 'bluff', team: 'townsfolk', hooks: {} },
    { id: 'test-demon', team: 'demon', hooks: {} },
    ...options.extra ?? [],
  ]);
  const state = testState(options.phase ?? 'day', options.day ?? 1,
    (options.roles ?? ['princess', 'test-demon', 'villager', 'villager', 'villager'])
      .map((role, index) => testPlayer(index + 1, { role, alignment: registry.get(role)?.team === 'demon' ? 'evil' : 'good' })));
  const host = createTestHost(state, registry, createStubDecisionGateway(options.answers ?? [], { autoConfirm: true }));
  const player = (seat: number): Player => state.players.find(value => value.seat === seat)!;
  const ctx = (seat = 1) => host.factory.buildContext(player(seat));
  const bus = createDayBus(state, { registry, buildContext: value => host.factory.buildContext(value) });
  const voteGateway = createStubDecisionGateway(Array.from({ length: 100 }, () => 'inFavor'), { autoConfirm: true });
  const nomination = (nominee = 3, nominator = 1) => nominate(state, { nominator, nominee }, { bus, gateway: voteGateway });
  const execute = () => settleExecution(state, { bus, deathResolver: host.deathResolver });
  const day = async (number: number) => {
    state.phase = 'day'; state.dayNumber = number;
    state.dayState = { nominations: [], pendingExecution: null, executedToday: false, dayEnded: false };
    await bus.emit({ type: 'dawn' });
  };
  const night = async (number = state.dayNumber + 1, act = false) => {
    state.phase = 'night'; state.dayNumber = number - 1;
    if (act) await runNight(state, { registry, buildContext: request => host.factory.buildNightContext(request,
      { tags: registry.get(request.role)?.team === 'demon' ? ['demon-ability'] : [] }) });
  };
  const attack = (seat = 4, tags: readonly DeathTag[] = ['demon-ability']) => ctx(2).kill(player(seat), { tags });
  const afflict = async (seat = 1, kind: 'drunk' | 'poisoned' = 'poisoned') => {
    let id!: EffectId;
    await ctx(2).update(draft => { id = draft.effects.create({ target: seat, kind }); });
    return () => ctx(2).update(draft => draft.effects.end(id));
  };
  for (const current of state.players) await registry.get(current.role)?.hooks.onSetup?.(ctx(current.seat));
  return { ...host, state, registry, player, ctx, bus, nominate: nomination, execute, day, night, attack, afflict };
}

describe('公主首个白天的提名处决事实', () => {
  it('首日成功提名并处决后，恶魔仍选择目标但不能杀死任何玩家', async () => {
    const h = await harness({ roles: ['princess', 'imp', 'villager', 'villager', 'villager'], answers: [[4]] });
    await h.nominate();
    expect(await h.execute()).toMatchObject({ seat: 3, died: true });
    await h.night(2, true);
    expect(h.player(4).alive).toBe(true);
    expect(h.state.journal.entries.map(entry => entry.event)).toContainEqual(expect.objectContaining({
      type: 'choice.made', chooserSeat: 2, displayRole: 'imp', selection: { seats: [4] },
    }));
    expect(h.state.journal.entries.map(entry => entry.event)).toContainEqual(expect.objectContaining({
      type: 'death.resolved', seat: 4, outcome: 'prevented', sourceSeat: 2,
    }));
    expect((await h.attack(5)).actuallyDied).toEqual([]);
  });

  it('被处决者没有死亡也满足条件', async () => {
    const h = await harness({ roles: ['princess', 'test-demon', 'protected', 'villager', 'villager'], extra: [{
      id: 'protected', team: 'townsfolk', hooks: { passive: { deathImmunity: (_ctx, intent) => intent.tags.includes('execution') } },
    }] });
    await h.nominate();
    expect(await h.execute()).toMatchObject({ seat: 3, died: false });
    await h.night(); await h.attack();
    expect(h.player(4).alive).toBe(true);
  });

  it.each(['drunk', 'poisoned'] as const)('白天%s但夜间恢复健康，仍阻止恶魔致死', async kind => {
    const h = await harness(); const recover = await h.afflict(1, kind);
    await h.nominate(); await h.execute(); await h.night(); await recover(); await h.attack();
    expect(h.player(4).alive).toBe(true);
  });

  it.each(['drunk', 'poisoned'] as const)('白天健康但夜间%s时不阻止，恢复后本夜后续致死被阻止', async kind => {
    const h = await harness();
    await h.nominate(); await h.execute(); await h.night();
    const recover = await h.afflict(1, kind);
    await h.attack(); expect(h.player(4).alive).toBe(false);
    await recover(); await h.attack(5); expect(h.player(5).alive).toBe(true);
  });

  it('别人提名后处决相同玩家不会触发', async () => {
    const h = await harness();
    await h.nominate(3, 5); await h.execute(); await h.night(); await h.attack();
    expect(h.player(4).alive).toBe(false);
  });

  it('提名后仅普通死亡不算处决', async () => {
    const h = await harness();
    await h.nominate(); await h.ctx(2).kill(h.player(3)); await h.night(); await h.attack();
    expect(h.player(4).alive).toBe(false);
  });

  it('公主自提名并处决自己，即使免于死亡也不能触发', async () => {
    const h = await harness({ roles: ['princess', 'test-demon', 'execution-ward', 'villager', 'villager'], extra: [{
      id: 'execution-ward', team: 'townsfolk', hooks: { passive: { deathImmunity: (_ctx, intent) => intent.tags.includes('execution') } },
    }] });
    await h.nominate(1); expect(await h.execute()).toMatchObject({ died: false });
    await h.night(); await h.attack(); expect(h.player(4).alive).toBe(false);
  });

  it('能力直接处决没有继承公主之前提名的归属', async () => {
    const h = await harness(); await h.nominate();
    await executeSeat(h.state, 3, { bus: h.bus, deathResolver: h.deathResolver });
    await h.night(); await h.attack(); expect(h.player(4).alive).toBe(false);
  });

  it('处决其他玩家不借用公主提名的结果', async () => {
    const h = await harness(); await h.nominate(5);
    await executeSeat(h.state, 3, { bus: h.bus, deathResolver: h.deathResolver }, 1);
    await h.night(); await h.attack(); expect(h.player(4).alive).toBe(false);
  });

  it('不在首个白天提名处决，后续白天没有补用机会', async () => {
    const h = await harness(); await h.day(2);
    await h.nominate(); await h.execute(); await h.night(); await h.attack();
    expect(h.player(4).alive).toBe(false);
  });

  it('首日触发只限制随后一夜，不限制当天或下一夜', async () => {
    const h = await harness(); await h.nominate(); await h.execute();
    expect(await h.ctx(2).preview.death(h.player(4), { tags: ['demon-ability'] })).toMatchObject({ state: 'knownUnprotected', protected: false });
    await h.night(); expect(await h.ctx(2).preview.death(h.player(4), { tags: ['demon-ability'] })).toMatchObject({ state: 'knownProtected', protected: true });
    await h.night(3); await h.attack(); expect(h.player(4).alive).toBe(false);
  });

  it('夜间处决不满足白天条件', async () => {
    const h = await harness(); await h.nominate(); await h.night();
    await executeSeat(h.state, 3, { bus: h.bus, deathResolver: h.deathResolver }, 1);
    await h.attack(); expect(h.player(4).alive).toBe(false);
  });
});

describe('公主只限制恶魔能力的致死部分', () => {
  it('穿透死亡也被限制，预览与实际结算一致且预览不改变状态', async () => {
    const h = await harness(); await h.nominate(); await h.execute(); await h.night();
    const before = structuredClone(h.pluginStates.get(1));
    const journalLength = h.state.journal.entries.length;
    expect(await h.ctx(2).preview.death(h.player(4), { tags: ['demon-ability', 'pierce'] })).toEqual({
      state: 'knownProtected', reasons: [{ sourceSeat: 1, roleId: 'princess' }], protected: true,
    });
    expect(h.pluginStates.get(1)).toEqual(before); expect(h.state.journal.entries).toHaveLength(journalLength);
    await h.attack(4, ['demon-ability', 'pierce']); expect(h.player(4).alive).toBe(true);
  });

  it.each<{ tags: DeathTag[] }>([{ tags: [] }, { tags: ['pierce'] }, { tags: ['execution'] }])('非恶魔能力标签$tags正常致死', async ({ tags }) => {
    const h = await harness(); await h.nominate(); await h.execute(); await h.night();
    await h.attack(4, tags); expect(h.player(4).alive).toBe(false);
  });

  it('限制先于镇长转嫁，不产生替死者', async () => {
    const h = await harness({ roles: ['princess', 'test-demon', 'villager', 'mayor', 'villager'], answers: [[5]] });
    await h.nominate(); await h.execute(); await h.night();
    expect((await h.attack()).actuallyDied).toEqual([]);
    expect(h.player(4).alive).toBe(true); expect(h.player(5).alive).toBe(true);
    expect(h.state.journal.entries.some(entry => entry.event.type === 'rule.applied' && entry.event.rule === 'redirect')).toBe(false);
  });

  it('保留恶魔来源的转嫁死亡不能绕过限制', async () => {
    const h = await harness({ roles: ['princess', 'test-demon', 'villager', 'mayor', 'villager'], answers: [[5]] });
    await h.nominate(); await h.execute(); await h.night();
    await mayor.hooks.onWillDeath!(h.ctx(4), {
      target: h.player(4), source: 'test:demon' as never, sourceSeat: 2, tags: ['demon-ability'],
    }, 'night');
    expect(h.player(4).alive).toBe(true); expect(h.player(5).alive).toBe(true);
  });

  it('普卡继续选择并下毒，旧毒的延迟死亡被限制后仍正常解毒', async () => {
    const h = await harness({ phase: 'night', day: 0,
      roles: ['princess', 'pukka', 'villager', 'villager', 'villager'], answers: [true, ['mayor', 'philosopher', 'bluff'], [4], [5]],
    });
    await h.night(1, true); expect(h.ctx(4).self.status.poisoned).toBe(true);
    await h.day(1); await h.nominate(); await h.execute(); await h.night(2, true);
    expect(h.player(4).alive).toBe(true); expect(h.ctx(4).self.status.poisoned).toBe(false);
    expect(h.ctx(5).self.status.poisoned).toBe(true);
    expect(h.state.journal.entries.map(entry => entry.event)).toContainEqual(expect.objectContaining({
      type: 'death.resolved', seat: 4, sourceSeat: 2, outcome: 'prevented', tags: ['demon-ability'],
    }));
  });

  it('恶魔本夜先毒公主时，随后延迟死亡恢复正常', async () => {
    const h = await harness({ phase: 'night', day: 0,
      roles: ['princess', 'pukka', 'villager', 'villager', 'villager'], answers: [true, ['mayor', 'philosopher', 'bluff'], [4], [1]],
    });
    await h.night(1, true); await h.day(1); await h.nominate(); await h.execute(); await h.night(2, true);
    expect(h.ctx().self.status.poisoned).toBe(true); expect(h.player(4).alive).toBe(false);
  });
});

describe('公主能力实例的创建、借用与生命周期', () => {
  it.each(['day', 'night'] as const)('游戏中%s创建的公主在自己的第一个白天有效', async phase => {
    const h = await harness({ roles: ['villager', 'test-demon', 'villager', 'villager', 'villager'], phase, day: 3 });
    await h.ctx(2).changeRole(h.player(1), 'princess');
    await h.day(phase === 'night' ? 4 : 3); await h.nominate(); await h.execute(); await h.night(); await h.attack();
    expect(h.player(4).alive).toBe(true);
  });

  it('成为公主之前作出的提名不属于新能力实例', async () => {
    const h = await harness({ roles: ['villager', 'test-demon', 'villager', 'villager', 'villager'] });
    await h.nominate(); await h.ctx(2).changeRole(h.player(1), 'princess'); await h.execute();
    await h.night(); await h.attack(); expect(h.player(4).alive).toBe(false);
  });

  it('失去角色后本夜限制终止，再次成为公主不继承旧提名', async () => {
    const h = await harness(); await h.nominate(); await h.execute(); await h.night();
    await h.ctx(2).changeRole(h.player(1), 'villager');
    await h.ctx(2).changeRole(h.player(1), 'princess');
    await h.attack(); expect(h.player(4).alive).toBe(false);
  });

  it('公主死亡后限制终止', async () => {
    const h = await harness(); await h.nominate(); await h.execute(); await h.night();
    await h.attack(1, []); await h.attack(); expect(h.player(4).alive).toBe(false);
  });

  it('复活不会产生新的首个白天', async () => {
    const h = await harness(); await h.ctx(2).kill(h.player(1));
    await h.day(3); await h.ctx(2).revive(h.player(1));
    await h.nominate(); await h.execute(); await h.night(); await h.attack();
    expect(h.player(4).alive).toBe(false);
  });

  it('本夜复活可以恢复已有能力，但不能延长到其他夜晚', async () => {
    const h = await harness(); await h.nominate(); await h.execute(); await h.night();
    await h.attack(1, []); await h.ctx(2).revive(h.player(1));
    await h.attack(); expect(h.player(4).alive).toBe(true);
    await h.night(3); await h.attack(5); expect(h.player(5).alive).toBe(false);
  });

  it('模拟和已禁用的能力都不会限制真实死亡', async () => {
    const h = await harness(); await h.nominate(); await h.execute(); await h.night();
    const intent = { target: h.player(4), source: 'test:demon' as never, sourceSeat: 2, tags: ['demon-ability'] as const };
    const simulated = h.ctx().simulate('princess', []);
    expect(await princess.hooks.passive?.suppressDeath?.(simulated, intent, 'night') ?? false).toBe(false);
    const ctx = h.ctx();
    expect(await princess.hooks.passive?.suppressDeath?.({ ...ctx, ability: { ...ctx.ability, active: false } }, intent, 'night') ?? false).toBe(false);
  });

  it('哲学家于中途夜晚获得公主能力后在随后白天触发，真实身份仍是哲学家', async () => {
    const h = await harness({ roles: ['philosopher', 'test-demon', 'villager', 'villager', 'villager'],
      phase: 'night', day: 3, answers: ['princess'],
    });
    await h.night(4, true); await h.day(4); await h.nominate(); await h.execute(); await h.night(5);
    await h.attack(); expect(h.player(4).alive).toBe(true); expect(h.player(1).role).toBe('philosopher');
  });
});
