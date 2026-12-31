import { describe, expect, it, vi } from 'vitest';
import {
  createContextFactory, createDeathResolver, journalEntriesFor, runNight, statusOf,
  type CharacterPlugin, type ContextFactory, type EffectId, type Player, type PluginState,
} from '@ticktale/core';
import { createStubDecisionGateway } from '@ticktale/core/testing';
import { testPlayer, testState } from '../../core/test/night-test-kit.js';
import { createCharacterRegistry } from '../src/registry.js';
import { impaired } from '../src/ability/ability.js';
import { goon } from '../src/outsiders/goon.js';
import { lunatic } from '../src/outsiders/lunatic.js';
import { imp } from '../src/demons/imp.js';
import { pukka } from '../src/demons/pukka.js';
import { po } from '../src/demons/po.js';
import { shabaloth } from '../src/demons/shabaloth.js';
import { zombuul } from '../src/demons/zombuul.js';
import { assassin } from '../src/minions/assassin.js';
import { chambermaid } from '../src/townsfolk/chambermaid.js';
import { fool } from '../src/townsfolk/fool.js';
import { table } from './huadeng-host.js';

const supporting: CharacterPlugin[] = [
  { id: 'picker', team: 'townsfolk', hooks: {} },
  { id: 'evilpicker', team: 'minion', hooks: {} },
  { id: 'controller', team: 'townsfolk', hooks: {} },
  { id: 'doctor', team: 'townsfolk', hooks: {} },
  { id: 'deadpicker', team: 'townsfolk', actsWhileDead: true, hooks: {} },
];

function harness(role: string, answers: readonly unknown[] = [], disguise = 'imp', overrides: readonly Player[] = [], count = 6) {
  const defaults = [role, 'picker', 'evilpicker', 'imp', 'controller', 'doctor', ...(count>=7?['picker']:[])].map((id, index) =>
    testPlayer(index + 1, { role: id, alignment: ['imp', 'evilpicker', 'pukka'].includes(id) ? 'evil' : 'good' }));
  const players = overrides.length ? [...overrides] : defaults;
  const state = testState('night', 1, players);
  Object.assign(state.setup, { setupChoices: new Map([[1, { disguise }]]) });
  const registry = createCharacterRegistry([goon, lunatic, imp, pukka, po, shabaloth, zombuul, assassin, chambermaid, fool, ...supporting]);
  const gateway = createStubDecisionGateway(answers, { autoConfirm: true });
  let contexts!: ContextFactory;
  const death = createDeathResolver(state, { registry, buildContext: player => contexts.buildContext(player) });
  contexts = createContextFactory({ state, registry, gateway, deathResolver: death,
    pluginStates: new Map<number, PluginState>(players.map(player => [player.seat, {}])),
    random: { next: () => 0, int: min => min, pick: items => items[0]!, shuffle: items => items },
  });
  const player = (seat: number) => players.find(value => value.seat === seat)!;
  const ctx = (seat = 1) => contexts.buildContext(player(seat));
  const night = (seat = 1) => contexts.buildNightContext({ owner: player(seat), role: player(seat).role,
    nightNumber: state.dayNumber + 1, night: { insert() {}, suppress() {}, suppressWake() {}, awaken() {} } });
  const afflict = async (seat: number, kind: 'drunk' | 'poisoned') => {
    let id!: EffectId;
    await ctx(5).update(draft => { id = draft.effects.create({ target: seat, kind }); });
    return id;
  };
  const end = (id: EffectId) => ctx(5).update(draft => draft.effects.end(id));
  const choose = (seat: number) => night(seat).choose.player({ prompt: '测试夜选', candidates: ctx(seat).players });
  const attack = (seat: number) => death.submit({ target: { seat, alive: player(seat).alive }, source: 'test' as never, sourceSeat: null, tags: [] });
  const info = (seat: number) => journalEntriesFor(state.journal, { kind: 'player', seat })
    .flatMap(entry => entry.event.type === 'information.received' ? [entry.event.actualMessage] : []);
  const setup = () => lunatic.hooks.onSetup!(ctx());
  return { state, player, ctx, night, afflict, end, choose, attack, info, setup, contexts, registry, gateway };
}

describe('莽夫的真实能力选择观察', () => {
  it('首次夜选立即使选择者醉酒并转为其真实阵营，只私密告知莽夫', async () => {
    const h = harness('goon', [[1]]);
    const chooser = h.night(3);
    await chooser.choose.player({ prompt: '选择莽夫', candidates: chooser.players });
    expect(impaired(chooser)).toBe(true);
    expect(h.player(1).alignment).toBe('evil');
    expect(h.info(1)).toContainEqual({ type: 'identity', role: 'goon', alignment: 'evil' });
    expect(h.info(2)).toEqual([]);
    expect(h.info(3)).toEqual([]);
  });

  it('同一夜后续选择不再让人醉酒或更改阵营', async () => {
    const h = harness('goon', [[1], [1]]);
    await h.choose(3);
    await h.choose(2);
    expect(statusOf(h.player(2)).drunk).toBe(false);
    expect(h.player(1).alignment).toBe('evil');
  });

  it.each(['drunk', 'poisoned'] as const)('选择者已经%s仍触发醉酒及阵营变化', async kind => {
    const h = harness('goon', [[1]]);
    await h.afflict(3, kind);
    await h.choose(3);
    expect(statusOf(h.player(3)).drunk).toBe(true);
    expect(h.player(1).alignment).toBe('evil');
  });

  it.each(['drunk', 'poisoned'] as const)('莽夫%s时不触发，恢复后的首次有效选择仍可触发', async kind => {
    const h = harness('goon', [[1], [1]]);
    const id = await h.afflict(1, kind);
    await h.choose(2);
    expect(statusOf(h.player(2)).drunk).toBe(false);
    await h.end(id);
    await h.choose(3);
    expect(statusOf(h.player(3)).drunk).toBe(true);
    expect(h.player(1).alignment).toBe('evil');
  });

  it('模拟能力、说书人选人和白天选择均不占用首次机会', async () => {
    const h = harness('goon', [[1], [1], [1], [1]]);
    await h.night(2).simulate('imp', ['simulation']).choose.player({ prompt: '模拟', candidates: h.ctx().players });
    await h.ctx(2).storyteller.decide({ type: 'choosePlayer', prompt: '说书人', candidates: h.ctx().players, count: { min: 1, max: 1 } });
    h.state.phase = 'day';
    await h.choose(2);
    expect(statusOf(h.player(2)).drunk).toBe(false);
    h.state.phase = 'night';
    await h.choose(3);
    expect(statusOf(h.player(3)).drunk).toBe(true);
  });

  it('死人因自身能力作夜选仍触发莽夫', async () => {
    const h = harness('goon', [[1]], 'imp', [
      testPlayer(1, { role: 'goon' }), testPlayer(2, { role: 'deadpicker', alive: false, alignment: 'evil' }),
      testPlayer(3, { role: 'evilpicker' }), testPlayer(4, { role: 'imp', alignment: 'evil' }), testPlayer(5, { role: 'controller' }),
    ]);
    await h.choose(2);
    expect(h.player(1).alignment).toBe('evil');
    expect(statusOf(h.player(2)).drunk).toBe(true);
  });

  it('下个黄昏结束醉酒，下一夜重新触发，阵营不会自动恢复', async () => {
    const h = harness('goon', [[1], [1]]);
    await h.choose(3);
    h.state.phase = 'day'; h.state.dayNumber = 2;
    await goon.hooks.onDusk!(h.ctx(), {});
    expect(statusOf(h.player(3)).drunk).toBe(false);
    expect(h.player(1).alignment).toBe('evil');
    h.state.phase = 'night';
    await h.choose(2);
    expect(h.player(1).alignment).toBe('good');
    expect(statusOf(h.player(2)).drunk).toBe(true);
  });

  it('来源醉毒暂停并恢复同一醉酒效果，不撤销阵营变化', async () => {
    const h = harness('goon', [[1]]);
    await h.choose(3);
    const effect = h.player(3).status.effects.find(item => item.source.role === 'goon')!;
    const id = await h.afflict(1, 'poisoned');
    expect(statusOf(h.player(3)).drunk).toBe(false);
    expect(h.player(1).alignment).toBe('evil');
    await h.end(id);
    expect(statusOf(h.player(3)).drunk).toBe(true);
    expect(h.player(3).status.effects.find(item => item.source.role === 'goon')?.id).toBe(effect.id);
  });

  it.each(['death', 'roleChange'] as const)('%s立即结束已有醉酒，不撤销阵营', async reason => {
    const h = harness('goon', [[1]]);
    await h.choose(3);
    if (reason === 'death') await h.attack(1);
    else await h.ctx(5).changeRole({ seat: 1, alive: true }, 'controller');
    expect(statusOf(h.player(3)).drunk).toBe(false);
    expect(h.player(1).alignment).toBe('evil');
  });

  it('清醒刺客选择健康莽夫仍将其杀死，莽夫先转为刺客的邪恶阵营', async () => {
    const h = harness('goon', [[1]], 'imp', [
      testPlayer(1, { role: 'goon' }), testPlayer(2, { role: 'picker' }), testPlayer(3, { role: 'assassin', alignment: 'evil' }),
      testPlayer(4, { role: 'imp', alignment: 'evil' }), testPlayer(5, { role: 'controller' }),
    ]);
    const questions = vi.spyOn(h.gateway, 'open');
    await assassin.hooks.onNight!(h.night(3));
    expect(questions).toHaveBeenCalledWith(expect.objectContaining({
      question: expect.objectContaining({ reference: expect.objectContaining({ action: 'assassinate', impaired: false }) }),
    }));
    expect(h.player(1).alive).toBe(false);
    expect(h.player(1).alignment).toBe('evil');
    expect(h.info(1)).toContainEqual({ type: 'identity', role: 'goon', alignment: 'evil' });
  });

  it.each(['drunk', 'poisoned'] as const)('选择前已经%s的刺客选中莽夫无法刺杀，仍会让莽夫转邪恶', async kind => {
    const h = harness('goon', [[1]], 'imp', [
      testPlayer(1, { role: 'goon' }), testPlayer(2, { role: 'picker' }), testPlayer(3, { role: 'assassin', alignment: 'evil' }),
      testPlayer(4, { role: 'imp', alignment: 'evil' }), testPlayer(5, { role: 'controller' }),
    ]);
    await h.afflict(3, kind);
    const questions = vi.spyOn(h.gateway, 'open');
    await assassin.hooks.onNight!(h.night(3));
    expect(questions).toHaveBeenCalledWith(expect.objectContaining({
      question: expect.objectContaining({ reference: expect.objectContaining({ action: 'assassinate', impaired: true, impairment: kind }) }),
    }));
    expect(h.player(1).alive).toBe(true);
    expect(h.player(1).alignment).toBe('evil');
  });

  it('沙巴洛斯选中莽夫后阵营变化唤醒莽夫，侍女数莽夫和未醒弄臣得到1', async () => {
    const h = harness('goon', [[1], [2], [1, 2]], 'imp', [
      testPlayer(1, { role: 'goon' }), testPlayer(2, { role: 'fool' }),
      testPlayer(3, { role: 'shabaloth', alignment: 'evil' }), testPlayer(4, { role: 'chambermaid' }),
      testPlayer(5, { role: 'controller' }),
    ]);
    await runNight(h.state, { registry: h.registry, buildContext: request => h.contexts.buildNightContext(request) });
    expect(h.player(1).alive).toBe(true);
    expect(h.player(1).alignment).toBe('evil');
    expect(h.info(4)).toContainEqual({ type: 'wokeCount', count: 1 });
  });
});

describe('疯子的恶魔认知及私密选择转告', () => {
  it('发牌返回邪恶恶魔认知，真实角色与善良阵营保持独立', async () => {
    const h = harness('lunatic');
    expect(await h.setup()).toEqual({ role: 'imp', alignment: 'evil' });
    expect(h.player(1).role).toBe('lunatic');
    expect(h.player(1).alignment).toBe('good');
    const candidates = lunatic.setup!.requirements![0]!.candidates({ registry: h.registry, scriptRoles: ['imp', 'pukka', 'doctor'], seats: [] });
    expect(candidates).toEqual(['imp', 'pukka']);
  });

  it('拒绝不在本剧本已实现恶魔池内的准备期认知', async () => {
    await expect(harness('lunatic', [], 'doctor').setup()).rejects.toThrow();
  });

  it('首夜给假爪牙和可在场的善良bluffs，只有真恶魔知道疯子座位', async () => {
    const h = harness('lunatic', [[2], ['picker', 'controller', 'doctor']], 'imp', [], 7);
    h.state.dayNumber = 0;
    await h.setup();
    await lunatic.hooks.onFirstNight!(h.night());
    expect(h.info(1)).toContainEqual({ type: 'evilRecognition', demon: { seat: 1 }, minions: [{ seat: 2 }] });
    expect(h.info(1)).toContainEqual({ type: 'demonBluffs', bluffs: ['picker', 'controller', 'doctor'] });
    expect(h.info(4)).toContainEqual({ type: 'lunaticChoice', player: { seat: 1 }, targets: [] });
    expect(h.info(2)).toEqual([]);
    expect(h.info(3)).toEqual([]);
    expect(h.info(1).some(info => info.type === 'lunaticChoice')).toBe(false);
  });

  it('小怪宝局有三名真爪牙，十二人局认知普卡的疯子只获知两名假爪牙，旅行者不计人数', async () => {
    const h = table([
      'lunatic', 'chef', 'soldier', 'monk', 'slayer', 'mayor', 'virgin', 'fool', 'recluse',
      'poisoner', 'assassin', 'witch', 'thief',
    ], ['pukka', [2, 11], ['chef', 'monk', 'soldier'], [5]], 1);
    h.context(1).setDemonHolder(10);
    const questions = vi.spyOn(h.gateway, 'open');
    await h.act(1);
    expect(questions).toHaveBeenCalledWith(expect.objectContaining({
      question: expect.objectContaining({ type: 'choosePlayer', count: { min: 2, max: 2 } }),
    }));
    expect(h.info(1)).toContainEqual({ type: 'evilRecognition', demon: { seat: 1 }, minions: [{ seat: 2 }, { seat: 11 }] });
    expect(h.info(10)).toContainEqual({ type: 'lunaticChoice', player: { seat: 1 }, targets: [{ seat: 5 }] });
  });

  it('常规142模拟小恶魔选择，不杀人、不影响莽夫，仅真恶魔看见目标', async () => {
    const h = harness('lunatic', [[2]], 'imp', [
      testPlayer(1, { role: 'lunatic' }), testPlayer(2, { role: 'goon' }), testPlayer(3, { role: 'evilpicker', alignment: 'evil' }),
      testPlayer(4, { role: 'imp', alignment: 'evil' }), testPlayer(5, { role: 'controller' }),
    ]);
    await h.setup();
    await lunatic.hooks.onNight!(h.night());
    expect(h.player(2).alive).toBe(true);
    expect(statusOf(h.player(1)).drunk).toBe(false);
    expect(h.player(2).alignment).toBe('good');
    expect(h.player(1).alignment).toBe('good');
    expect(h.info(4)).toContainEqual({ type: 'lunaticChoice', player: { seat: 1 }, targets: [{ seat: 2 }] });
    expect(h.info(1).some(info => info.type === 'lunaticChoice')).toBe(false);
    expect(lunatic.firstNightOrder).toBe(28);
    expect(lunatic.order).toBe(142);
  });

  it('伪普卡首夜也选择，但不会留下真实毒层', async () => {
    const h = harness('lunatic', [[3]], 'pukka');
    h.state.dayNumber = 0;
    await h.setup();
    await lunatic.hooks.onFirstNight!(h.night());
    expect(statusOf(h.player(3)).poisoned).toBe(false);
    expect(h.info(4)).toContainEqual({ type: 'lunaticChoice', player: { seat: 1 }, targets: [{ seat: 3 }] });
  });

  it.each(['drunk', 'poisoned'] as const)('疯子%s仍模拟行动，但不把选择传给恶魔', async kind => {
    const h = harness('lunatic', [[2]]);
    await h.setup();
    await h.afflict(1, kind);
    await lunatic.hooks.onNight!(h.night());
    expect(h.player(2).alive).toBe(true);
    expect(h.info(4)).toEqual([]);
    expect(h.state.journal.entries.filter(entry => entry.event.type === 'choice.made')).toHaveLength(1);
  });

  it('真恶魔自己醉毒仍收到疯子信息，新真恶魔在当夜继任后也收到目标', async () => {
    const h = harness('lunatic', [[2]]);
    await h.setup();
    await h.afflict(4, 'poisoned');
    await lunatic.hooks.onNight!(h.night());
    expect(h.info(4)).toContainEqual({ type: 'lunaticChoice', player: { seat: 1 }, targets: [{ seat: 2 }] });
    await h.ctx(5).changeRole({ seat: 3, alive: true }, 'imp');
    await h.attack(4);
    expect(h.info(3)).toContainEqual({ type: 'lunaticChoice', player: { seat: 1 }, targets: [{ seat: 2 }] });
  });

  it('换角清除模拟私密状态，保留开局认知以供复活复用', async () => {
    const h = harness('lunatic', [[2]]);
    await h.setup();
    await lunatic.hooks.onNight!(h.night());
    await h.ctx(5).changeRole({ seat: 1, alive: true }, 'controller');
    expect(h.ctx().state.lunatic).toMatchObject({ disguise: 'imp' });
    expect((h.ctx().state.lunatic as Record<string, unknown>).simulatedState).toBeUndefined();
    expect((h.ctx().state.lunatic as Record<string, unknown>).targets).toBeUndefined();
  });

  it('真实夜间管线先转告疯子目标，再让真恶魔选择', async () => {
    const h = harness('lunatic', [[2], [5]]);
    await h.setup();
    // 仅运行这两个会主动夜醒的角色，真实host仍处理选择、死亡与隐私。
    await runNight(h.state, { registry: h.registry, buildContext: request => h.contexts.buildNightContext(request) });
    expect(h.player(2).alive).toBe(true);
    expect(h.player(5).alive).toBe(false);
    const receipts = h.state.journal.entries;
    const notification = receipts.find(entry => entry.event.type === 'information.received' && entry.event.actualMessage.type === 'lunaticChoice');
    const demonChoice = receipts.find(entry => entry.event.type === 'choice.made' && entry.event.chooserSeat === 4);
    expect(notification!.seq).toBeLessThan(demonChoice!.seq);
  });

  it('伪珀蓄力后下一次确实选择三人，伪沙巴洛斯选择两人但都不死亡', async () => {
    const charged = harness('lunatic', [[], [2], [3], [5]], 'po');
    await charged.setup();
    await lunatic.hooks.onNight!(charged.night());
    charged.state.dayNumber = 2;
    await lunatic.hooks.onNight!(charged.night());
    expect(charged.info(4)).toContainEqual({ type: 'lunaticChoice', player: { seat: 1 }, targets: [{ seat: 2 }, { seat: 3 }, { seat: 5 }] });
    expect(charged.state.players.every(player => player.alive)).toBe(true);
    expect(charged.player(1).alignment).toBe('good');

    const double = harness('lunatic', [[2], [3]], 'shabaloth');
    await double.setup();
    await lunatic.hooks.onNight!(double.night());
    expect(double.info(4)).toContainEqual({ type: 'lunaticChoice', player: { seat: 1 }, targets: [{ seat: 2 }, { seat: 3 }] });
    expect(double.state.players.every(player => player.alive)).toBe(true);
    expect(double.player(1).alignment).toBe('good');
  });

  it('僵怖认知属于本剧本恶魔候选，并能模拟允许攻击的夜晚', async () => {
    const h = harness('lunatic', [[2]], 'zombuul');
    await h.setup();
    await lunatic.hooks.onNight!(h.night());
    expect(h.player(2).alive).toBe(true);
    expect(h.info(4)).toContainEqual({ type: 'lunaticChoice', player: { seat: 1 }, targets: [{ seat: 2 }] });
  });

  it('假死但真实存活的恶魔仍能接收疯子选择', async () => {
    const h = harness('lunatic', [[2]]);
    h.player(4).registeredDead = true;
    await h.setup();
    await lunatic.hooks.onNight!(h.night());
    expect(h.info(4)).toContainEqual({ type: 'lunaticChoice', player: { seat: 1 }, targets: [{ seat: 2 }] });
  });

  it('疯子来源在同夜恢复健康后，将保留的目标补告知恶魔', async () => {
    const h = harness('lunatic', [[2]]);
    await h.setup();
    const poison = await h.afflict(1, 'poisoned');
    await lunatic.hooks.onNight!(h.night());
    expect(h.info(4)).toEqual([]);
    await h.end(poison);
    expect(h.info(4)).toContainEqual({ type: 'lunaticChoice', player: { seat: 1 }, targets: [{ seat: 2 }] });
  });

  it('普通玩家随后死亡时不重复告知已经知情的恶魔', async () => {
    const h = harness('lunatic', [[2]]);
    await h.setup();
    await lunatic.hooks.onNight!(h.night());
    await h.attack(3);
    expect(h.info(4).filter(info => info.type === 'lunaticChoice')).toHaveLength(1);
  });

  it('局中新获疯子在首次夜行动先选择认知并私密发牌，再模拟行动；以后不重复发牌', async () => {
    const h = harness('controller', ['imp', [2], [3]]);
    Object.assign(h.state.setup, { setupChoices: new Map() });
    await h.ctx(5).changeRole({ seat: 1, alive: true }, 'lunatic');
    await lunatic.hooks.onNight!(h.night());
    expect(h.info(1)).toContainEqual({ type: 'identity', role: 'imp', alignment: 'evil' });
    expect(h.info(4)).toContainEqual({ type: 'lunaticChoice', player: { seat: 1 }, targets: [{ seat: 2 }] });
    expect(h.player(1).alignment).toBe('good');
    expect(h.player(2).alive).toBe(true);
    h.state.dayNumber = 2;
    await lunatic.hooks.onNight!(h.night());
    expect(h.info(1).filter(info => info.type === 'identity')).toHaveLength(1);
    expect(h.info(1).some(info => info.type === 'evilRecognition' || info.type === 'demonBluffs')).toBe(false);
    expect(h.info(4)).toContainEqual({ type: 'lunaticChoice', player: { seat: 1 }, targets: [{ seat: 3 }] });
    expect(h.player(1).alignment).toBe('good');
  });
});

it.each([5,6])('small-game Lunatic skips false setup information (%i players)',async count=>{
 const players=['lunatic','picker','evilpicker','imp','controller','doctor'].slice(0,count).map((role,index)=>testPlayer(index+1,{role}));
 const h=harness('lunatic',[],'imp',players);h.state.dayNumber=0;
 await h.setup();await lunatic.hooks.onFirstNight!(h.night());
 expect(h.info(1).some(info=>info.type==='evilRecognition'||info.type==='demonBluffs')).toBe(false);
});
