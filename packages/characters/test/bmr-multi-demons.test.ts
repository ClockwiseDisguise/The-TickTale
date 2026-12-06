import { describe, expect, it } from 'vitest';
import {
  createContextFactory, createDeathResolver, createNightScheduler, journalEntriesFor, runNight, statusOf,
  type CharacterPlugin, type ContextFactory, type DeathTag, type EffectId, type GameState,
  type NightContext, type Player, type PluginState, type StorytellerQuestion,
} from '@ticktale/core';
import { createStubDecisionGateway } from '@ticktale/core/testing';
import { createCharacterRegistry } from '../src/registry.js';
import { shabaloth } from '../src/demons/shabaloth.js';
import { po } from '../src/demons/po.js';
import { soldier } from '../src/townsfolk/soldier.js';
import { teaLady } from '../src/townsfolk/tea-lady.js';
import { goon } from '../src/outsiders/goon.js';

function harness(plugin: CharacterPlugin, answers: readonly unknown[], extras: readonly CharacterPlugin[] = []) {
  const players: Player[] = Array.from({ length: 8 }, (_, index) => ({
    seat: index + 1, role: index === 0 ? plugin.id : `target-${index + 1}`,
    alignment: index === 0 ? 'evil' : 'good', alive: index !== 6, votes: 1, status: { effects: [] },
  }));
  const state: GameState = {
    gameId: 'bmr-multi-demons' as GameState['gameId'], players,
    setup: { spectatorVisibility: 'public' }, phase: 'night', dayNumber: 1,
    status: 'running', verdict: null,
    dayState: { nominations: [], pendingExecution: null, executedToday: false, dayEnded: false },
    journal: { entries: [], revealed: false },
  };
  const registry = createCharacterRegistry([shabaloth, po, soldier, teaLady,
    ...players.slice(1).map(player => ({ id: player.role, team: 'townsfolk' as const, hooks: {} })),
    ...['bluff-a', 'bluff-b', 'bluff-c'].map(id => ({ id, team: 'townsfolk' as const, hooks: {} })),
    ...extras,
  ]);
  let contexts: ContextFactory;
  const questions: StorytellerQuestion[] = [];
  const stub = createStubDecisionGateway(answers, { autoConfirm: true });
  const death = createDeathResolver(state, { registry, buildContext: player => contexts.buildContext(player) });
  contexts = createContextFactory({
    state, registry, deathResolver: death,
    pluginStates: new Map<number, PluginState>(players.map(player => [player.seat, {}])),
    gateway: { ...stub, open(request) { if (request.kind === 'storyteller') questions.push(request.question as StorytellerQuestion); return stub.open(request); } },
    random: { next: () => 0, int: min => min, pick: items => items[0]!, shuffle: items => items },
  });
  const player = (seat: number) => players[seat - 1]!;
  const ctx = (seat = 1) => contexts.buildContext(player(seat));
  const nightCtx = (n = 2): NightContext => contexts.buildNightContext({
    owner: player(1), role: plugin.id, nightNumber: n,
    night: { insert() {}, suppress() {}, suppressWake() {}, awaken() {} },
  });
  const act = (n = 2) => plugin.hooks.onNight!(nightCtx(n));
  const night = async (n: number, suppressed = false) => {
    state.dayNumber = n - 1;
    const scheduler = createNightScheduler(state, registry);
    if (suppressed) scheduler.controlFor(8, player(8).role).suppressWake({ seat: 1, alive: true });
    await runNight(state, { registry, scheduler, buildContext: request => contexts.buildNightContext(request) });
  };
  const afflict = async (kind: 'drunk' | 'poisoned') => {
    let id!: EffectId;
    await ctx(8).update(draft => { id = draft.effects.create({ target: 1, kind }); });
    return () => ctx(8).update(draft => draft.effects.end(id));
  };
  const attack = (seat: number, tags: readonly DeathTag[] = []) => death.submit({
    target: { seat, alive: player(seat).alive }, source: 'test:attack' as never, sourceSeat: null, tags,
  });
  const selected = () => state.journal.entries.filter(entry => entry.event.type === 'choice.made' || entry.event.type === 'choice.passed');
  const simulated = () => Object.assign(nightCtx().simulate(plugin.id, ['simulation']), { nightNumber: 2 });
  return { state, player, ctx, nightCtx, act, night, afflict, attack, selected, simulated, registry, questions };
}

describe('沙巴洛斯逐刀攻击和前夜反刍', () => {
  it('常规夜晚依次选择两个不同玩家并按顺序死亡', async () => {
    const h = harness(shabaloth, [[2], [3]]);
    await h.act();
    expect(h.player(2).alive).toBe(false);
    expect(h.player(3).alive).toBe(false);
    expect(h.state.journal.entries.flatMap(entry => entry.event.type === 'death.resolved' ? [entry.event.seat] : [])).toEqual([2, 3]);
    expect(h.selected().map(entry => entry.event)).toMatchObject([
      { choiceOperation: 'kill', choiceIndex: 1, choiceTotal: 2 }, { choiceOperation: 'kill', choiceIndex: 2, choiceTotal: 2 },
    ]);
  });

  it('每刀现读保护：先攻击茶艺师邻座不会追溯补杀', async () => {
    const h = harness(shabaloth, [[2], [3]]);
    h.player(3).role = 'tealady';
    await h.act();
    expect(h.player(2).alive).toBe(true);
    expect(h.player(3).alive).toBe(false);
  });

  it('每刀现读保护：先杀茶艺师会让第二刀邻座失去保护', async () => {
    const h = harness(shabaloth, [[3], [2]]);
    h.player(3).role = 'tealady';
    await h.act();
    expect(h.player(3).alive).toBe(false);
    expect(h.player(2).alive).toBe(false);
  });

  it('攻击本来已死亡的人也建立资格，下夜反刍在当夜选择之前发生', async () => {
    const h = harness(shabaloth, [[7], [2], [7], [3], [4]]);
    await h.night(2);
    expect(h.selected()).toHaveLength(2);
    const before = h.state.journal.entries.length;
    await h.night(3);
    expect(h.player(7).alive).toBe(true);
    expect(h.player(3).alive).toBe(false);
    const events = h.state.journal.entries.slice(before).map(entry => entry.event);
    const revived = events.findIndex(event => event.type === 'life.changed' && event.seat === 7 && event.alive);
    expect(revived).toBeGreaterThanOrEqual(0);
    expect(revived).toBeLessThan(events.findIndex(event => event.type === 'choice.made'));
    expect(h.questions.filter(question => question.type === 'freeform' && question.reference && typeof question.reference === 'object'
      && !Array.isArray(question.reference) && 'action' in question.reference && question.reference.action === 'regurgitate')).toEqual([]);
  });

  it('前夜攻击受保护者后来死于其他来源，同样可以反刍', async () => {
    const h = harness(shabaloth, [[2], [3], [2], [4], [5]]);
    h.player(2).role = 'soldier';
    await h.night(2);
    expect(h.player(2).alive).toBe(true);
    await h.attack(2);
    expect(h.player(2).alive).toBe(false);
    await h.night(3);
    expect(h.player(2).alive).toBe(true);
  });

  it('醉毒夜晚的选择仍建立下一夜反刍资格', async () => {
    const h = harness(shabaloth, [[7], [2], [7], [3], [4]]);
    const recover = await h.afflict('poisoned');
    await h.night(2);
    expect(h.selected()).toHaveLength(2);
    expect(h.player(2).alive).toBe(true);
    await recover();
    await h.night(3);
    expect(h.player(7).alive).toBe(true);
  });

  it('只能反刍紧邻上一夜选过且当前仍死的至多一人', async () => {
    const h = harness(shabaloth, [[2], [3], [], [4], [5], [2]]);
    await h.night(2);
    await h.night(3);
    await expect(h.night(4)).rejects.toThrow();
  });

  it('不能反刍仍活着的上夜目标', async () => {
    const h = harness(shabaloth, [[2], [3], [2]]);
    h.player(2).role = 'soldier';
    await h.night(2);
    await expect(h.night(3)).rejects.toThrow();
  });

  it('不能同夜反刍两人', async () => {
    const h = harness(shabaloth, [[2], [3], [2, 3]]);
    await h.night(2);
    await expect(h.night(3)).rejects.toThrow();
  });

  it('驱魔仅跳过当夜选人，前夜反刍继续且不计主动夜醒', async () => {
    const h = harness(shabaloth, [[2], [3], [2]]);
    await h.night(2);
    expect(h.player(2).alive).toBe(false);
    await h.night(3, true);
    expect(h.player(2).alive).toBe(true);
    expect(h.player(3).alive).toBe(false);
    expect(h.selected()).toHaveLength(2);
    expect(h.ctx().nightAwakened).not.toContain(1);
  });

  it('醉毒时不反刍，旧资格当夜结束后不会延长', async () => {
    const h = harness(shabaloth, [[2], [3], [4], [5], [4], [6], [7]]);
    await h.night(2);
    const recover = await h.afflict('drunk');
    await h.night(3);
    expect(h.player(2).alive).toBe(false);
    expect(h.player(4).alive).toBe(true);
    await recover();
    // 这一夜上夜选的4、5都仍活着，因此没有可反刍者，也不应询问旧目标2。
    await h.night(4);
    expect(h.player(2).alive).toBe(false);
    expect(h.player(6).alive).toBe(false);
  });

  it('反刍后的玩家可以被当晚再选中并杀死', async () => {
    const h = harness(shabaloth, [[2], [3], [2], [2], [4]]);
    await h.night(2);
    await h.night(3);
    expect(h.player(2).alive).toBe(false);
    expect(h.state.journal.entries.filter(entry => entry.event.type === 'life.changed' && entry.event.seat === 2 && entry.event.alive)).toHaveLength(1);
  });

  it('反刍规则上死亡但实际仍活的玩家为空操作，不报告成功复活', async () => {
    const h = harness(shabaloth, [[7], [2], [7], [3], [4]]);
    h.player(7).alive = true;
    h.player(7).registeredDead = true;
    const recover = await h.afflict('poisoned');
    await h.night(2);
    await recover();
    await h.night(3);
    expect(h.player(7).alive).toBe(true);
    expect(h.player(7).registeredDead).toBe(true);
    expect(h.state.journal.entries.find(entry => entry.event.type === 'action.resolved' && entry.event.abilityKey === 'regurgitate')?.event).toMatchObject({ outcome: 'noChange' });
  });

  it('重复选择同一玩家被宿主拒绝', async () => {
    await expect(harness(shabaloth, [[2], [2]]).act()).rejects.toThrow();
  });
});

describe('珀的主动空选蓄力', () => {
  it('未蓄力时每夜只选一人，首夜不视为空选', async () => {
    const h = harness(po, [true, ['bluff-a', 'bluff-b', 'bluff-c'], [2], [3]]);
    await h.night(1);
    await h.night(2);
    await h.night(3);
    expect(h.player(2).alive).toBe(false);
    expect(h.player(3).alive).toBe(false);
    expect(h.selected()).toHaveLength(2);
  });

  it('空选后下一次必须依次选择三名不同玩家，然后恢复单刀', async () => {
    const h = harness(po, [[], [2], [3], [4], [5]]);
    await h.act(2);
    expect(h.ctx().state.po).toMatchObject({ charged: true });
    await h.act(3);
    expect([2, 3, 4].map(seat => h.player(seat).alive)).toEqual([false, false, false]);
    expect(h.ctx().state.po).toMatchObject({ charged: false });
    await h.act(4);
    expect(h.player(5).alive).toBe(false);
    expect(h.selected().map(entry => entry.event)).toMatchObject([
      { type: 'choice.passed', choiceOperation: 'kill', choiceIndex: 1, choiceTotal: 1 },
      { type: 'choice.made', choiceOperation: 'kill', choiceIndex: 1, choiceTotal: 3 },
      { type: 'choice.made', choiceOperation: 'kill', choiceIndex: 2, choiceTotal: 3 },
      { type: 'choice.made', choiceOperation: 'kill', choiceIndex: 3, choiceTotal: 3 },
      { type: 'choice.made', choiceOperation: 'kill', choiceIndex: 1, choiceTotal: 1 },
    ]);
  });

  it.each(['drunk', 'poisoned'] as const)('%s 空选仍蓄力，醉毒三刀仍耗尽蓄力', async kind => {
    const h = harness(po, [[], [2], [3], [4], [5]]);
    const recover = await h.afflict(kind);
    await h.act(2);
    expect(h.ctx().state.po).toMatchObject({ charged: true });
    await h.act(3);
    expect(h.selected()).toHaveLength(4);
    expect([2, 3, 4].map(seat => h.player(seat).alive)).toEqual([true, true, true]);
    await recover();
    await h.act(4);
    expect(h.player(5).alive).toBe(false);
  });

  it('选中了目标但目标没死，不会获得三刀', async () => {
    const h = harness(po, [[2], [3]]);
    h.player(2).role = 'soldier';
    await h.act(2);
    expect(h.player(2).alive).toBe(true);
    await h.act(3);
    expect(h.player(3).alive).toBe(false);
    expect(h.selected()).toHaveLength(2);
  });

  it('选择死者也不是空选', async () => {
    const h = harness(po, [[7], [2]]);
    await h.act(2);
    await h.act(3);
    expect(h.player(2).alive).toBe(false);
    expect(h.selected()).toHaveLength(2);
  });

  it('蓄力后的三刀不能再次空选', async () => {
    const h = harness(po, [[], []]);
    await h.act(2);
    await expect(h.act(3)).rejects.toThrow();
  });

  it('蓄力后的三刀不能选择重复目标', async () => {
    const h = harness(po, [[], [2], [2]]);
    await h.act(2);
    await expect(h.act(3)).rejects.toThrow();
  });

  it('驱魔不触发空选蓄力，已有蓄力跨驱魔之夜保留', async () => {
    const h = harness(po, [[2], [], [3], [4], [5]]);
    await h.night(2, true);
    expect(h.selected()).toHaveLength(0);
    await h.night(3);
    expect(h.player(2).alive).toBe(false);
    await h.night(4);
    expect(h.ctx().state.po).toMatchObject({ charged: true });
    await h.night(5, true);
    expect(h.ctx().state.po).toMatchObject({ charged: true });
    expect(h.ctx().nightAwakened).not.toContain(1);
    await h.night(6);
    expect([3, 4, 5].map(seat => h.player(seat).alive)).toEqual([false, false, false]);
  });

  it('模拟蓄力与三刀保存在模拟记忆中，不杀真实玩家', async () => {
    const h = harness(po, [[], [2], [3], [4]]);
    await po.hooks.onNight!(h.simulated());
    await po.hooks.onNight!(h.simulated());
    expect(h.selected()).toHaveLength(4);
    expect(h.ctx().state.po).toBeUndefined();
    expect([2, 3, 4].map(seat => h.player(seat).alive)).toEqual([true, true, true]);
  });
});

describe.each([
  { plugin: shabaloth, answers: [[2], [3]], targets: [2, 3] },
  { plugin: po, answers: [[2]], targets: [2] },
])('$plugin.id 多目标恶魔公共边界', ({ plugin, answers, targets }) => {
  it('首夜仅互认与伪装信息，不杀人且不算因自身能力主动夜醒', async () => {
    const h = harness(plugin, [true, ['bluff-a', 'bluff-b', 'bluff-c']]);
    await h.night(1);
    const infos = journalEntriesFor(h.state.journal, { kind: 'player', seat: 1 }).flatMap(entry => entry.event.type === 'information.received' ? [entry.event.actualMessage.type] : []);
    expect(infos).toEqual(['evilRecognition', 'demonBluffs']);
    expect(h.selected()).toHaveLength(0);
    expect(h.ctx().nightAwakened).not.toContain(1);
    expect(h.player(2).alive).toBe(true);
  });

  it.each(['drunk', 'poisoned'] as const)('%s 时仍完成正式选择但不杀人', async kind => {
    const h = harness(plugin, answers);
    await h.afflict(kind);
    await h.act();
    expect(h.selected()).toHaveLength(targets.length);
    expect(targets.map(seat => h.player(seat).alive)).toEqual(targets.map(() => true));
  });

  it('模拟行动仍完成选择但不杀真实玩家', async () => {
    const h = harness(plugin, answers);
    await plugin.hooks.onNight!(h.simulated());
    expect(h.selected()).toHaveLength(targets.length);
    expect(targets.map(seat => h.player(seat).alive)).toEqual(targets.map(() => true));
  });

  it('每刀都带恶魔来源，士兵受保护而普通目标照常死亡', async () => {
    const h = harness(plugin, plugin.id === 'po' ? [[], [2], [3], [4]] : answers);
    h.player(2).role = 'soldier';
    if (plugin.id === 'po') await h.act(2);
    await h.act(3);
    expect(h.player(2).alive).toBe(true);
    expect(h.player(3).alive).toBe(false);
    const kills = h.state.journal.entries.flatMap(entry => entry.event.type === 'death.resolved' ? [entry.event] : []);
    expect(kills.length).toBeGreaterThanOrEqual(2);
    expect(kills.every(event => event.tags.includes('demon-ability') && event.sourceSeat === 1)).toBe(true);
  });

  it('前一刀的死亡反应使来源中毒，后续仍选择但不会杀人', async () => {
    const h = harness(plugin, plugin.id === 'po' ? [[], [2], [3], [4]] : answers, [{
      id: 'target-2', team: 'townsfolk', hooks: {
        onDeath: async ctx => ctx.update(draft => { draft.effects.create({ target: 1, kind: 'poisoned' }); }),
      },
    }]);
    if (plugin.id === 'po') await h.act(2);
    await h.act(3);
    expect(h.player(2).alive).toBe(false);
    expect(statusOf(h.player(1)).poisoned).toBe(true);
    expect(h.player(3).alive).toBe(true);
    expect(h.selected()).toHaveLength(plugin.id === 'po' ? 4 : 2);
  });

  it('逐个正式选择：先杀第一人，再选择莽夫使当前与后续攻击失效', async () => {
    const h = harness(plugin, plugin.id === 'po' ? [[], [2], [3], [4]] : answers, [goon]);
    h.player(3).role = 'goon';
    if (plugin.id === 'po') await h.act(2);
    await h.act(3);
    expect(h.player(2).alive).toBe(false);
    expect(h.player(3).alive).toBe(true);
    expect(h.player(3).alignment).toBe('evil');
    expect(statusOf(h.player(1)).drunk).toBe(true);
    if (plugin.id === 'po') expect(h.player(4).alive).toBe(true);
  });

  it.each(['death', 'roleChange'] as const)('%s 经宿主入口清理旧反刍或蓄力记忆', async reason => {
    const h = harness(plugin, plugin.id === 'po' ? [[]] : answers);
    await h.act();
    expect(h.ctx().state[plugin.id]).toBeDefined();
    if (reason === 'death') await h.attack(1);
    else await h.ctx(8).changeRole({ seat: 1, alive: true }, 'target-8');
    expect(h.ctx().state[plugin.id]).toBeUndefined();
  });

  it('攻击选择只对恶魔本人可见，普通旁观者无私密夜间记录', async () => {
    const h = harness(plugin, answers);
    await h.act();
    expect(journalEntriesFor(h.state.journal, { kind: 'player', seat: 1 }).map(entry => entry.event.type)).toEqual(targets.map(() => 'choice.made'));
    expect(journalEntriesFor(h.state.journal, { kind: 'spectator', fullTruth: false })).toEqual([]);
  });
});
