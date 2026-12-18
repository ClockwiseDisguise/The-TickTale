import { describe, expect, it } from 'vitest';
import { runNight, type CharacterPlugin, type DecisionGateway, type NightContext, type StorytellerQuestion } from '@ticktale/core';
import { createStubDecisionGateway } from '@ticktale/core/testing';
import { testPlayer, testState } from '../../core/test/night-test-kit.js';
import { createTestHost } from '../../core/test/production-test-host.js';
import { createCharacterRegistry } from '../src/registry.js';
import { imp } from '../src/demons/imp.js';
import { lunatic } from '../src/outsiders/lunatic.js';
import { mathematician } from '../src/townsfolk/mathematician.js';
import { soldier } from '../src/townsfolk/soldier.js';
import { saint } from '../src/outsiders/saint.js';
import { po } from '../src/demons/po.js';
import { shabaloth } from '../src/demons/shabaloth.js';
import { ojo } from '../src/demons/ojo.js';
import { zombuul } from '../src/demons/zombuul.js';
import { mayor } from '../src/townsfolk/mayor.js';
import { empath } from '../src/townsfolk/empath.js';
import { monk } from '../src/townsfolk/monk.js';
import { drunk } from '../src/outsiders/drunk.js';
import { pukka } from '../src/demons/pukka.js';
import { fangGu } from '../src/demons/fang-gu.js';
import { vigormortis } from '../src/demons/vigormortis.js';
import { noDashii } from '../src/demons/no-dashii.js';
import { vortox } from '../src/demons/vortox.js';
import { philosopher } from '../src/townsfolk/philosopher.js';

function harness(answers: readonly unknown[], demon: CharacterPlugin = imp, disguise = demon.id, outsider: CharacterPlugin = lunatic) {
  const state = testState('night', 1, [
    testPlayer(1, { role: outsider.id }), testPlayer(2, { role: 'mathematician' }),
    testPlayer(3, { role: demon.id, alignment: 'evil' }), testPlayer(4, { role: 'soldier' }),
    testPlayer(5, { role: 'saint' }), testPlayer(6, { role: 'soldier' }),
  ]);
  Object.assign(state.setup, { setupChoices: new Map([[1, { disguise }]]) });
  const registry = createCharacterRegistry([outsider, mathematician, demon, soldier, saint]);
  const questions: StorytellerQuestion[] = [];
  const scripted = createStubDecisionGateway(answers, { autoConfirm: true });
  const gateway: DecisionGateway = { ...scripted, open(request) {
    questions.push(request.question as StorytellerQuestion);
    return scripted.open(request);
  } };
  const host = createTestHost(state, registry, gateway);
  const context = (seat = 2) => host.factory.buildContext(state.players.find(player => player.seat === seat)!);
  const night = (seat = 2) => host.factory.buildNightContext({ owner: state.players.find(player => player.seat === seat)!, role: state.players.find(player => player.seat === seat)!.role,
    nightNumber: state.dayNumber + 1, night: { insert() {}, suppress() {}, suppressWake() {}, awaken() {} } },
    { tags: registry.get(state.players.find(player => player.seat === seat)!.role)?.team === 'demon' ? ['demon-ability'] : [] });
  const run = async () => {
    await outsider.hooks.onSetup!(context(1));
    await runNight(state, { registry, buildContext: request => host.factory.buildNightContext(request,
      { tags: registry.get(request.role)?.team === 'demon' ? ['demon-ability'] : [] }) });
  };
  const reference = () => {
    const question = [...questions].reverse().find(question => question.type === 'freeform' && question.prompt.startsWith('数学家：'));
    const audit = state.journal.entries.findLast(({ event }) => event.type === 'information.rulingRecorded' && event.role === 'mathematician');
    const value = question?.type === 'freeform' ? question.reference
      : audit?.event.type === 'information.rulingRecorded' && audit.audience.kind === 'truth' ? audit.event.reference : undefined;
    if (!value) throw new Error('缺少数学家计数依据');
    return value as { candidates: number[]; truth: { count: number }; evidence?: readonly { ruleId: string; seat: number; certainty: string; actionIds: readonly string[]; reason: string }[]; uncertainty?: readonly unknown[] };
  };
  return { state, registry, host, questions, context, night, run, reference };
}

describe('数学家的集中相克证据', () => {
  it.each([imp, pukka, zombuul, po, fangGu, vigormortis, noDashii, vortox])('$id在保护结算前保留原始目标、真实来源及能力实例', async demon => {
    const h = harness([[4]], demon);
    await demon.hooks.onNight!(h.night(3));
    const records = h.context().history.attacks;
    expect(records).toHaveLength(1);
    expect(records[0]).toMatchObject({ actor: 3, role: demon.id, sourceRole: demon.id, mode: 'actual', kind: 'attack', targets: [4] });
    expect(records[0]!.abilityInstanceId).toBe(h.context(3).ability.instanceId);
    expect(h.state.players[3]!.alive).toBe(true);
  });

  it('奥赫解析到真实玩家后记录角色及玩家目标', async () => {
    const h = harness(['saint'], ojo);
    await ojo.hooks.onNight!(h.night(3));
    expect(h.context().history.attacks).toContainEqual(expect.objectContaining({ kind: 'attack', selectedRole: 'saint', targets: [5], mode: 'actual' }));
  });

  it('方古跳跃只保留最初外来者目标，不把旧方古代死记录为额外攻击', async () => {
    const h = harness([[5]], fangGu);
    await fangGu.hooks.onNight!(h.night(3));
    expect(h.state.players[4]!.role).toBe('fanggu');
    expect(h.state.players[2]!.alive).toBe(false);
    expect(h.context().history.attacks.map(record => record.targets)).toEqual([[5]]);
  });

  it('疯子与小恶魔攻击不同玩家且无其他疑点时自动发送1，不再等待核定', async () => {
    const h = harness([[4], [5]]);
    await h.run();
    expect(h.reference().truth.count).toBe(1);
    expect(h.reference().candidates).toEqual([1]);
    expect(h.state.journal.entries.filter(entry => entry.event.type === 'information.received')
      .some(entry => entry.event.type === 'information.received' && entry.event.actualMessage.type === 'abilityMalfunctionCount' && entry.event.actualMessage.count === 1)).toBe(true);
    expect(h.reference().evidence).toContainEqual(expect.objectContaining({ ruleId: 'mathematician-lunatic', seat: 1, certainty: 'automatic' }));
    expect(h.reference().evidence![0]!.actionIds).toHaveLength(2);
  });

  it.each([[4, 4, 0], [5, 4, 1]] as const)('假攻击%s、真攻击受保护的%s，建议%s且不按死亡反推', async (fake, actual, count) => {
    const h = harness([[fake], [actual], { reference: { type: 'abilityMalfunctionCount', count }, message: { type: 'abilityMalfunctionCount', count } }]);
    await h.run();
    expect(h.reference().truth.count).toBe(count);
    expect(h.state.players.filter(player => player.alive).map(player => player.seat)).toEqual([1, 2, 3, 4, 5, 6]);
    expect(h.context().history.attacks.map(record => record.targets)).toEqual([[fake], [actual]]);
    expect(h.reference().uncertainty).toEqual([expect.objectContaining({ seat: 3, certainty: 'assisted' })]);
  });

  it('真攻击镇长发生代死仍比较镇长原目标，不把代死者追加为攻击', async () => {
    const h = harness([[5], [5], [4], { reference: { type: 'abilityMalfunctionCount', count: 0 }, message: { type: 'abilityMalfunctionCount', count: 0 } }]);
    h.registry.register(mayor); h.state.players[4]!.role = 'mayor';
    await h.run();
    expect(h.reference().truth.count).toBe(0);
    expect(h.context().history.attacks.map(record => record.targets)).toEqual([[5], [5]]);
  });

  it('沙巴洛斯多目标按集合比较，攻击顺序不产生失常', async () => {
    const h = harness([[4], [6], [6], [4], { reference: { type: 'abilityMalfunctionCount', count: 0 }, message: { type: 'abilityMalfunctionCount', count: 0 } }], shabaloth);
    await h.run();
    expect(h.reference().truth.count).toBe(0);
    const records = h.context().history.attacks;
    expect(records).toHaveLength(4);
    expect(new Set(records.filter(record => record.mode === 'actual').map(record => record.actionId)).size).toBe(1);
  });

  it('多目标只要集合不同就给疯子一份失常证据', async () => {
    const h = harness([[4], [6], [6], [5], { reference: { type: 'abilityMalfunctionCount', count: 1 }, message: { type: 'abilityMalfunctionCount', count: 1 } }], shabaloth);
    await h.run();
    expect(h.reference().truth.count).toBe(1);
    expect(h.reference().candidates).toEqual([1]);
  });

  it.each([
    { answers: [[], [], { reference: { type: 'abilityMalfunctionCount', count: 0 }, message: { type: 'abilityMalfunctionCount', count: 0 } }], count: 0 },
    { answers: [[], [4], { reference: { type: 'abilityMalfunctionCount', count: 1 }, message: { type: 'abilityMalfunctionCount', count: 1 } }], count: 1 },
  ])('珀显式蓄力与攻击分别比较（建议$count）', async ({ answers, count }) => {
    const h = harness(answers, po);
    await h.run();
    expect(h.reference().truth.count).toBe(count);
    expect(h.context().history.attacks[0]).toMatchObject({ kind: 'charge', mode: 'simulated', targets: [] });
  });

  it('珀蓄力后的三次选择使用同一行动并按无序目标集合比较', async () => {
    const h = harness([[], [], [4], [5], [6], [6], [4], [5], { reference: { type: 'abilityMalfunctionCount', count: 0 }, message: { type: 'abilityMalfunctionCount', count: 0 } }], po);
    await h.run(); h.state.dayNumber = 2; await h.run();
    expect(h.reference().truth.count).toBe(0);
    expect(h.context().history.attacks.filter(record => record.day === 2)).toHaveLength(6);
  });

  it('僵怖有白天死亡时记录未攻击，不把夜间缺席当成一次攻击', async () => {
    const h = harness([{ reference: { type: 'abilityMalfunctionCount', count: 0 }, message: { type: 'abilityMalfunctionCount', count: 0 } }], zombuul);
    h.state.phase = 'day';
    await h.host.deathResolver.submit({ target: { seat: 5, alive: true }, source: 'storyteller' as never, sourceSeat: null, tags: [] });
    h.state.phase = 'night'; await h.run();
    expect(h.reference().truth.count).toBe(0);
    expect(h.context().history.attacks.map(record => record.kind)).toEqual(['pass', 'pass']);
  });

  it('没有真实攻击声明时不自动计数，并明确提示证据缺失需要核定', async () => {
    const h = harness([[4], { reference: { type: 'abilityMalfunctionCount', count: 0 }, message: { type: 'abilityMalfunctionCount', count: 0 } }]);
    await lunatic.hooks.onSetup!(h.context(1));
    await lunatic.hooks.onNight!(h.night(1));
    await mathematician.hooks.onNight!(h.night());
    expect(h.questions.find(question => question.type === 'freeform' && question.form?.type === 'subjectiveInformation')).not.toHaveProperty('form.defaultReference');
    expect(h.reference().truth.count).toBe(0);
    expect(h.reference().uncertainty).toContainEqual(expect.objectContaining({ seat: 1, certainty: 'assisted' }));
  });

  it('疯子模拟奥赫只确定角色时明确要求辅助裁定，不把空目标当成0', async () => {
    const h = harness(['saint', [4], { reference: { type: 'abilityMalfunctionCount', count: 0 }, message: { type: 'abilityMalfunctionCount', count: 0 } }], imp, 'ojo');
    h.registry.register(ojo);
    await h.run();
    expect(h.reference().truth.count).toBe(0);
    expect(h.reference().uncertainty).toContainEqual(expect.objectContaining({ seat: 1, ruleId: 'mathematician-lunatic', certainty: 'assisted' }));
    expect(h.context().history.attacks[0]).toMatchObject({ targets: [], selectedRole: 'saint' });
  });

  it('同夜多个真实恶魔的攻击只列为待裁定，不随便取第一名恶魔', async () => {
    const h = harness([[4], [4], [5], { reference: { type: 'abilityMalfunctionCount', count: 0 }, message: { type: 'abilityMalfunctionCount', count: 0 } }]);
    h.state.players[5]!.role = 'imp'; h.state.players[5]!.alignment = 'evil';
    await h.run();
    expect(h.reference().truth.count).toBe(0);
    expect(h.reference().uncertainty).toContainEqual(expect.objectContaining({ seat: 1, certainty: 'assisted' }));
  });

  it('多名真实恶魔在场，即使一名没有攻击声明也明确要求辅助裁定', async () => {
    const h = harness([[4], [4], { reference: { type: 'abilityMalfunctionCount', count: 0 }, message: { type: 'abilityMalfunctionCount', count: 0 } }]);
    h.registry.register({ id: 'idle-demon', team: 'demon', hooks: {} });
    h.state.players[5]!.role = 'idle-demon'; h.state.players[5]!.alignment = 'evil';
    await h.run();
    expect(h.reference().truth.count).toBe(0);
    expect(h.reference().uncertainty).toContainEqual(expect.objectContaining({ seat: 1, certainty: 'assisted' }));
  });

  it.each(['death', 'roleChange'] as const)('没有声明的第二名恶魔在数学家醒来前%s，仍保留当时多恶魔的不确定性', async change => {
    const h = harness([[4], [5], { reference: { type: 'abilityMalfunctionCount', count: 0 }, message: { type: 'abilityMalfunctionCount', count: 0 } }]);
    h.registry.register({ id: 'idle-demon', team: 'demon', hooks: {} });
    h.state.players[5]!.role = 'idle-demon'; h.state.players[5]!.alignment = 'evil';
    await lunatic.hooks.onSetup!(h.context(1));
    await lunatic.hooks.onNight!(h.night(1)); await imp.hooks.onNight!(h.night(3));
    if (change === 'death') await h.context().kill({ seat: 6, alive: true });
    else await h.context().changeRole({ seat: 6, alive: true }, 'saint');
    await mathematician.hooks.onNight!(h.night());
    expect(h.reference().truth.count).toBe(0);
    expect(h.reference().uncertainty).toContainEqual(expect.objectContaining({ seat: 1, certainty: 'assisted' }));
  });

  it('两次声明时各只有一名恶魔但已经换人，仍需核定疯子对应的来源', async () => {
    const h = harness([[4], [5], { reference: { type: 'abilityMalfunctionCount', count: 0 }, message: { type: 'abilityMalfunctionCount', count: 0 } }]);
    await lunatic.hooks.onSetup!(h.context(1));
    await lunatic.hooks.onNight!(h.night(1));
    await h.context().changeRole({ seat: 3, alive: true }, 'saint');
    await h.context().changeRole({ seat: 6, alive: true }, 'imp');
    await imp.hooks.onNight!(h.night(6));
    expect(h.context().history.attacks.map(record => record.livingDemonSeats)).toEqual([[3], [6]]);
    await mathematician.hooks.onNight!(h.night());
    expect(h.reference().truth.count).toBe(0);
    expect(h.reference().uncertainty).toContainEqual(expect.objectContaining({
      seat: 1, certainty: 'assisted', reason: expect.stringContaining('来源'),
    }));
  });

  it('声明快照一致但真实攻击者不再是该恶魔时，保留来源不匹配的辅助证据', async () => {
    const h = harness([[4], [5], { reference: { type: 'abilityMalfunctionCount', count: 0 }, message: { type: 'abilityMalfunctionCount', count: 0 } }]);
    const staleDemon = h.night(3);
    await h.context().changeRole({ seat: 3, alive: true }, 'saint');
    await h.context().changeRole({ seat: 6, alive: true }, 'imp');
    await lunatic.hooks.onSetup!(h.context(1));
    await lunatic.hooks.onNight!(h.night(1));
    await imp.hooks.onNight!(staleDemon);
    expect(h.context().history.attacks.map(record => record.livingDemonSeats)).toEqual([[6], [6]]);
    expect(h.context().history.attacks[1]!.actor).toBe(3);
    await mathematician.hooks.onNight!(h.night());
    expect(h.reference().truth.count).toBe(0);
    expect(h.reference().uncertainty).toContainEqual(expect.objectContaining({
      seat: 1, certainty: 'assisted', reason: expect.stringContaining('来源'),
    }));
  });

  it('借用疯子的哲学家保留真实宿主，同时按疯子来源比较模拟攻击', async () => {
    const h = harness([[4], [5], { reference: { type: 'abilityMalfunctionCount', count: 1 }, message: { type: 'abilityMalfunctionCount', count: 1 } }], imp, 'imp', philosopher);
    h.registry.register(lunatic);
    const grant = await h.context(1).grantAbility!({ role: 'lunatic', statePath: ['borrowed'] });
    const borrowed = Object.assign(h.host.factory.buildGrantedContext!(grant), { nightNumber: 2 }) as NightContext;
    await lunatic.hooks.onNight!(borrowed);
    await imp.hooks.onNight!(h.night(3)); await mathematician.hooks.onNight!(h.night());
    expect(h.context().history.attacks[0]).toMatchObject({ sourceRole: 'philosopher', mode: 'simulated' });
    expect(h.reference().truth.count).toBe(1);
    expect(h.reference().evidence).toContainEqual(expect.objectContaining({ ruleId: 'mathematician-lunatic', seat: 1, certainty: 'automatic' }));
  });

  it('借用酒鬼的哲学家发生非信息失效时保留辅助证据', async () => {
    const h = harness([[4], { reference: { type: 'abilityMalfunctionCount', count: 0 }, message: { type: 'abilityMalfunctionCount', count: 0 } }], imp, 'monk', philosopher);
    h.registry.register(drunk); h.registry.register(monk);
    const grant = await h.context(1).grantAbility!({ role: 'drunk', statePath: ['borrowed'] });
    const borrowed = Object.assign(h.host.factory.buildGrantedContext!(grant), { nightNumber: 2 }) as NightContext;
    const [plan] = drunk.hooks.onNightSchedule!({ character: borrowed.character, self: borrowed.self, players: borrowed.players, state: borrowed.state, ability: borrowed.ability, nightNumber: 2 }) || [];
    await plan!.action(borrowed); await mathematician.hooks.onNight!(h.night());
    expect(h.context().history.resolutions).toContainEqual(expect.objectContaining({ sourceRole: 'philosopher', role: 'monk', mode: 'simulated', outcome: 'ineffective' }));
    expect(h.reference().uncertainty).toContainEqual(expect.objectContaining({ ruleId: 'mathematician-drunk', seat: 1, certainty: 'assisted' }));
  });

  it('旧攻击日志没有声明时的恶魔快照时保守转为辅助裁定', async () => {
    const h = harness([[4], [5], { reference: { type: 'abilityMalfunctionCount', count: 0 }, message: { type: 'abilityMalfunctionCount', count: 0 } }]);
    await lunatic.hooks.onSetup!(h.context(1));
    await lunatic.hooks.onNight!(h.night(1)); await imp.hooks.onNight!(h.night(3));
    Object.assign(h.state, { journal: { ...h.state.journal, entries: h.state.journal.entries.map(entry => {
      if (entry.event.type !== 'attack.declared') return entry;
      const { livingDemonSeats: _snapshot, ...legacy } = entry.event;
      return { ...entry, event: legacy };
    }) } });
    await mathematician.hooks.onNight!(h.night());
    expect(h.reference().truth.count).toBe(0);
    expect(h.reference().uncertainty).toContainEqual(expect.objectContaining({
      seat: 1, certainty: 'assisted', reason: expect.stringContaining('旧日志'),
    }));
  });

  it('其他来源模拟恶魔的攻击不冒充疯子证据', async () => {
    const h = harness([[4], [5], { reference: { type: 'abilityMalfunctionCount', count: 0 }, message: { type: 'abilityMalfunctionCount', count: 0 } }]);
    h.state.players[0]!.role = 'saint';
    const simulated = h.night(1).simulate('imp', ['simulated-imp']);
    await imp.hooks.onNight!(Object.assign(Object.create(simulated), { nightNumber: 2 }));
    await imp.hooks.onNight!(h.night(3));
    await mathematician.hooks.onNight!(h.night());
    expect(h.reference().truth.count).toBe(0);
    expect(h.reference().evidence).toEqual([]);
  });

  it('攻击后疯子和真实恶魔换角仍按记录的能力来源比较', async () => {
    const h = harness([[4], [5], { reference: { type: 'abilityMalfunctionCount', count: 1 }, message: { type: 'abilityMalfunctionCount', count: 1 } }]);
    await lunatic.hooks.onSetup!(h.context(1));
    await lunatic.hooks.onNight!(h.night(1)); await imp.hooks.onNight!(h.night(3));
    await h.context(2).changeRole({ seat: 1, alive: true }, 'saint');
    await h.context(2).changeRole({ seat: 3, alive: true }, 'saint');
    await mathematician.hooks.onNight!(h.night());
    expect(h.reference().truth.count).toBe(1);
    expect(h.context().history.attacks[0]).toMatchObject({ sourceRole: 'lunatic', role: 'imp', mode: 'simulated' });
  });

  it.each([0, 1])('酒鬼得到%s（正常为0）时，数学家只统计实际错误信息', async count => {
    const h = harness([[5], { type: 'evilNeighborCount', count }, { reference: { type: 'abilityMalfunctionCount', count }, message: { type: 'abilityMalfunctionCount', count } }], imp, 'empath', drunk);
    h.registry.register(empath); await h.run();
    expect(h.reference().truth.count).toBe(count);
    expect(h.reference().candidates).toEqual(count ? [1] : []);
  });

  it('酒鬼同一天多次错误信息只计一人，且历史保留酒鬼来源', async () => {
    const h = harness([{ type: 'evilNeighborCount', count: 1 }, { type: 'evilNeighborCount', count: 2 }, { reference: { type: 'abilityMalfunctionCount', count: 1 }, message: { type: 'abilityMalfunctionCount', count: 1 } }], imp, 'empath', drunk);
    h.registry.register(empath); await drunk.hooks.onSetup!(h.context(1));
    for (let index = 0; index < 2; index++) {
      const [plan] = drunk.hooks.onNightSchedule!({ character: h.context(1).character, self: h.context(1).self, players: h.context(1).players, state: h.context(1).state, ability: h.context(1).ability, nightNumber: 2 }) || [];
      await plan!.action(h.night(1));
    }
    await h.context(2).changeRole({ seat: 1, alive: true }, 'saint');
    await mathematician.hooks.onNight!(h.night());
    expect(h.reference().truth.count).toBe(1);
    expect(h.reference().candidates).toEqual([1]);
    expect(h.reference().evidence!.filter(event => event.ruleId === 'mathematician-drunk')).toHaveLength(2);
    expect(h.reference().evidence!.every(event => event.actionIds.length === 1)).toBe(true);
  });

  it.each([[4, 0], [5, 1]])('酒鬼以为自己是僧侣，守%s号，小恶魔杀死5号，自动计%s', async (ward, count) => {
    const h = harness([[ward], [5]], imp, 'monk', drunk);
    h.registry.register(monk); await h.run();
    expect(h.reference().truth.count).toBe(count);
    expect(h.reference().uncertainty).toEqual([]);
    expect(h.questions.some(q => q.type === 'freeform' && q.prompt.startsWith('数学家：'))).toBe(false);
  });

  it.each([[4, 1], [5, 0]])('同夜两个恶魔均攻击5号，疯子选择%s号，按一致的比较结果计%s', async (fake, count) => {
    const h = harness([[fake], [5], [5]]);
    h.state.players[5]!.role = 'imp'; h.state.players[5]!.alignment = 'evil';
    await h.run();
    expect(h.reference().truth.count).toBe(count);
    expect(h.reference().uncertainty).toEqual([]);
  });

  it('仅有醉毒状态没有失常行动时不计数', async () => {
    const h = harness([[4], [4], { reference: { type: 'abilityMalfunctionCount', count: 0 }, message: { type: 'abilityMalfunctionCount', count: 0 } }]);
    await h.context(2).update(draft => { draft.effects.create({ target: 6, kind: 'poisoned' }); });
    await h.run(); expect(h.reference().truth.count).toBe(0);
  });
});
