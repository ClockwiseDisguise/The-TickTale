import { describe, expect, it } from 'vitest';
import {
  createDayBus, createDayPolicies, createGameLoop, createNightScheduler, getActualDayAbility,
  recordGameEvent, runNight, statusOf, submitPublicClaim,
} from '@ticktale/core';
import { table } from './huadeng-host.js';

describe('亡骨魔击杀爪牙后的持续效果和行动', () => {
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
