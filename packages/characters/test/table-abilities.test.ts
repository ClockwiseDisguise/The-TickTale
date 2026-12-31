import { describe, expect, it } from 'vitest';
import { createDayBus, createDayPolicies, createGameLoop, isPubliclyAlive, nominate, publicVoteBalance, runNight, runVoting,
  submitPublicClaim, tableRoles, UNLIMITED_VOTES, validateCharacterContracts } from '@ticktale/core';
import { createStubDecisionGateway } from '@ticktale/core/testing';
import { updateTable } from '../../core/src/table/participants.js';
import { createOfficialRegistry, officialCharacters } from '../src/registry.js';
import { officialFabled, officialTravelers } from '../src/table/index.js';
import { day, table } from './huadeng-host.js';

const yes = 'inFavor';
const no = { votes: 0 };

function session(roles: string[], answers: unknown[], fabled: string[] = []) {
  const host = table(roles, answers, 1);
  const { state, registry, factory, deathResolver, gateway } = host;
  state.fabled = fabled;
  for (const player of state.players) player.votes = registry.get(player.role)?.dayAbilities?.startingVotes ?? UNLIMITED_VOTES;
  const bus = createDayBus(state, { registry, ...factory });
  const policies = createDayPolicies(state, registry, factory);
  const loop = createGameLoop({ state, registry, contexts: factory, deathResolver, gateway });
  const claim = (player: number, tag: string, target?: number) => submitPublicClaim(state,
    { player, claim: { type: 'custom', tag, ...(target ? { text: String(target) } : {}) } }, { bus, registry });
  const vote = (answers: unknown[]) => runVoting(state, { nominator: 1, nominee: roles.length },
    { gateway: createStubDecisionGateway(answers), bus, policies });
  const night = () => runNight(state, { registry, buildContext: request => factory.buildNightContext(request) });
  return { ...host, bus, policies, loop, claim, vote, night };
}

describe('旅行者与传奇的能力注册', () => {
  it('整表过契约且独立于剧本和跨剧本选角池', () => {
    const registry = createOfficialRegistry();
    expect(officialTravelers).toHaveLength(19);
    expect(officialFabled).toHaveLength(16);
    expect(validateCharacterContracts([...officialCharacters, ...officialTravelers, ...officialFabled]).issues).toEqual([]);
    expect(registry.all()).toEqual(officialCharacters);
    for (const role of tableRoles) expect(registry.get(role.id)?.team).toBe(role.category);
    const h = session(['bureaucrat', 'imp', 'chef'], []);
    expect(h.context(1).scriptRoles.some(role => role.team === 'traveler' || role.team === 'fabled')).toBe(false);
    expect(h.context(1).abilityCandidates).not.toContain('bureaucrat');
  });

  it('普通角色不能成为旅行者，也不能与旅行者交换真实身份', async () => {
    const h = session(['barber', 'beggar', 'soldier', 'imp'], []);
    expect(h.context(1).interactions.allowsRoleChange(h.at(2), 'chef')).toBe(false);
    expect(h.context(1).interactions.allowsRoleChange(h.at(3), 'beggar')).toBe(false);
    const actual = await h.context(1).changeRoles([{ seat: 2, nextRole: 'soldier' }, { seat: 3, nextRole: 'beggar' }]);
    expect(actual.size).toBe(0);
    expect(h.state.players.map(p => p.role)).toEqual(['barber', 'beggar', 'soldier', 'imp']);
  });

  it('新旅行者复用旧座号时不继承死者状态、投票权重或夜间拜访信息', async () => {
    const h = session(['bureaucrat', 'soldier', 'baron', 'saint', 'gangster'], [[5], [2]], ['duchess']);
    await h.act(1);
    day(h, 1);
    for (const visitor of [2, 3, 5]) await h.claim(visitor, 'duchess');
    await h.context(3).kill(h.at(5));
    await h.context(3).announceLife(h.at(5));
    const table = { announcement: '', fabled: ['duchess'], travelers: [{ role: 'bureaucrat', seat: 1, alignment: 'good' as const }] };
    updateTable(h.state, { ...table, order: [1, 2, 3, 4] }, h.registry, h.pluginStates);
    expect(publicVoteBalance(h.state, h.at(1))).toBe(UNLIMITED_VOTES);
    updateTable(h.state, { ...table, order: [1, 2, 3, 4, 5], travelers: [...table.travelers,
      { role: 'deviant', seat: 5, alignment: 'good' }] }, h.registry, h.pluginStates);
    expect(isPubliclyAlive(h.state, 5)).toBe(true);
    expect(h.context(2).publiclyAlive).toContain(5);
    expect((await h.vote([no, no, no, no, yes])).votes).toBe(1);
    h.state.phase = 'night';
    await h.night();
    expect(h.info(5).filter(message => message.type === 'tableNotice')).toEqual([]);
  });

  it('官员与窃贼的票权相乘，来自死亡或中毒者的加成会失效', async () => {
    const h = session(['bureaucrat', 'thief', 'chef', 'imp'], [[3], [3]]);
    await h.act(1);
    await h.act(2);
    day(h, 1);
    const ballot = [no, no, yes, no];
    expect((await h.vote(ballot)).votes).toBe(-3);
    await h.context(4).update(d => { d.effects.create({ kind: 'poisoned', target: 2 }); });
    expect((await h.vote(ballot)).votes).toBe(3);
    h.at(1).alive = false;
    expect((await h.vote(ballot)).votes).toBe(1);
  });

  it('枪手只处理第一轮，击杀投票者时不记为处决', async () => {
    const h = session(['gunslinger', 'chef', 'imp', 'soldier'], [[2]]);
    day(h, 1);
    await h.vote([no, yes, no, no]);
    expect(h.at(2).alive).toBe(false);
    await h.vote([no, no, yes, no]);
    expect(h.at(3).alive).toBe(true);
    expect(h.state.dayState.executedToday).toBe(false);
    expect(h.state.journal.entries.some(e => e.event.type === 'life.announced' && e.event.seat === 2)).toBe(true);
  });

  it('替罪羊改变真实处决对象，圣徒不会触发，公开信息不含阵营', async () => {
    const h = session(['scapegoat', 'saint', 'imp', 'chef'], [true]);
    const result = await day(h, 1).execute(2, 4);
    expect(result.seat).toBe(1);
    expect(h.at(2).alive).toBe(true);
    expect(h.context(4).history.executions.map(e => e.seat)).toEqual([1]);
    expect(JSON.stringify(h.state.journal.entries.filter(e => e.audience.kind === 'public'))).not.toContain('alignment');
  });

  it('只有死者能赠票给乞丐，赠票者的阵营仅投递给乞丐本人', async () => {
    const h = session(['beggar', 'poisoner', 'imp', 'chef'], []);
    day(h, 1);
    await h.context(2).update(d => { d.effects.create({ kind: 'poisoned', target: 1 }); });
    expect(h.context(1).self.status.poisoned).toBe(false);
    expect(h.policies.public(1).maxVotesPerNomination).toBe(0);
    expect((await h.vote([no, no, no])).votes).toBe(0);
    await h.claim(2, 'beggar', 1);
    expect(h.at(1).votes).toBe(0);
    await h.context(3).kill(h.at(2));
    await h.context(3).announceLife(h.at(2));
    await h.claim(2, 'beggar', 1);
    expect(h.at(1).votes).toBe(1);
    expect(publicVoteBalance(h.state, h.at(2))).toBe(0);
    expect(h.info(1)).toEqual([{ type: 'alignmentPlayers', alignment: 'evil', players: [{ seat: 2 }] }]);
    expect(h.state.journal.entries.find(e => e.event.type === 'information.received')?.audience).toEqual({ kind: 'seat', seat: 1 });
    expect((await h.vote([{ votes: 1, useDeadVote: false }, no, no, no])).votes).toBe(1);
    expect(h.at(1).votes).toBe(0);
  });

  it('巫毒师开放死者投票且不消耗标记，只需一票', async () => {
    const h = session(['voudon', 'chef', 'imp', 'soldier'], []);
    day(h, 1);
    h.at(2).alive = false;
    h.at(2).votes = 0;
    expect(h.loop.getPublicDayPolicy(2).maxVotesPerNomination).toBe(0);
    await h.context(3).announceLife(h.at(2));
    expect(h.loop.getVoteThreshold()).toBe(1);
    expect(h.loop.getPublicDayPolicy(2).consumeDeadVote).toBe(false);
    expect(h.loop.getPublicDayPolicy(3).maxVotesPerNomination).toBe(0);
    expect(await h.vote([no, yes])).toMatchObject({ votes: 1, threshold: 1, result: 'passed' });
    expect(h.at(2).votes).toBe(0);
  });

  it('主教允许说书人重复提名且必须提名至少一个对立阵营的玩家', async () => {
    const h = session(['bishop', 'virgin', 'imp', 'towncrier'], []);
    day(h, 1);
    const deps = { bus: h.bus, policies: h.policies, gateway: createStubDecisionGateway(Array(8).fill(no)) };
    await expect(nominate(h.state, { nominator: 2, nominee: 3 }, deps)).rejects.toThrow();
    await nominate(h.state, { nominator: 0, nominee: 2 }, deps);
    await expect(h.loop.endDay()).rejects.toThrow();
    await nominate(h.state, { nominator: 0, nominee: 3 }, deps);
    expect(h.policies.canCloseNominations?.()).toBe(true);
  });

  it('女舍监交换座次后黑帮按新的相邻关系征求另一方意见', async () => {
    const h = session(['matron', 'gangster', 'chef', 'saint', 'imp'], [[3, 4], [], 'yes']);
    day(h, 1);
    await h.claim(1, 'matron');
    expect(h.state.players.map(p => p.seat)).toEqual([1, 2, 4, 3, 5]);
    await h.claim(2, 'gangster', 4);
    expect(h.state.players.find(p => p.seat === 4)?.alive).toBe(false);
    expect(h.state.players.find(p => p.seat === 3)?.alive).toBe(true);
  });

  it('法官强制通过时即使零票也立即处决', async () => {
    const h = session(['judge', 'chef', 'soldier', 'baron', 'imp', 'saint'], [...Array(6).fill(no), 'condemn']);
    day(h, 1);
    const { outcome } = await h.loop.nominate({ nominator: 2, nominee: 3 });
    expect(outcome).toMatchObject({ votes: 0, result: 'passed' });
    expect(h.at(3).alive).toBe(false);
    expect(h.state.dayState.executedToday).toBe(true);
  });

  it('屠夫追加提名沿用投票流程且没有第三轮', async () => {
    const h = session(['butcher', 'chef', 'soldier', 'baron', 'imp', 'saint'], [[3], ...Array(6).fill(yes)]);
    day(h, 1);
    h.state.dayState.pendingExecution = 2;
    await h.loop.execute();
    expect(h.at(2).alive).toBe(false);
    const nomination = h.state.dayState.acceptedNomination!;
    expect(nomination).toMatchObject({ nominator: 1, nominee: 3 });
    await h.loop.startVote(nomination.token);
    expect(h.at(3).alive).toBe(false);
    expect(h.state.dayState.executedToday).toBe(true);
    expect(h.state.dayState.acceptedNomination).toBeUndefined();
  });

  it('咖啡师令中毒者清醒到黄昏，期间不会受到新毒', async () => {
    const h = session(['barista', 'chef', 'poisoner', 'imp'], [[2], true]);
    const poison = () => h.context(3).update(d => { d.effects.create({ kind: 'poisoned', target: 2 }); });
    await poison();
    await h.act(1);
    await poison();
    expect(h.context(2).self.status.poisoned).toBe(false);
    day(h, 1);
    await h.bus.emit({ type: 'dusk' });
    expect(h.context(2).self.status.poisoned).toBe(true);
  });

  it('首夜授予重复能力不会让只能在后续夜晚攻击的小恶魔提前行动', async () => {
    const h = session(['barista', 'imp', 'baron', 'saint'], [[3], true]);
    await h.context(1).grantAbility!({ seat: 2, role: 'imp', currentNight: true });
    await h.night();
    expect(h.state.players.every(p => p.alive)).toBe(true);
    expect(h.context(1).history.attacks).toHaveLength(0);
  });

  it('学徒只在首次行动获得对应阵营能力，保留真实旅行者角色', async () => {
    const h = session(['apprentice', 'soldier', 'baron', 'imp'], ['soldier']);
    await h.act(1);
    h.state.dayNumber++;
    await h.act(1);
    expect(h.state.grantedAbilities).toMatchObject([{ seat: 1, role: 'soldier' }]);
    expect(h.at(1).role).toBe('apprentice');
  });

  it('流莺须获得同意才得到角色，接受拜访者和流莺一起承担死亡风险', async () => {
    const h = session(['harlot', 'chef', 'baron', 'imp'], [[2], 'no', [2], 'yes', true]);
    h.state.dayNumber = 1;
    await h.act(1);
    expect(h.info(1)).toEqual([{ type: 'tableNotice', text: '2 号拒绝了你的拜访。' }]);
    h.state.dayNumber++;
    await h.act(1);
    expect(h.info(1).at(-1)).toEqual({ type: 'playerRole', player: { seat: 2 }, role: 'chef' });
    expect(h.state.players.map(p => p.alive)).toEqual([false, false, true, true]);
  });

  it('集骨者暂时保留死者的能力，未令其复活', async () => {
    const h = session(['bonecollector', 'empath', 'baron', 'soldier'], [[2]]);
    day(h, 1);
    await h.context(3).kill(h.at(2));
    await h.context(3).announceLife(h.at(2));
    h.state.phase = 'night';
    await h.night();
    expect(h.info(2)).toEqual([{ type: 'evilNeighborCount', count: 1 }]);
    expect(h.at(2).alive).toBe(false);
  });

  it('叫花子在获得同意时得到临时能力，至下一黎明失去', async () => {
    const h = session(['jiaohuazi', 'chef', 'soldier', 'imp'], ['soldier', true]);
    day(h, 1);
    await h.claim(1, 'jiaohuazi', 2);
    expect(h.state.grantedAbilities).toMatchObject([{ seat: 1, role: 'soldier' }]);
    await h.bus.emit({ type: 'dawn' });
    expect(h.state.grantedAbilities).toHaveLength(0);
  });

  it('笑匠白天指定免除者，夜里另一个人改变角色但保留阵营', async () => {
    const h = session(['cacklejack', 'chef', 'soldier', 'imp', 'baron'], [[3], 'saint']);
    day(h, 1);
    await h.claim(1, 'cacklejack', 2);
    h.state.phase = 'night';
    await h.act(1);
    expect(h.at(2).role).toBe('chef');
    expect(h.at(3)).toMatchObject({ role: 'saint', alignment: 'good' });
    expect(h.info(3)).toEqual([{ type: 'identity', role: 'saint', alignment: 'good' }]);
  });

  it('侏儒的公开同伴被提名时可杀死提名者，投票仍会进行', async () => {
    const h = session(['gnome', 'chef', 'soldier', 'baron', 'imp'], [[2], [3], ...Array(5).fill(no)]);
    day(h, 1);
    await h.bus.emit({ type: 'dawn' });
    await h.loop.nominate({ nominator: 3, nominee: 2 });
    expect(h.at(3).alive).toBe(false);
    expect(h.state.dayState.nominations).toHaveLength(1);
  });
});

describe('传奇只通过全局能力生效', () => {
  it('摆渡人仅在说书人确认的最后一天归还投票标记，公开余额同步', async () => {
    const h = session(['chef', 'soldier', 'baron', 'imp'], [false, true], ['ferryman']);
    day(h, 1);
    await h.context(4).kill(h.at(1));
    await h.context(4).announceLife(h.at(1));
    await h.vote([yes, no, no, no]);
    await h.bus.emit({ type: 'dawn' });
    expect(h.at(1).votes).toBe(0);
    h.state.dayNumber++;
    await h.bus.emit({ type: 'dawn' });
    expect(h.at(1).votes).toBe(1);
    expect(publicVoteBalance(h.state, h.at(1))).toBe(1);
    expect(h.state.players).toHaveLength(4);
  });

  it('末日预言者限每人一次且死者与呼唤者同阵营', async () => {
    const h = session(['chef', 'soldier', 'saint', 'baron', 'imp'], [[2]], ['doomsayer']);
    day(h, 1);
    await h.claim(1, 'doomsayer');
    expect(h.at(2).alive).toBe(false);
    day(h, 2);
    await h.claim(1, 'doomsayer');
    expect(h.state.players.filter(p => !p.alive)).toHaveLength(1);
  });

  it('公爵夫人给恰好三名访客分别投递数字，其中只有一人得到错误数字', async () => {
    const incorrect = { type: 'tableNotice', text: '公爵夫人的三名访客中有 2 名邪恶玩家。' };
    const h = session(['chef', 'soldier', 'baron', 'saint'], [[3], incorrect], ['duchess']);
    day(h, 1);
    for (const seat of [1, 2, 3]) await h.claim(seat, 'duchess');
    h.state.phase = 'night';
    await h.night();
    expect(h.info(1)).toEqual([{ type: 'tableNotice', text: '公爵夫人的三名访客中有 1 名邪恶玩家。' }]);
    expect(h.info(2)).toEqual(h.info(1));
    expect(h.info(3)).toEqual([incorrect]);
    expect(h.info(4)).toEqual([]);
  });

  it('小提琴手全员决胜平票时立即判邪恶胜利', async () => {
    const h = session(['imp', 'chef', 'soldier', 'baron'], [true, [2], 1, 2, 1, 2], ['fiddler']);
    day(h, 1);
    await h.loop.endDay();
    expect(h.state.verdict).toMatchObject({ winner: 'evil', reason: '小提琴手决胜' });
  });

  it('玩具匠在只剩三名非旅行者且尚未跳过夜杀时强制恶魔放弃行动', async () => {
    const h = session(['imp', 'soldier', 'baron', 'beggar'], [], ['toymaker']);
    h.state.dayNumber = 1;
    await h.night();
    expect(h.state.players.every(p => p.alive)).toBe(true);
    expect(h.context(1).gameFlags.get('toymaker')).toBe(true);
  });

  it('圣洁之魂阻止第二名额外邪恶玩家，之前转善可以释放名额', async () => {
    const h = session(['imp', 'baron', 'soldier', 'chef', 'saint'], [], ['spiritofivory']);
    await h.context(1).changeAlignment(h.at(3), 'evil');
    await h.context(1).changeAlignment(h.at(4), 'evil');
    expect([h.at(3).alignment, h.at(4).alignment]).toEqual(['evil', 'good']);
    await h.context(1).changeAlignment(h.at(3), 'good');
    await h.context(1).changeAlignment(h.at(4), 'evil');
    expect(h.at(4).alignment).toBe('evil');
  });

  it('骗人精只让一个善良信息角色收到一次错误信息', async () => {
    const h = session(['empath', 'soldier', 'baron', 'imp'], [true, { type: 'evilNeighborCount', count: 0 }], ['fibbin']);
    await h.act(1);
    h.state.dayNumber++;
    await h.act(1);
    expect(h.info(1)).toEqual([{ type: 'evilNeighborCount', count: 0 }, { type: 'evilNeighborCount', count: 1 }]);
  });

  it('赦令承旨允许官员选择自己', async () => {
    const h = session(['bureaucrat', 'soldier', 'baron', 'imp'], [[1]], ['shelingchengzhi']);
    await h.act(1);
    day(h, 1);
    expect((await h.vote([yes, no, no, no])).votes).toBe(3);
  });

  it('革命者相邻同阵营的两人仅一人能在已提交的信息中异常登记一次', async () => {
    const h = session(['empath', 'soldier', 'baron', 'imp'],
      [[1], [2], 'baron', 'evil', { type: 'evilNeighborCount', count: 2 }], ['revolutionary']);
    await h.night();
    expect(h.info(1)).toEqual([{ type: 'evilNeighborCount', count: 2 }]);
    await h.context(3).changeAlignment(h.at(2), 'evil');
    expect(h.at(2).alignment).toBe('good');
    h.state.dayNumber++;
    await h.act(1);
    expect(h.info(1).at(-1)).toEqual({ type: 'evilNeighborCount', count: 1 });
  });

  it('天使允许说书人指定导致新手死亡的责任人，限制其当日投票', async () => {
    const h = session(['saint', 'soldier', 'baron', 'imp'], [[2], [3]], ['angel']);
    await h.night();
    day(h, 1);
    await h.context(3).kill(h.at(2));
    expect(h.policies.actual(3).maxVotesPerNomination).toBe(0);
    day(h, 2);
    expect(h.policies.actual(3).maxVotesPerNomination).toBe(1);
  });

  it('麒麟的条件与礼物仅说书人与指定玩家可见', async () => {
    const h = session(['saint', 'soldier', 'baron', 'imp'], ['幸运条件甲', [2], '幸运信息乙'], ['qilin']);
    await h.night();
    day(h, 1);
    await h.bus.emit({ type: 'dawn' });
    expect(h.info(2)).toEqual([{ type: 'tableNotice', text: '幸运信息乙' }]);
    const publicHistory = JSON.stringify(h.state.journal.entries.filter(e => e.audience.kind === 'public'));
    expect(publicHistory).not.toContain('幸运条件甲');
    expect(publicHistory).not.toContain('幸运信息乙');
  });
});
