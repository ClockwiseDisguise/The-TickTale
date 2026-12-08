import { describe, expect, it } from 'vitest';
import {
  createDayBus, declarationCanInterrupt, declarationQuota, declarationStages, evaluateWinCondition,
  projectKnownDayAbilities, resolveDayDeclaration, submitPublicClaim,
  type CharacterPlugin, type EffectId, type JournalEntry, type NightContext, type Player, type PublicClaim, type WinCheckTrigger,
} from '@ticktale/core';
import { createStubDecisionGateway } from '@ticktale/core/testing';
import { createTestHost } from '../../core/test/production-test-host.js';
import { testPlayer, testState } from '../../core/test/night-test-kit.js';
import { createCharacterRegistry } from '../src/registry.js';
import { alsaahir } from '../src/townsfolk/alsaahir.js';
import { philosopher } from '../src/townsfolk/philosopher.js';
import { drunk } from '../src/outsiders/drunk.js';

type Guess = { seat: number; team: 'minion' | 'demon' };
const correct: readonly Guess[] = [{ seat: 2, team: 'demon' }, { seat: 3, team: 'minion' }];

function harness(extra: readonly CharacterPlugin[] = [], ownerRole = 'alsaahir', answers: unknown[] = []) {
  const registry = createCharacterRegistry([
    alsaahir, { id: 'imp', team: 'demon', hooks: {} }, { id: 'baron', team: 'minion', hooks: {} },
    { id: 'villager', team: 'townsfolk', hooks: {} }, ...extra,
  ]);
  const state = testState('day', 1, [
    testPlayer(1, { role: ownerRole }), testPlayer(2, { role: 'imp', alignment: 'evil' }),
    testPlayer(3, { role: 'baron', alignment: 'evil' }), testPlayer(4, { role: 'villager' }),
    testPlayer(5, { role: 'villager' }), testPlayer(6, { role: 'villager' }),
  ]);
  const host = createTestHost(state, registry, createStubDecisionGateway(answers, { autoConfirm: true }));
  const player = (seat: number): Player => state.players.find(value => value.seat === seat)!;
  const ctx = (seat = 1) => host.factory.buildContext(player(seat));
  const bus = createDayBus(state, { registry, buildContext: value => host.factory.buildContext(value), buildGrantedContext: grant => host.factory.buildGrantedContext!(grant) });
  const claim = (guesses: readonly Guess[] = correct, speaker = 1) => submitPublicClaim(state, {
    player: speaker, claim: { type: 'teamGuess', guesses: guesses.map(guess => ({ target: { seat: guess.seat, alive: player(guess.seat).alive }, team: guess.team })) },
  }, { bus, registry });
  const verdict = async (trigger: WinCheckTrigger = 'publicClaim') =>
    (await evaluateWinCondition(state, { registry, buildContext: value => host.factory.buildContext(value), buildGrantedContext: grant => host.factory.buildGrantedContext!(grant) }, { trigger, base: null })).verdict;
  const afflict = async (kind: 'drunk' | 'poisoned', seat = 1) => {
    let id!: EffectId;
    await ctx(2).update(draft => { id = draft.effects.create({ target: seat, kind }); });
    return () => ctx(2).update(draft => draft.effects.end(id));
  };
  const nextDay = async () => { state.dayNumber++; await bus.emit({ type: 'dawn' }); };
  const status = () => alsaahir.dayAbilities!.actual!(ctx(), 'alsaahir');
  return { ...host, state, registry, player, ctx, bus, claim, verdict, afflict, nextDay, status };
}

describe('Alsaahir 当前角色类型猜测', () => {
  it('完整猜中当前全部爪牙和恶魔时提交独立善良胜利', async () => {
    const h = harness();
    h.player(1).alignment = 'evil';
    await h.claim();
    expect(await h.verdict()).toEqual({ winner: 'good', reason: 'alsaahir-correct-guess' });
  });

  it('包含死亡及善良爪牙恶魔，忽略邪恶镇民的阵营', async () => {
    const h = harness();
    h.player(2).alignment = 'good'; h.player(3).alignment = 'good';
    h.player(4).role = 'imp'; h.player(5).alignment = 'evil';
    await h.ctx(6).kill(h.player(3)); await h.ctx(6).kill(h.player(4));
    await h.claim([...correct, { seat: 4, team: 'demon' }]);
    expect(await h.verdict()).toEqual({ winner: 'good', reason: 'alsaahir-correct-guess' });
  });

  it.each([
    { guesses: [{ seat: 2, team: 'demon' }] },
    { guesses: [{ seat: 3, team: 'minion' }] },
    { guesses: [{ seat: 2, team: 'minion' }, { seat: 3, team: 'demon' }] },
    { guesses: [...correct, { seat: 4, team: 'minion' }] },
  ] satisfies { guesses: readonly Guess[] }[])('遗漏、多报或猜错类型均不会获胜：$guesses', async ({ guesses }) => {
    const h = harness();
    await h.claim(guesses);
    expect(await h.verdict()).toBeNull();
  });

  it('不包含已死亡的爪牙仍然猜错', async () => {
    const h = harness(); await h.ctx(6).kill(h.player(3));
    await h.claim([{ seat: 2, team: 'demon' }]);
    expect(await h.verdict()).toBeNull();
  });

  it('按声明时当前角色计算，不保存开局队伍', async () => {
    const h = harness();
    await h.ctx(6).changeRole(h.player(3), 'imp');
    await h.ctx(6).changeRole(h.player(4), 'baron');
    await h.claim([{ seat: 2, team: 'demon' }, { seat: 3, team: 'demon' }, { seat: 4, team: 'minion' }]);
    expect(await h.verdict()).toMatchObject({ winner: 'good' });
  });

  it('读取所有玩家包括死者的 team 登记面及 teamGuess 目的，不从角色名或阵营反推', async () => {
    const masquerade: CharacterPlugin = { id: 'masquerade', team: 'outsider', hooks: {
      onIdentityRegistration: (_ctx, event) => event.reading === 'team' && event.query?.purpose === 'teamGuess'
        ? { ...event.truth, role: 'villager', team: 'demon', alignment: 'good' } : event.truth,
    } };
    const hidden: CharacterPlugin = { id: 'hidden', team: 'minion', hooks: {
      onIdentityRegistration: (_ctx, event) => event.reading === 'team' && event.query?.purpose === 'teamGuess'
        ? { ...event.truth, role: 'imp', team: 'townsfolk', alignment: 'evil' } : event.truth,
    } };
    const h = harness([masquerade, hidden]); h.player(3).role = 'hidden'; h.player(4).role = 'masquerade';
    await h.ctx(6).kill(h.player(4));
    await h.claim([{ seat: 2, team: 'demon' }, { seat: 4, team: 'demon' }]);
    expect(await h.verdict()).toMatchObject({ winner: 'good' });
  });

  it('失败猜测只公开原声明，不公开正确 roster 或错误位置', async () => {
    const h = harness(); await h.claim([{ seat: 4, team: 'demon' }]);
    expect(await h.verdict()).toBeNull();
    expect(h.state.journal.entries.filter(entry => entry.audience.kind === 'public').map(entry => entry.event)).toEqual([
      { type: 'public.claim', seat: 1, claim: { type: 'teamGuess', guesses: [{ target: { seat: 4 }, team: 'demon' }] } },
    ]);
    expect(h.state.journal.entries.some(entry => entry.event.type === 'information.received')).toBe(false);
  });
});

describe('Alsaahir 每日使用和有效能力', () => {
  it('同日失败后不得重新猜测，次日恢复一次机会', async () => {
    const h = harness();
    expect(h.status()).toEqual({ eligible: true, remaining: 1 });
    await h.claim([{ seat: 4, team: 'demon' }]); await h.claim();
    expect(h.status()).toEqual({ eligible: false, remaining: 0 });
    expect(await h.verdict()).toBeNull();
    await h.nextDay(); expect(h.status()).toEqual({ eligible: true, remaining: 1 });
    await h.claim(); expect(await h.verdict()).toMatchObject({ winner: 'good' });
  });

  it.each(['drunk', 'poisoned'] as const)('%s时猜中也消耗当日机会，恢复不会补发胜利', async kind => {
    const h = harness(); const recover = await h.afflict(kind);
    await h.claim(); expect(await h.verdict()).toBeNull();
    await recover(); expect(await h.verdict()).toBeNull();
    await h.claim(); expect(await h.verdict()).toBeNull();
    await h.nextDay(); await h.claim(); expect(await h.verdict()).toMatchObject({ winner: 'good' });
  });

  it('只处理本人的团队声明，其他玩家可以假猜而不触发胜利', async () => {
    const h = harness(); await h.claim(correct, 4);
    expect(await h.verdict()).toBeNull();
    expect(h.status()).toEqual({ eligible: true, remaining: 1 });
    await submitPublicClaim(h.state, { player: 1, claim: { type: 'statement', text: '我是 Alsaahir' } }, { bus: h.bus, registry: h.registry });
    expect(h.status()).toEqual({ eligible: true, remaining: 1 });
    await h.claim(); expect(await h.verdict()).toMatchObject({ winner: 'good' });
  });

  it('死亡及仍有保留能力的死者不能触发', async () => {
    const h = harness(); await h.ctx(2).retainAbility(h.player(1), ['townsfolk']); await h.ctx(2).kill(h.player(1));
    expect(h.ctx().ability.active).toBe(true);
    await h.bus.emit({ type: 'publicClaim', player: h.player(1), claim: { type: 'teamGuess', guesses: correct.map(g => ({ target: h.player(g.seat), team: g.team })) } });
    expect(await h.verdict()).toBeNull();
    expect(h.status()?.eligible).toBe(false);
  });

  it('不在白天及不活跃的真实能力不能触发', async () => {
    for (const blocked of ['night', 'inactive'] as const) {
      const h = harness();
      if (blocked === 'night') h.state.phase = 'night';
      const ctx = h.ctx();
      await alsaahir.hooks.onPublicClaim!({ ...ctx, ...(blocked === 'inactive' ? { ability: { ...ctx.ability, active: false } } : {}) }, {
        player: h.player(1), claim: { type: 'teamGuess', guesses: correct.map(g => ({ target: h.player(g.seat), team: g.team })) },
      });
      expect(await h.verdict()).toBeNull();
    }
  });

  it('成功时冻结资格，随后醉毒或目标换角不能撤销同次声明的胜利', async () => {
    const h = harness(); await h.claim(); await h.afflict('poisoned');
    await h.ctx(6).changeRole(h.player(2), 'villager');
    expect(await h.verdict()).toEqual({ winner: 'good', reason: 'alsaahir-correct-guess' });
  });

  it('成功只绑定当天该次声明，不响应其他检查或后续公开声明', async () => {
    const h = harness(); await h.claim();
    for (const trigger of ['execution', 'death', 'dawn', 'dusk', 'ability'] as const) expect(await h.verdict(trigger)).toBeNull();
    await h.claim(correct, 4); expect(await h.verdict()).toBeNull();
    await h.nextDay(); expect(await h.verdict()).toBeNull();
  });

  it.each(['revival', 'roleChange'] as const)('%s不继承旧胜利，也不会重置当天公开猜测次数', async lifecycle => {
    const h = harness(); await h.claim();
    if (lifecycle === 'revival') { await h.ctx(6).kill(h.player(1)); await h.ctx(6).revive(h.player(1)); }
    else { await h.ctx(6).changeRole(h.player(1), 'villager'); await h.ctx(6).changeRole(h.player(1), 'alsaahir'); }
    expect(await h.verdict()).toBeNull();
    expect(h.status()).toEqual({ eligible: false, remaining: 0 });
    await h.claim(); expect(await h.verdict()).toBeNull();
    await h.nextDay(); await h.claim(); expect(await h.verdict()).toMatchObject({ winner: 'good' });
  });

  it('真实借用能力能获胜，模拟能力只消耗模拟状态而不能产生胜利', async () => {
    for (const mode of ['grant', 'simulate'] as const) {
      const h = harness([], 'villager');
      const ctx = mode === 'grant'
        ? h.factory.buildGrantedContext!(await h.ctx().grantAbility!({ role: 'alsaahir', statePath: ['borrowedAbility'] }))
        : h.ctx().simulate('alsaahir', ['borrowedAbility']);
      await alsaahir.hooks.onPublicClaim!(ctx, { player: h.player(1), claim: { type: 'teamGuess', guesses: correct.map(g => ({ target: h.player(g.seat), team: g.team })) } });
      expect(alsaahir.dayAbilities!.actual!(ctx, 'alsaahir')).toEqual({ eligible: false, remaining: 0 });
      expect(await alsaahir.hooks.winClaim!(ctx, { trigger: 'publicClaim', current: null })).toEqual(mode === 'grant' ? { winner: 'good', reason: 'alsaahir-correct-guess' } : null);
      expect(h.pluginStates.get(1)?.alsaahir).toBeUndefined();
    }
  });

  it('哲学家实际获得 Alsaahir 后经生产总线和独立胜利聚合获胜', async () => {
    const h = harness([philosopher], 'philosopher', ['alsaahir']);
    h.state.phase = 'night';
    await philosopher.hooks.onFirstNight!(Object.assign(h.ctx(), { nightNumber: 1 }) as NightContext);
    h.state.phase = 'day'; await h.claim();
    expect(h.player(1).role).toBe('philosopher');
    expect(await h.verdict()).toEqual({ winner: 'good', reason: 'alsaahir-correct-guess' });
    const grant = h.state.grantedAbilities!.find(item => item.role === 'alsaahir')!;
    expect(alsaahir.dayAbilities!.actual!(h.factory.buildGrantedContext!(grant), 'alsaahir')).toEqual({ eligible: false, remaining: 0 });
  });

  it('酒鬼伪装 Alsaahir 接收真实公开声明并消耗模拟机会，不能获胜', async () => {
    const h = harness([drunk], 'drunk', ['alsaahir']);
    h.state.phase = 'night';
    expect(await drunk.hooks.onSetup!(h.ctx())).toEqual({ role: 'alsaahir', alignment: 'good' });
    await drunk.hooks.onFirstNight!(Object.assign(h.ctx(), { nightNumber: 1 }) as NightContext);
    h.state.phase = 'day'; await h.claim();
    expect(h.player(1).role).toBe('drunk');
    expect(await h.verdict()).toBeNull();
    expect(drunk.dayAbilities!.actual!(h.ctx(), 'alsaahir')).toEqual({ eligible: false, remaining: 0 });
  });
});

describe('Alsaahir 通用公开声明策略', () => {
  it('任何角色在正常白天阶段可作一次完整猜测，允许辩论打断', () => {
    const h = harness(); const claim: PublicClaim = { type: 'teamGuess', guesses: [] };
    const policy = resolveDayDeclaration(h.registry, claim);
    expect(policy.id).toBe('alsaahir');
    expect(declarationStages(policy)).toEqual(['chat', 'nominations', 'debate']);
    expect(declarationCanInterrupt(policy, 'debate')).toBe(true);
    expect(declarationCanInterrupt(policy, 'vote')).toBe(false);
    expect(declarationQuota(policy, claim)).toEqual({ key: 'teamGuess', limit: 1, units: 1 });
  });

  it.each([
    { guesses: [] },
    { guesses: [{ target: { seat: 2, alive: true }, team: 'demon' }, { target: { seat: 2, alive: true }, team: 'minion' }] },
    { guesses: [{ target: { seat: 99, alive: true }, team: 'demon' }] },
    { guesses: [{ target: { seat: 2.5, alive: true }, team: 'demon' }] },
    { guesses: [{ target: { seat: 2, alive: true }, team: 'townsfolk' }] },
    { guesses: [{ target: { seat: 2, alive: 'true' }, team: 'demon' }] },
  ])('拒绝无效结构或重复目标，不落公开记录：$guesses', async ({ guesses }) => {
    const h = harness();
    await expect(submitPublicClaim(h.state, { player: 4, claim: { type: 'teamGuess', guesses } as PublicClaim }, { bus: h.bus, registry: h.registry })).rejects.toThrow();
    expect(h.state.journal.entries).toEqual([]);
  });

  it('假猜与真猜公开受理一致，入参不核对真实身份或当前存亡', async () => {
    const h = harness([], 'villager');
    await h.claim([{ seat: 4, team: 'demon' }]);
    expect(await h.verdict()).toBeNull();
    expect(h.state.journal.entries.filter(entry => entry.event.type === 'public.claim')).toHaveLength(1);
  });

  it('认知投影按当天公开猜测计数，角色切换和复活不暴露或重置次数', () => {
    const h = harness();
    const entries: JournalEntry[] = [
      { id: 'guess', seq: 1, day: 1, phase: 'day', audience: { kind: 'public' }, category: 'publicAction', event: { type: 'public.claim', seat: 1, claim: { type: 'teamGuess', guesses: [{ target: { seat: 2 }, team: 'demon' }] } } },
      { id: 'revived', seq: 2, day: 1, phase: 'day', audience: { kind: 'public' }, category: 'state', event: { type: 'life.announced', seat: 1, alive: true } },
    ];
    const view = { seat: 1, role: 'alsaahir', entries, day: 1, publiclyAlive: true };
    expect(projectKnownDayAbilities(h.registry, view).abilities).toMatchObject([{ role: 'alsaahir', remaining: 0, usedToday: true }]);
    expect(projectKnownDayAbilities(h.registry, { ...view, day: 2 }).abilities).toMatchObject([{ role: 'alsaahir', remaining: 1, usedToday: false }]);
  });
});
