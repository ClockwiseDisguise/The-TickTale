import { describe, expect, it } from 'vitest';
import { createContextFactory, createDeathResolver, createNightScheduler, runNight, statusOf, type CharacterPlugin, type ContextFactory, type EffectId, type NightScheduler, type Player, type PluginState } from '@ticktale/core';
import { createStubDecisionGateway } from '@ticktale/core/testing';
import { testPlayer, testState } from '../../core/test/night-test-kit.js';
import { createCharacterRegistry, officialCharacters } from '../src/index.js';

import { sweetheart } from '../src/outsiders/sweetheart.js';
import { mutant } from '../src/outsiders/mutant.js';
import { witch } from '../src/minions/witch.js';
import { cerenovus } from '../src/minions/cerenovus.js';
import { noDashii } from '../src/demons/no-dashii.js';
import { vigormortis } from '../src/demons/vigormortis.js';
import { vortox } from '../src/demons/vortox.js';
const additions = [sweetheart, mutant, witch, cerenovus, noDashii, vigormortis, vortox].filter((value): value is CharacterPlugin => value !== undefined);
const random = { next: () => 0, int: (min: number) => min, pick: <T,>(items: readonly T[]) => items[0]!, shuffle: <T,>(items: readonly T[]) => items };
const noNight = { insert() {}, suppress() {}, suppressWake() {}, awaken() {} };

function harness(role: string, answers: readonly unknown[] = [], roles = ['monk', 'recluse', 'washerwoman', 'imp', 'chef']) {
  const state = testState('night', 0, [testPlayer(1, { role, alignment: ['witch', 'cerenovus', 'no-dashii', 'vigormortis', 'vortox'].includes(role) ? 'evil' : 'good' }), ...roles.map((other, index) => testPlayer(index + 2, { role: other, alignment: other === 'imp' || other === 'witch' ? 'evil' : 'good' }))]);
  const registry = createCharacterRegistry([...officialCharacters.filter(plugin => !additions.some(other => other.id === plugin.id)), ...additions]);
  const questions: unknown[] = [];
  const stub = createStubDecisionGateway(answers, { autoConfirm: true });
  const gateway = { ...stub, open: <Q, A>(request: import('@ticktale/core').DecisionRequest<Q, A>) => { questions.push(request.question); return stub.open(request); } };
  let factory!: ContextFactory;
  let boundScheduler: NightScheduler | undefined;
  const deathResolver = createDeathResolver(state, { registry, buildContext: (player: Player) => factory.buildContext(player) });
  const pluginStates = new Map<number, PluginState>(state.players.map(player => [player.seat, {}]));
  factory = createContextFactory({ state, registry, gateway, deathResolver, pluginStates, random, onRoleChanged: seat => boundScheduler?.rescheduleAfterRoleChange(seat) });
  const at = (seat: number) => state.players.find(player => player.seat === seat)!;
  const ctx = (seat = 1) => factory.buildContext(at(seat));
  const night = (n = 1) => factory.buildNightContext({ owner: at(1), role, nightNumber: n, night: noNight }, { tags: registry.get(role)?.team === 'demon' ? ['demon-ability'] : [] });
  const afflict = async (seat = 1): Promise<EffectId> => { let id!: EffectId; await ctx(6).update(draft => { id = draft.effects.create({ target: seat, kind: 'poisoned' }); }); return id; };
  return { state, registry, factory, questions, at, ctx, night, afflict, pluginStates, bindScheduler: (scheduler: NightScheduler) => { boundScheduler = scheduler; } };
}

describe('心上人与女巫', () => {
  it('心上人死亡留下永久醉酒，死亡清理不移除，换角才移除', async () => {
    expect(sweetheart).toBeDefined();
    const h = harness('sweetheart', [[2]]);
    await h.ctx(6).kill({ seat: 1, alive: true });
    expect(statusOf(h.at(2)).drunk).toBe(true);
    await sweetheart!.hooks.onAbilityLost!(h.ctx(), { reason: 'death' });
    expect(statusOf(h.at(2)).drunk).toBe(true);
    await sweetheart!.hooks.onAbilityLost!(h.ctx(), { reason: 'roleChange' });
    expect(statusOf(h.at(2)).drunk).toBe(false);
  });

  it('心上人醉毒时死亡不产生醉酒', async () => {
    expect(sweetheart).toBeDefined();
    const h = harness('sweetheart');
    await h.afflict();
    await h.ctx(6).kill({ seat: 1, alive: true });
    expect(h.state.players.some(player => statusOf(player).drunk)).toBe(false);
  });

  it('女巫咒杀提名者但返回空响应以继续正常提名', async () => {
    expect(witch).toBeDefined();
    const h = harness('witch', [[2]]);
    await witch!.hooks.onFirstNight!(h.night());
    h.state.phase = 'day'; h.state.dayNumber = 1;
    const result = await witch!.hooks.onNomination!(h.ctx(), { nominator: { seat: 2, alive: true }, nominee: { seat: 3, alive: true } });
    expect(h.at(2).alive).toBe(false);
    expect(result).toBeUndefined();
    expect(h.state.dayState.executedToday).toBe(false);
  });

  it('女巫到三人时立即失去诅咒并停止夜间选择', async () => {
    expect(witch).toBeDefined();
    const h = harness('witch', [[2]]);
    await witch!.hooks.onFirstNight!(h.night());
    h.at(4).alive = false; h.at(5).alive = false; h.at(6).alive = false;
    await witch!.hooks.onOtherDeath!(h.ctx(), { player: { seat: 6, alive: false }, sourceSeat: 5, tags: [], phase: 'night' });
    await witch!.hooks.onNight!(h.night(2));
    await witch!.hooks.onNomination!(h.ctx(), { nominator: { seat: 2, alive: true }, nominee: { seat: 3, alive: true } });
    expect(h.at(2).alive).toBe(true);
    expect(h.ctx().state.witch).toBeUndefined();
  });

  it('女巫暂时醉毒不咒杀，恢复后诅咒再次有效，黄昏结束诅咒', async () => {
    expect(witch).toBeDefined();
    const h = harness('witch', [[2]]);
    await witch!.hooks.onFirstNight!(h.night());
    const id = await h.afflict();
    const nomination = { nominator: { seat: 2, alive: true }, nominee: { seat: 3, alive: true } };
    await witch!.hooks.onNomination!(h.ctx(), nomination);
    expect(h.at(2).alive).toBe(true);
    await h.ctx(6).update(draft => draft.effects.end(id));
    await witch!.hooks.onDusk!(h.ctx(), {});
    await witch!.hooks.onNomination!(h.ctx(), nomination);
    expect(h.at(2).alive).toBe(true);
  });
});

describe('亡骨魔保留真实爪牙能力', () => {
  it('已死保留爪牙被临时移出夜表后，awaken可以补回未来槽位', async () => {
    const h = harness('vigormortis', [[2], [3], [4]], ['poisoner', 'chef', 'recluse', 'recluse', 'recluse']);
    await vigormortis.hooks.onNight!(h.night(2));
    h.state.dayNumber = 1;
    const scheduler = createNightScheduler(h.state, h.registry);
    scheduler.controlFor(1, 'vigormortis').suppress({ seat: 1, alive: true });
    scheduler.controlFor(1, 'vigormortis').suppress({ seat: 2, alive: false });
    scheduler.awaken({ seat: 2, alive: false });
    await runNight(h.state, { registry: h.registry, scheduler, buildContext: request => h.factory.buildNightContext(request) });
    expect(statusOf(h.at(4)).poisoned).toBe(true);
  });

  it('死爪牙换成新爪牙时来源虽中毒，未来槽位仍保留到恢复后执行', async () => {
    const h = harness('vigormortis', [[2], [3], [4]], ['poisoner', 'chef', 'recluse', 'recluse', 'recluse']);
    await vigormortis.hooks.onNight!(h.night(2));
    const id = await h.afflict();
    h.registry.register({ id: 'retained-change', team: 'townsfolk', order: 1, hooks: { onNight: async ctx => { await ctx.changeRole({ seat: 2, alive: false }, 'devilsadvocate'); } } });
    h.registry.register({ id: 'retained-recovery', team: 'townsfolk', order: 2, hooks: { onNight: async ctx => { await ctx.update(draft => draft.effects.end(id)); } } });
    h.at(5).role = 'retained-change'; h.at(6).role = 'retained-recovery';
    h.state.dayNumber = 1;
    const scheduler = createNightScheduler(h.state, h.registry); h.bindScheduler(scheduler);
    scheduler.controlFor(1, 'vigormortis').suppress({ seat: 1, alive: true });
    await runNight(h.state, { registry: h.registry, scheduler, buildContext: request => h.factory.buildNightContext(request) });
    await h.ctx(6).kill({ seat: 4, alive: true }, { tags: ['execution'] });
    expect(h.at(4).alive).toBe(true);
  });

  it('保留的死刺客能使用一次穿透刺杀', async () => {
    const h = harness('vigormortis', [[2], [3], [4]], ['assassin', 'chef', 'recluse', 'recluse', 'recluse']);
    await vigormortis.hooks.onNight!(h.night(2));
    const context = h.factory.buildNightContext({ owner: h.at(2), role: 'assassin', nightNumber: 2, night: noNight });
    await h.registry.get('assassin')!.hooks.onNight!(context);
    expect(h.at(4).alive).toBe(false);
    expect(h.ctx(2).state.usesRemaining?.assassin).toBe(0);
  });

  it('保留的死教父会在白天有外来者死亡后的夜晚复仇', async () => {
    const h = harness('vigormortis', [[2], [3], [5]], ['godfather', 'chef', 'mutant', 'recluse', 'recluse']);
    await vigormortis.hooks.onNight!(h.night(2));
    h.state.phase = 'day'; h.state.dayNumber = 1;
    await h.ctx(6).kill({ seat: 4, alive: true });
    h.state.phase = 'night';
    const context = h.factory.buildNightContext({ owner: h.at(2), role: 'godfather', nightNumber: 2, night: noNight });
    await h.registry.get('godfather')!.hooks.onNight!(context);
    expect(h.at(5).alive).toBe(false);
  });

  it('保留的死间谍仍会私密查看魔典', async () => {
    const h = harness('vigormortis', [[2], [3], { confirmed: true }], ['spy', 'chef', 'recluse', 'recluse', 'recluse']);
    await vigormortis.hooks.onNight!(h.night(2));
    const context = h.factory.buildNightContext({ owner: h.at(2), role: 'spy', nightNumber: 2, night: noNight });
    await h.registry.get('spy')!.hooks.onNight!(context);
    expect(h.questions.some(question => (question as { form?: { type: string } }).form?.type === 'grimoire')).toBe(true);
  });

  it('已死投毒者进入真实夜间管线投毒，来源醉毒暂停旧毒并能恢复', async () => {
    const h = harness('vigormortis', [[2], [3], [4]], ['poisoner', 'chef', 'recluse', 'recluse', 'recluse']);
    await vigormortis.hooks.onNight!(h.night(2));
    h.state.dayNumber = 1;
    const scheduler = createNightScheduler(h.state, h.registry);
    scheduler.controlFor(1, 'vigormortis').suppress({ seat: 1, alive: true });
    await runNight(h.state, { registry: h.registry, scheduler, buildContext: request => h.factory.buildNightContext(request) });
    expect(h.at(2).alive).toBe(false);
    expect(statusOf(h.at(4)).poisoned).toBe(true);
    const id = await h.afflict();
    expect(statusOf(h.at(4)).poisoned).toBe(false);
    await h.ctx(6).update(draft => draft.effects.end(id));
    expect(statusOf(h.at(4)).poisoned).toBe(true);
    await h.ctx(6).kill({ seat: 1, alive: true });
    expect(statusOf(h.at(4)).poisoned).toBe(false);
  });

  it('已死魔鬼代言人建立处决保护，provider醉毒时立即失效', async () => {
    const h = harness('vigormortis', [[2], [3], [4]], ['devilsadvocate', 'chef', 'recluse', 'recluse', 'recluse']);
    await vigormortis.hooks.onNight!(h.night(2));
    const context = h.factory.buildNightContext({ owner: h.at(2), role: 'devilsadvocate', nightNumber: 2, night: noNight });
    await h.registry.get('devilsadvocate')!.hooks.onNight!(context);
    h.state.phase = 'day'; h.state.dayNumber = 1;
    await h.ctx(6).kill({ seat: 4, alive: true }, { tags: ['execution'] });
    expect(h.at(4).alive).toBe(true);
    await h.afflict();
    await h.ctx(6).kill({ seat: 4, alive: true }, { tags: ['execution'] });
    expect(h.at(4).alive).toBe(false);
  });

  it('保留的投毒者自毒在来源恢复后重新生效且不产生醉毒振荡', async () => {
    const h = harness('vigormortis', [[2], [3], [2]], ['poisoner', 'chef', 'recluse', 'recluse', 'recluse']);
    await vigormortis.hooks.onNight!(h.night(2));
    const context = h.factory.buildNightContext({ owner: h.at(2), role: 'poisoner', nightNumber: 2, night: noNight });
    await h.registry.get('poisoner')!.hooks.onNight!(context);
    expect(statusOf(h.at(2)).poisoned).toBe(true);
    const id = await h.afflict();
    expect(statusOf(h.at(2)).poisoned).toBe(false);
    await h.ctx(6).update(draft => draft.effects.end(id));
    expect(statusOf(h.at(2)).poisoned).toBe(true);
  });

  it('亡骨魔入夜时中毒但在投毒者时段前恢复，死投毒者仍会获得本夜行动', async () => {
    const h = harness('vigormortis', [[2], [3], [4]], ['poisoner', 'chef', 'recluse', 'recluse', 'recluse']);
    await vigormortis.hooks.onNight!(h.night(2));
    const id = await h.afflict();
    h.registry.register({ id: 'retained-recovery', team: 'townsfolk', order: 1, hooks: { onNight: async ctx => { await ctx.update(draft => draft.effects.end(id)); } } });
    h.at(6).role = 'retained-recovery';
    h.state.dayNumber = 1;
    const scheduler = createNightScheduler(h.state, h.registry);
    scheduler.controlFor(1, 'vigormortis').suppress({ seat: 1, alive: true });
    await runNight(h.state, { registry: h.registry, scheduler, buildContext: request => h.factory.buildNightContext(request) });
    expect(statusOf(h.at(4)).poisoned).toBe(true);
  });

  it('被保留的爪牙变成非爪牙时失去能力并解除原毒', async () => {
    const h = harness('vigormortis', [[2], [3]], ['poisoner', 'chef', 'recluse', 'recluse', 'recluse']);
    await vigormortis.hooks.onNight!(h.night(2));
    await h.ctx(6).changeRole({ seat: 2, alive: false }, 'recluse');
    expect(h.ctx(2).ability.active).toBe(false);
    expect(statusOf(h.at(3)).poisoned).toBe(false);
  });

  it('被杀死的主谋在亡骨魔被处决后仍有能力延长游戏', async () => {
    const h = harness('vigormortis', [[2], [3]], ['mastermind', 'chef', 'recluse', 'recluse', 'recluse']);
    await vigormortis.hooks.onNight!(h.night(2));
    h.state.phase = 'day'; h.state.dayNumber = 1;
    await h.ctx(6).kill({ seat: 1, alive: true }, { tags: ['execution'] });
    expect(h.ctx(2).ability.active).toBe(true);
    expect(await h.registry.get('mastermind')!.hooks.winCondition!(h.ctx(2), { trigger: 'death', current: { winner: 'good', reason: 'no-demon' } })).toBe('defer');
    expect(statusOf(h.at(3)).poisoned).toBe(false);
    await h.ctx(6).changeRole({ seat: 5, alive: true }, 'sweetheart');
    expect(statusOf(h.at(3)).poisoned).toBe(false);
  });
});

describe('疯狂裁定', () => {
  it('畸形秀演员需要说书人裁定并请求处决，而非直接杀死', async () => {
    expect(mutant).toBeDefined();
    const h = harness('mutant', [{ execute: true }]);
    const result = await mutant!.hooks.onMadness!(h.ctx(), { player: { seat: 1, alive: true }, evidence: '在私聊中试图证明自己是外来者' });
    expect(result).toEqual({ immediateExecution: { seat: 1, alive: true } });
    expect(h.at(1).alive).toBe(true);
  });

  it('洗脑师私密通知目标，旧目标约束保留至次日黎明', async () => {
    expect(cerenovus).toBeDefined();
    const h = harness('cerenovus', [[2], 'monk', [3], 'chef', { execute: true }]);
    await cerenovus!.hooks.onFirstNight!(h.night());
    h.state.dayNumber = 1; h.state.phase = 'day';
    await cerenovus!.hooks.onDawn!(h.ctx(), {});
    h.state.phase = 'night';
    await cerenovus!.hooks.onNight!(h.night(2));
    const result = await cerenovus!.hooks.onMadness!(h.ctx(), { player: { seat: 2, alive: true }, evidence: '拒绝继续证明自己是僧侣' });
    expect(result?.immediateExecution?.seat).toBe(2);
    expect(h.state.journal.entries.some(entry => entry.audience.kind === 'seat' && entry.audience.seat === 2 && entry.event.type === 'information.received')).toBe(true);
    h.state.dayNumber = 2; h.state.phase = 'day';
    await cerenovus!.hooks.onDawn!(h.ctx(), {});
    expect(await cerenovus!.hooks.onMadness!(h.ctx(), { player: { seat: 2, alive: true }, evidence: '现已解除' })).toBeUndefined();
  });

  it('洗脑师当晚新选的目标在次日黎明前尚不承担疯狂要求', async () => {
    const h = harness('cerenovus', [[2], 'monk', { execute: true }]);
    await cerenovus.hooks.onFirstNight!(h.night());
    expect(await cerenovus.hooks.onMadness!(h.ctx(), { player: { seat: 2, alive: true }, evidence: '目前尚未开始新一天' })).toBeUndefined();
  });
});

describe('诺 - 达鲺、亡骨魔与涡流', () => {
  it.each(['no-dashii', 'vortox'])('%s 常规夜晚杀死所选玩家，醉毒后仍选择但不杀死', async role => {
    const plugin = role === 'no-dashii' ? noDashii : vortox;
    expect(plugin).toBeDefined();
    const h = harness(role, [[2], [3]]);
    await plugin!.hooks.onNight!(h.night(2));
    expect(h.at(2).alive).toBe(false);
    await h.afflict();
    await plugin!.hooks.onNight!(h.night(3));
    expect(h.at(3).alive).toBe(true);
  });

  it('诺 - 达鲺开局毒两侧最近镇民，越过外来者且包含死镇民', async () => {
    expect(noDashii).toBeDefined();
    const h = harness('no-dashii', [], ['recluse', 'monk', 'washerwoman', 'sweetheart', 'chef']);
    h.at(3).alive = false;
    await noDashii!.hooks.onSetup!(h.ctx());
    expect(statusOf(h.at(2)).poisoned).toBe(false);
    expect(statusOf(h.at(3)).poisoned).toBe(true);
    expect(statusOf(h.at(6)).poisoned).toBe(true);
    expect(statusOf(h.at(4)).poisoned).toBe(false);
    await noDashii!.hooks.onAbilityLost!(h.ctx(), { reason: 'death' });
    expect(statusOf(h.at(3)).poisoned).toBe(false);
    expect(statusOf(h.at(6)).poisoned).toBe(false);
  });

  it('诺 - 达鲺中毒暂时解除邻毒，恢复健康后重新生效', async () => {
    expect(noDashii).toBeDefined();
    const h = harness('no-dashii');
    await noDashii!.hooks.onSetup!(h.ctx());
    const id = await h.afflict();
    expect(statusOf(h.at(2)).poisoned).toBe(false);
    await h.ctx(6).update(draft => draft.effects.end(id));
    expect(statusOf(h.at(2)).poisoned).toBe(true);
  });

  it('邻近镇民换成外来者时立即将毒移动到下一名镇民', async () => {
    expect(noDashii).toBeDefined();
    const h = harness('no-dashii');
    await noDashii!.hooks.onSetup!(h.ctx());
    await h.ctx(6).changeRole({ seat: 2, alive: true }, 'sweetheart');
    expect(statusOf(h.at(2)).poisoned).toBe(false);
    expect(statusOf(h.at(4)).poisoned).toBe(true);
  });

  it('亡骨魔杀死爪牙保留真实能力并令其一侧镇民中毒', async () => {
    expect(vigormortis).toBeDefined();
    const h = harness('vigormortis', [[2], [3]], ['witch', 'monk', 'recluse', 'washerwoman', 'chef']);
    await vigormortis!.hooks.onNight!(h.night(2));
    expect(h.at(2).alive).toBe(false);
    expect(h.ctx(2).ability.active).toBe(true);
    expect(statusOf(h.at(3)).poisoned).toBe(true);
    expect(statusOf(h.at(6)).poisoned).toBe(false);
    await vigormortis!.hooks.onAbilityLost!(h.ctx(), { reason: 'roleChange' });
    expect(h.ctx(2).ability.active).toBe(false);
    expect(statusOf(h.at(3)).poisoned).toBe(false);
  });

  it('亡骨魔中毒暂停已杀爪牙能力与邻毒，恢复后继续', async () => {
    expect(vigormortis).toBeDefined();
    const h = harness('vigormortis', [[2], [3]], ['witch', 'monk', 'recluse', 'washerwoman', 'chef']);
    await vigormortis!.hooks.onNight!(h.night(2));
    const id = await h.afflict();
    expect(h.ctx(2).ability.active).toBe(false);
    expect(statusOf(h.at(3)).poisoned).toBe(false);
    await h.ctx(6).update(draft => draft.effects.end(id));
    expect(h.ctx(2).ability.active).toBe(true);
    expect(statusOf(h.at(3)).poisoned).toBe(true);
  });

  it('亡骨魔选择已死亡爪牙不会建立保留或新增中毒', async () => {
    expect(vigormortis).toBeDefined();
    const h = harness('vigormortis', [[2]], ['witch', 'monk', 'recluse', 'washerwoman', 'chef']);
    h.at(2).alive = false;
    await vigormortis!.hooks.onNight!(h.night(2));
    expect(h.ctx(2).ability.active).toBe(false);
    expect(statusOf(h.at(3)).poisoned).toBe(false);
  });

  it('涡流对白天未处决给出邪恶胜利，醉毒时不生效', async () => {
    expect(vortox).toBeDefined();
    const h = harness('vortox');
    h.state.dayNumber = 1; h.state.phase = 'day';
    expect(await vortox!.hooks.winCondition!(h.ctx(), { trigger: 'dusk', current: null })).toEqual({ winner: 'evil', reason: 'vortox-no-execution' });
    expect(vortox!.hooks.passive!.informationPolicy!(h.ctx())).toEqual({ falseTownsfolk: true });
    await h.afflict();
    expect(await vortox!.hooks.winCondition!(h.ctx(), { trigger: 'dusk', current: null })).toBeNull();
    expect(vortox!.hooks.passive!.informationPolicy!(h.ctx())).toBeUndefined();
  });
});
