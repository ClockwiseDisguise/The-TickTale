import { describe, expect, it } from 'vitest';
import {
  createDayBus, createDayPolicies, createGameLoop, createNightScheduler, getActualDayAbility,
  recordGameEvent, runNight, statusOf, submitPublicClaim,
} from '@ticktale/core';
import { day, table } from './huadeng-host.js';

describe('亡骨魔击杀爪牙后的持续效果和行动', () => {
  it('镇长让投毒者代死时，保留原毒，并按实际死者寻找邻近镇民', async () => {
    const h = table(['vigormortis', 'mayor', 'chef', 'poisoner', 'monk', 'slayer'], [[6], [2], [4], [5]]);
    await h.act(4);
    await h.act(1);
    expect(h.at(2).alive).toBe(true);
    expect(h.at(4).alive).toBe(false);
    expect(h.context(4).ability.active).toBe(true);
    expect(statusOf(h.at(6)).poisoned).toBe(true);
    expect(statusOf(h.at(5)).poisoned).toBe(true);
    await h.context(3).kill(h.at(1));
    expect(statusOf(h.at(6)).poisoned).toBe(false);
    expect(statusOf(h.at(5)).poisoned).toBe(false);
  });

  it('替镇长挡刀的爪牙受到僧侣保护时，不建立保留关系或邻毒', async () => {
    const h = table(['vigormortis', 'mayor', 'chef', 'witch', 'monk', 'slayer'], [[4], [2], [4]]);
    await h.act(5);
    await h.act(1);
    expect(h.at(4).alive).toBe(true);
    expect(h.state.players.some(p => statusOf(p).poisoned)).toBe(false);
    await h.context(3).kill(h.at(4));
    expect(h.context(4).ability.active).toBe(false);
  });

  it('已死孟婆仍能让选择死亡的共情者保留能力到黄昏', async () => {
    const h = table(['vigormortis', 'mengpo', 'chef', 'empath', 'monk', 'slayer'], [[2], [3], [4], 'die']);
    await h.act(1);
    h.state.dayNumber++;
    await h.act(2);
    expect(h.at(4).alive).toBe(false);
    expect(h.context(4).ability.active).toBe(true);
    await h.act(4);
    expect(h.info(4).at(-1)).toMatchObject({ type: 'evilNeighborCount' });
    await h.factory.expireRetentions!();
    expect(h.context(4).ability.active).toBe(false);
    expect(h.context(2).ability.active).toBe(true);
  });

  it('孟婆的限时保留随亡骨魔暂时失能、恢复，亡骨魔死亡后彻底结束', async () => {
    const h = table(['vigormortis', 'mengpo', 'chef', 'empath', 'monk', 'slayer'], [[4], 'die', [2], [3]]);
    await h.act(2);
    await h.act(1);
    expect(h.context(4).ability.active).toBe(true);
    await h.context(5).update(d => { d.effects.create({ target: 1, kind: 'drunk' }); });
    expect(h.context(4).ability.active).toBe(false);
    await h.context(5).update(d => { d.effects.purify(1, 'drunk'); });
    expect(h.context(4).ability.active).toBe(true);
    await h.context(5).kill(h.at(1));
    expect(h.context(4).ability.active).toBe(false);
  });

  it('孟婆保留限、亡骨魔再保留孟婆时，整批镇民毒随亡骨魔醉酒暂停和恢复', async () => {
    const h = table(['vigormortis', 'mengpo', 'xaan', 'chef', 'empath', 'slayer'], [[3], 'die', [2], [4]]);
    h.state.setup.initialOutsiderCount = 2;
    await h.act(3);
    await h.act(2);
    await h.act(1);
    const poisoned = () => h.state.players.filter(p => statusOf(p).poisoned).map(p => p.seat);
    expect(poisoned()).toEqual([4, 5, 6]);
    await h.context(6).update(d => { d.effects.create({ target: 1, kind: 'drunk' }); });
    expect(poisoned()).toEqual([]);
    await h.context(6).update(d => { d.effects.purify(1, 'drunk'); });
    expect(poisoned()).toEqual([4, 5, 6]);
    await h.factory.expireRetentions!();
    expect(poisoned()).toEqual([4]);
  });

  it.each([true, false])('狐媚娘清醒后只在仍保留能力时补发一次在场消息（保留 %s）', async retained => {
    const h = table(['vigormortis', 'humeiniang', 'chef', 'monk', 'slayer'], [[4], [2], [3]], 1);
    const other = h.context(5);
    await other.update(d => { d.effects.create({ target: 2, kind: 'poisoned' }); });
    await h.act(2);
    h.state.dayNumber++;
    if (retained) await h.act(1);
    else await other.kill(h.at(2));
    await other.update(d => { d.effects.create({ target: 1, kind: 'drunk' }); });
    await other.update(d => { d.effects.purify(2, 'poisoned'); });
    expect(h.info(4)).toEqual([]);
    await other.update(d => { d.effects.purify(1, 'drunk'); });
    const expected = retained ? [{ type: 'roleInPlay', role: 'humeiniang' }] : [];
    expect(h.info(4)).toEqual(expected);
    await h.act(2);
    expect(h.info(4)).toEqual(expected);
  });

  it('镜像双子被保留后，处决善良双子仍让邪恶获胜', async () => {
    const h = table(['vigormortis', 'eviltwin', 'chef', 'monk', 'slayer', 'empath'], [[4], [2], [3]]);
    await h.registry.get('eviltwin')!.hooks.onSetup!(h.context(2));
    await h.act(1);
    const today = day(h);
    await today.execute(4);
    expect((await today.verdict()).verdict).toMatchObject({ winner: 'evil', reason: 'good-twin-executed' });
  });

  it('被保留的洗脑师仍可让已死亡的玩家因违反疯狂被处决', async () => {
    const h = table(['vigormortis', 'cerenovus', 'chef', 'monk', 'slayer', 'empath'], [[4], 'chef', [2], [3], { execute: true }]);
    await h.context(5).kill(h.at(4));
    await h.act(2);
    await h.act(1);
    day(h);
    const hooks = h.registry.get('cerenovus')!.hooks;
    expect(hooks.madnessTasks!(h.context(2))).toEqual([{ target: 4, role: 'chef' }]);
    const loop = createGameLoop({ state: h.state, registry: h.registry, contexts: h.factory, gateway: h.gateway, deathResolver: h.deathResolver });
    await loop.judgeMadness(4, '没有努力证明自己是厨师', 'dead-madness');
    expect(h.state.dayState.executedToday).toBe(true);
    expect(h.state.journal.entries.some(({ event }) => event.type === 'execution.resolved' && event.seat === 4 && !event.died)).toBe(true);
  });

  it('已死投毒者反毒亡骨魔不会反复解毒，黄昏毒到期后恢复保留能力和邻座毒', async () => {
    const h = table(['vigormortis', 'poisoner', 'chef', 'monk', 'slayer'], [[2], [3], [1]]);
    await h.act(1);
    h.state.dayNumber++;
    await h.act(2);
    expect(statusOf(h.at(1)).poisoned).toBe(true);
    expect(h.context(2).ability.active).toBe(false);
    expect(statusOf(h.at(3)).poisoned).toBe(false);
    h.state.phase = 'day';
    await createDayBus(h.state, { registry: h.registry, ...h.factory }).emit({ type: 'dusk' });
    expect(statusOf(h.at(1)).poisoned).toBe(false);
    expect(h.context(2).ability.active).toBe(true);
    expect(statusOf(h.at(3)).poisoned).toBe(true);
  });

  it.each(['gudiao', 'xaan'])('%s 的毒随亡骨魔醉酒暂停、恢复，黄昏正常到期', async role => {
    const h = table(['vigormortis', role, 'chef', 'monk', 'slayer'], role === 'gudiao' ? ['keep', [2], [5]] : [[2], [5]]);
    h.state.setup.initialOutsiderCount = 2;
    await h.act(2);
    await h.act(1);
    const poisoned = () => statusOf(h.at(3)).poisoned;
    expect(poisoned()).toBe(true);
    const other = h.context(4);
    await other.update(d => { d.effects.create({ target: 1, kind: 'drunk' }); });
    expect(poisoned()).toBe(false);
    await other.update(d => { d.effects.purify(1, 'drunk'); });
    expect(poisoned()).toBe(true);
    h.state.phase = 'day';
    await createDayBus(h.state, { registry: h.registry, ...h.factory }).emit({ type: 'dusk' });
    expect(poisoned()).toBe(false);
    expect(statusOf(h.at(5)).poisoned).toBe(true);
  });

  it('恐惧之灵死后再选同一人不重复公告', async () => {
    const h = table(['vigormortis', 'fearmonger', 'chef', 'monk', 'slayer'], [[4], [2], [3], [4]]);
    await h.act(2);
    await h.act(1);
    h.state.dayNumber++;
    await h.act(2);
    expect(h.state.journal.entries.filter(({ event }) => event.type === 'ability.announced')).toHaveLength(1);
  });

  it('街头风琴手仍使投票保密，也能在下一夜选择醉酒', async () => {
    const h = table(['vigormortis', 'organgrinder', 'chef', 'monk', 'slayer'], [[2], [3], [2]]);
    const policies = createDayPolicies(h.state, h.registry, h.factory);
    await h.act(1);
    expect(policies.voteVisibility!()).toBe('blind');
    h.state.dayNumber++;
    await h.act(2);
    expect(statusOf(h.at(2)).drunk).toBe(true);
    expect(policies.voteVisibility!()).toBe('public');
    await h.context(4).kill(h.at(1));
    expect(statusOf(h.at(2)).drunk).toBe(false);
    expect(policies.voteVisibility!()).toBe('public');
  });

  it('灵言师死后仍能让说出首夜秘密词的善良玩家转为邪恶', async () => {
    const h = table(['vigormortis', 'mezepheles', 'chef', 'monk', 'slayer'], ['钟声', [2], [3]], 1);
    await h.act(2);
    h.state.dayNumber++;
    await h.act(1);
    h.state.phase = 'day';
    const loop = createGameLoop({ state: h.state, registry: h.registry, contexts: h.factory, gateway: h.gateway, deathResolver: h.deathResolver });
    await loop.recordPhraseTrigger({ type: 'recordPhraseTrigger', actor: { kind: 'storyteller' }, seat: 4, channel: 'public',
      phraseKey: 'mezepheles.word:' + h.context(2).ability.instanceId, intentId: 'word' });
    h.state.phase = 'night';
    h.state.dayNumber++;
    await h.act(2);
    expect(h.at(4).alignment).toBe('evil');
  });

  it('维齐尔死后仍能得知恐惧之灵目标，并在投票后选择立即处决其他玩家', async () => {
    const h = table(['vigormortis', 'vizier', 'chef', 'fearmonger', 'monk', 'slayer'], [[2], [3], [5], [4]]);
    await h.act(1);
    h.state.dayNumber++;
    await h.act(4);
    expect(h.info(2)).toContainEqual({ type: 'abilityChoice', role: 'fearmonger', players: [{ seat: 5 }] });
    h.state.phase = 'day';
    const bus = createDayBus(h.state, { registry: h.registry, ...h.factory });
    const ballots = [{ voter: h.at(6), votes: 1 }];
    const vote = (seat: number) => bus.emit({ type: 'postVote', nominator: h.at(6), nominee: h.at(seat),
      ballots, rawBallots: ballots, votes: 1, threshold: 3, result: 'rejected', tied: false, invalidated: false });
    expect((await vote(5)).immediateExecution).toBeNull();
    expect((await vote(4)).immediateExecution?.seat).toBe(4);
  });

  it('已公布死亡的精神病患者可公开击杀，处决尸体时无需猜拳', async () => {
    const h = table(['vigormortis', 'psychopath', 'chef', 'monk', 'slayer'], [[2], [3]]);
    await h.act(1);
    h.state.phase = 'day';
    const bus = createDayBus(h.state, { registry: h.registry, ...h.factory });
    recordGameEvent(h.state, { audience: { kind: 'public' }, event: { type: 'life.announced', seat: 2, alive: false } });
    const status = () => getActualDayAbility(h.context(2), h.registry, 'psychopath');
    expect(status()?.eligible).toBe(true);
    await submitPublicClaim(h.state, { player: 2, claim: { type: 'custom', tag: 'psychopath', text: '4' } }, { bus, registry: h.registry });
    expect(h.at(4).alive).toBe(false);
    expect(status()?.eligible).toBe(false);
    await bus.emit({ type: 'beforeExecutionDeath', player: h.at(2), nominator: h.at(5) });
  });

  it('被保留的死爪牙转为寡妇后能执行自己的首夜行动', async () => {
    const h = table(['vigormortis', 'baron', 'chef', 'mayor', 'slayer'], [[2], [3], { confirmed: true }, [4], [5]]);
    await h.act(1);
    await h.context(5).changeRole(h.at(2), 'widow');
    h.state.dayNumber++;
    const scheduler = createNightScheduler(h.state, h.registry);
    scheduler.controlFor(1, 'vigormortis').suppress(h.at(1));
    await runNight(h.state, { registry: h.registry, scheduler, buildContext: request => h.factory.buildNightContext(request) });
    expect(statusOf(h.at(4)).poisoned).toBe(true);
    expect(h.info(5)).toContainEqual({ type: 'roleInPlay', role: 'widow' });
  });

  it('被保留的死爪牙转为科学怪人后可授予亡骨魔能力', async () => {
    const h = table(['vigormortis', 'baron', 'chef', 'mayor', 'slayer'], [[2], [3], 'soldier']);
    await h.act(1);
    await h.context(5).changeRole(h.at(2), 'boffin');
    expect(h.context(5).abilityIsEffective(h.at(1), 'soldier')).toBe(true);
    await h.context(5).changeRole(h.at(1), 'imp');
    expect(h.context(5).abilityIsEffective(h.at(1), 'soldier')).toBe(false);
    expect(h.state.grantedAbilities).toHaveLength(0);
  });

  it('被保留的死爪牙转为召唤师后能在第三夜召唤恶魔', async () => {
    const h = table(['vigormortis', 'baron', 'chef', 'mayor', 'slayer'], [[2], [3], [4], 'imp']);
    await h.act(1);
    await h.context(5).changeRole(h.at(2), 'summoner');
    h.state.dayNumber++;
    await h.act(2);
    expect(h.at(4)).toMatchObject({ role: 'imp', alignment: 'evil' });
  });
});
