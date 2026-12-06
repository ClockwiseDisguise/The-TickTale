import { describe, expect, it } from 'vitest';
import {
  createContextFactory, createDeathResolver, createDecisionGateway, journalEntriesFor, statusOf,
  type CharacterPlugin, type ContextFactory, type DeathTag, type EffectId,
  type DecisionGateway, type GameState, type NightContext, type Player, type PluginState,
} from '@ticktale/core';
import { createStubDecisionGateway } from '@ticktale/core/testing';
import { createCharacterRegistry } from '../src/registry.js';
import { sailor } from '../src/townsfolk/sailor.js';
import { innkeeper } from '../src/townsfolk/innkeeper.js';
import { courtier } from '../src/townsfolk/courtier.js';

function harness(plugin: CharacterPlugin, answers: readonly unknown[], duplicate = false, gateway?: DecisionGateway) {
  const players: Player[] = [plugin.id, 'target', 'second', 'dead', 'controller', duplicate ? 'target' : 'third'].map((role, index) => ({
    seat: index + 1, role, alignment: 'good', alive: index !== 3, votes: 1, status: { effects: [] },
  }));
  const state: GameState = {
    gameId: 'bmr-maladies' as GameState['gameId'], players,
    setup: { spectatorVisibility: 'public' }, phase: 'night', dayNumber: 1,
    status: 'running', verdict: null,
    dayState: { nominations: [], pendingExecution: null, executedToday: false, dayEnded: false },
    journal: { entries: [], revealed: false },
  };
  const registry = createCharacterRegistry([sailor, innkeeper, courtier,
    ...['target', 'second', 'dead', 'controller', 'third', 'absent'].map(id => ({ id, team: 'townsfolk' as const, hooks: {} })),
  ]);
  let contexts: ContextFactory;
  const deathResolver = createDeathResolver(state, { registry, buildContext: player => contexts.buildContext(player) });
  contexts = createContextFactory({
    state, registry, deathResolver,
    pluginStates: new Map<number, PluginState>(players.map(player => [player.seat, {}])),
    gateway: gateway ?? createStubDecisionGateway(answers, { autoConfirm: true }),
    random: { next: () => 0, int: min => min, pick: items => items[0]!, shuffle: items => items },
  });
  const player = (seat: number) => players[seat - 1]!;
  const ctx = (seat = 1) => contexts.buildContext(player(seat));
  const nightCtx = (nightNumber = 2): NightContext => contexts.buildNightContext({
    owner: player(1), role: plugin.id, nightNumber,
    night: { insert() {}, suppress() {}, suppressWake() {}, awaken() {} },
  });
  const act = (nightNumber = 2) => (nightNumber === 1 ? plugin.hooks.onFirstNight : plugin.hooks.onNight)!(nightCtx(nightNumber));
  const dusk = () => plugin.hooks.onDusk!(ctx(), {});
  const dawn = () => plugin.hooks.onDawn!(ctx(), {});
  const attack = (seat: number, tags: readonly DeathTag[] = []) => deathResolver.submit({
    target: { seat, alive: player(seat).alive }, source: 'test:attack' as never, sourceSeat: null, tags,
  });
  const afflict = async (seat: number, kind: 'drunk' | 'poisoned' = 'drunk') => {
    let effect!: EffectId;
    await ctx(5).update(draft => { effect = draft.effects.create({ target: seat, kind }); });
    return effect;
  };
  const end = (id: EffectId) => ctx(5).update(draft => draft.effects.end(id));
  const drunk = (seat: number) => statusOf(player(seat)).drunk;
  const effect = (seat: number) => player(seat).status.effects.find(item => item.source.role === plugin.id)!;
  const simulate = () => Object.assign(nightCtx().simulate(plugin.id, ['simulation']), { nightNumber: 2 });
  return { state, player, ctx, nightCtx, act, dusk, dawn, attack, afflict, end, drunk, effect, simulate };
}

describe('水手的醉酒与常驻免死', () => {
  it.each(['night', 'day'] as const)('尚未行动的清醒水手在 %s 免于普通死亡及处决', async phase => {
    const h = harness(sailor, []);
    h.state.phase = phase;
    await h.attack(1, ['execution']);
    expect(h.player(1).alive).toBe(true);
  });

  it('首夜选择活人，并由说书人在水手与目标之间指定醉酒到黄昏', async () => {
    const h = harness(sailor, [[2], [2]]);
    await h.act(1);
    expect(h.drunk(2)).toBe(true);
    expect(h.drunk(1)).toBe(false);
    await h.attack(1);
    expect(h.player(1).alive).toBe(true);
    await h.dusk();
    expect(h.drunk(2)).toBe(false);
    expect(h.effect(2).state).toBe('ended');
  });

  it('可以选择自己，自身醉酒保持锚定并失去免死', async () => {
    const h = harness(sailor, [[1], [1]]);
    await h.act();
    expect(h.drunk(1)).toBe(true);
    expect(h.effect(1).state).toBe('active');
    await h.attack(1);
    expect(h.player(1).alive).toBe(false);
    expect(h.drunk(1)).toBe(false);
  });

  it('拒绝选择死者', async () => {
    await expect(harness(sailor, [[4]]).act()).rejects.toThrow();
  });

  it('拒绝说书人把第三人指定为醉酒对象', async () => {
    await expect(harness(sailor, [[2], [3]]).act()).rejects.toThrow();
  });

  it('穿透死亡绕过清醒水手的保护', async () => {
    const h = harness(sailor, []);
    expect(await h.ctx(5).preview.death({ seat: 1, alive: true })).toMatchObject({ state: 'knownProtected', protected: true });
    await h.attack(1, ['pierce']);
    expect(h.player(1).alive).toBe(false);
  });
});

describe('旅店老板分开处理保护与醉酒的时限', () => {
  it('任意两人受所有来源的夜间死亡保护，黎明结束保护但保留醉酒至黄昏', async () => {
    const h = harness(innkeeper, [[2, 3], [2]]);
    await h.act();
    expect(h.drunk(2)).toBe(true);
    for (const tags of [[], ['demon-ability'], ['execution']] as const) {
      await h.attack(2, tags);
      await h.attack(3, tags);
    }
    expect(h.player(2).alive).toBe(true);
    expect(h.player(3).alive).toBe(true);
    await h.dawn();
    expect(h.drunk(2)).toBe(true);
    await h.attack(3);
    expect(h.player(3).alive).toBe(false);
    await h.dusk();
    expect(h.drunk(2)).toBe(false);
  });

  it('白天即使尚未发送黎明钩子也不保护', async () => {
    const h = harness(innkeeper, [[2, 3], [2]]);
    await h.act();
    h.state.phase = 'day';
    await h.attack(3, ['execution']);
    expect(h.player(3).alive).toBe(false);
    expect(h.drunk(2)).toBe(true);
  });

  it('可以选择自己与死者，醉酒自己会使两份保护失效且保持自身醉酒', async () => {
    const h = harness(innkeeper, [[1, 4], [1]]);
    await h.act();
    expect(h.drunk(1)).toBe(true);
    expect(h.effect(1).state).toBe('active');
    await h.attack(1);
    expect(h.player(1).alive).toBe(false);
    expect(h.drunk(1)).toBe(false);
  });

  it('醉酒自己时另一个受选玩家也不受保护', async () => {
    const h = harness(innkeeper, [[1, 2], [1]]);
    await h.act();
    await h.attack(2);
    expect(h.player(2).alive).toBe(false);
    expect(h.drunk(1)).toBe(true);
  });

  it('拒绝重复玩家或未被选择的醉酒对象', async () => {
    await expect(harness(innkeeper, [[2, 2]]).act()).rejects.toThrow();
    await expect(harness(innkeeper, [[2, 3], [1]]).act()).rejects.toThrow();
  });

  it('穿透死亡仍会杀死受保护者', async () => {
    const h = harness(innkeeper, [[2, 3], [2]]);
    await h.act();
    expect(await h.ctx(5).preview.death({ seat: 3, alive: true })).toMatchObject({ state: 'knownProtected', protected: true });
    await h.attack(3, ['pierce']);
    expect(h.player(3).alive).toBe(false);
  });

  it('来源中毒时暂停醉酒和保护，恢复时保留同一个醉酒效果', async () => {
    const h = harness(innkeeper, [[2, 3], [2]]);
    await h.act();
    expect(h.drunk(2)).toBe(true);
    const id = h.effect(2).id;
    const poison = await h.afflict(1, 'poisoned');
    expect(h.drunk(2)).toBe(false);
    expect(h.ctx().effects.get(id)?.state).toBe('suspended');
    await h.attack(3);
    expect(h.player(3).alive).toBe(false);
    await h.end(poison);
    expect(h.drunk(2)).toBe(true);
    expect(h.effect(2).id).toBe(id);
    await h.attack(2);
    expect(h.player(2).alive).toBe(true);
  });
});

describe('侍臣的角色选择与三昼夜限次', () => {
  it('首夜选择角色后立即醉酒，第三次黄昏到期且不再选择', async () => {
    const h = harness(courtier, ['target']);
    await h.act(1);
    expect(h.drunk(2)).toBe(true);
    await h.dusk();
    await h.act(2);
    expect(h.drunk(2)).toBe(true);
    await h.dusk();
    await h.act(3);
    expect(h.drunk(2)).toBe(true);
    await h.dusk();
    expect(h.drunk(2)).toBe(false);
    await h.act(4);
    expect(h.ctx().state.usesRemaining?.courtier).toBe(0);
    expect(h.state.journal.entries.filter(entry => entry.event.type === 'information.received')).toEqual([]);
  });

  it('放弃使用不消耗，后续可以选择不在场的剧本角色且仍消耗', async () => {
    const h = harness(courtier, [null, 'absent']);
    await h.act(1);
    expect(h.ctx().state.usesRemaining?.courtier ?? 1).toBe(1);
    await h.act(2);
    expect(h.ctx().state.usesRemaining?.courtier).toBe(0);
    expect(h.state.players.some(player => statusOf(player).drunk)).toBe(false);
    await h.act(3);
  });

  it('可以选择自己的角色，保持自身醉酒直到第三次黄昏', async () => {
    const h = harness(courtier, ['courtier']);
    await h.act();
    expect(h.drunk(1)).toBe(true);
    expect(h.effect(1).state).toBe('active');
    await h.dusk();
    await h.dusk();
    expect(h.drunk(1)).toBe(true);
    await h.dusk();
    expect(h.drunk(1)).toBe(false);
  });

  it('同角色在场多人时说书人仅指定一人醉酒', async () => {
    const h = harness(courtier, ['target', [6]], true);
    await h.act();
    expect(h.drunk(2)).toBe(false);
    expect(h.drunk(6)).toBe(true);
  });

  it('选择在场的死亡角色也消耗并只作用于该玩家', async () => {
    const h = harness(courtier, ['dead']);
    await h.act();
    expect(h.drunk(4)).toBe(true);
    expect(h.ctx().state.usesRemaining?.courtier).toBe(0);
  });

  it('多名同角色时拒绝说书人选择无关玩家', async () => {
    await expect(harness(courtier, ['target', [3]], true).act()).rejects.toThrow();
  });

  it.each(['drunk', 'poisoned'] as const)('%s 时使用也消耗，恢复后不会补建醉酒效果', async kind => {
    const h = harness(courtier, ['target']);
    const malady = await h.afflict(1, kind);
    await h.act();
    expect(h.ctx().state.usesRemaining?.courtier).toBe(0);
    expect(h.drunk(2)).toBe(false);
    await h.end(malady);
    await h.act(3);
    expect(h.drunk(2)).toBe(false);
  });

  it('来源暂停期间仍计算黄昏，到期后恢复也不会重新醉酒目标', async () => {
    const h = harness(courtier, ['target']);
    await h.act();
    expect(h.drunk(2)).toBe(true);
    const malady = await h.afflict(1);
    expect(h.drunk(2)).toBe(false);
    await h.dusk();
    await h.dusk();
    await h.dusk();
    await h.end(malady);
    expect(h.drunk(2)).toBe(false);
    expect(h.effect(2).state).toBe('ended');
  });
});

describe.each([
  { plugin: sailor, answers: [[2], [2]] },
  { plugin: innkeeper, answers: [[2, 3], [2]] },
  { plugin: courtier, answers: ['target'] },
])('$plugin.id 统一效果生命周期', ({ plugin, answers }) => {
  it.each(['drunk', 'poisoned'] as const)('来源 %s 暂停对外醉酒，恢复同一效果且不会结束其他来源的效果', async kind => {
    const h = harness(plugin, answers);
    await h.act();
    expect(h.drunk(2)).toBe(true);
    const id = h.effect(2).id;
    const other = await h.afflict(2);
    const malady = await h.afflict(1, kind);
    expect(h.ctx().effects.get(id)?.state).toBe('suspended');
    expect(h.ctx().effects.get(other)?.state).toBe('active');
    await h.end(other);
    expect(h.drunk(2)).toBe(false);
    await h.end(malady);
    expect(h.drunk(2)).toBe(true);
    expect(h.effect(2).id).toBe(id);
  });

  it.each(['death', 'roleChange'] as const)('%s 经真实宿主入口清理对外醉酒', async reason => {
    const h = harness(plugin, answers);
    await h.act();
    expect(h.drunk(2)).toBe(true);
    if (reason === 'death') await h.attack(1, ['pierce']);
    else await h.ctx(5).changeRole({ seat: 1, alive: true }, 'controller');
    expect(h.drunk(2)).toBe(false);
    expect(h.effect(2).state).toBe('ended');
  });

  it.each(['drunk', 'poisoned'] as const)('%s 时照常选择但不施加新效果', async kind => {
    const h = harness(plugin, answers);
    await h.afflict(1, kind);
    await h.act();
    expect(h.state.journal.entries.filter(entry => entry.event.type === 'choice.made')).toHaveLength(1);
    expect(h.drunk(2)).toBe(false);
    expect(h.player(2).status.effects).toEqual([]);
  });

  it('模拟行动照常选择，不施加醉酒或真实保护', async () => {
    const h = harness(plugin, answers);
    await plugin.hooks.onNight!(h.simulate());
    expect(h.state.journal.entries.filter(entry => entry.event.type === 'choice.made')).toHaveLength(1);
    expect(h.drunk(2)).toBe(false);
    expect(h.player(2).status.effects).toEqual([]);
    await h.attack(2);
    expect(h.player(2).alive).toBe(false);
  });

  it.each([false, true])('最终裁量前不落效果，提交时重新检查来源醉毒（中途失效：%s）', async disable => {
    const gateway = createDecisionGateway();
    const h = harness(plugin, [], false, gateway);
    const action = h.act();
    expect(gateway.pending()[0]).toMatchObject({ kind: 'choose', ownerSeat: 1 });
    gateway.answer(gateway.pending()[0]!.id, answers[0]);
    await expect.poll(() => gateway.pending()[0]?.kind).toBe('storyteller');
    if (plugin.id !== 'courtier') {
      expect(gateway.pending()[0]!.question).toMatchObject({ type: 'choosePlayer', count: { min: 1, max: 1 } });
      expect(h.drunk(2)).toBe(false);
      expect(h.player(2).status.effects).toEqual([]);
      if (disable) await h.afflict(1, 'poisoned');
      gateway.answer(gateway.pending()[0]!.id, [2]);
      await expect.poll(() => gateway.pending().length).toBe(0);
    } else {
      await expect.poll(() => (gateway.pending()[0]?.question as { form?: { type?: string } } | undefined)?.form?.type).toBe('confirmation');
      expect(h.drunk(2)).toBe(false);
      expect(h.player(2).status.effects).toEqual([]);
      if (disable) await h.afflict(1, 'poisoned');
      gateway.answer(gateway.pending()[0]!.id, { confirmed: true });
    }
    await action;
    expect(h.drunk(2)).toBe(!disable);
  });

  it('选择只对本人可见，不向醉酒目标或普通旁观者泄露裁定结果', async () => {
    const h = harness(plugin, answers);
    await h.act();
    expect(h.drunk(2)).toBe(true);
    expect(journalEntriesFor(h.state.journal, { kind: 'player', seat: 1 }).map(entry => entry.event.type)).toEqual(['choice.made']);
    expect(journalEntriesFor(h.state.journal, { kind: 'player', seat: 2 })).toEqual([]);
    expect(journalEntriesFor(h.state.journal, { kind: 'spectator', fullTruth: false })).toEqual([]);
  });
});
