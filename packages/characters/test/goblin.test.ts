import { describe, expect, it } from 'vitest';
import {
  createDayBus, createGameLoop, declarationCanInterrupt, declarationQuota, declarationStages,
  evaluateWinCondition, recordGameEvent, resolveDayDeclaration, submitPublicClaim,
  type CharacterPlugin, type PublicClaim, type WinCheckTrigger,
} from '@ticktale/core';
import { acceptNomination, voteAcceptedNomination } from '../../core/src/day/nomination.js';
import { executeSeat } from '../../core/src/day/execution.js';
import { createStubDecisionGateway } from '@ticktale/core/testing';
import { createTestHost } from '../../core/test/production-test-host.js';
import { testPlayer, testState } from '../../core/test/night-test-kit.js';
import { renderJournalEntry } from '../src/journal-text.js';
import { createCharacterRegistry } from '../src/registry.js';
import { baron } from '../src/minions/baron.js';
import { goblin } from '../src/minions/goblin.js';
import { minstrel } from '../src/townsfolk/minstrel.js';
import { createSeatHelpers } from './effect-fixture.js';

function harness(extra: readonly CharacterPlugin[] = [], ownerRole = 'goblin') {
  const registry = createCharacterRegistry([
    goblin, { id: 'imp', team: 'demon', hooks: {} },
    { id: 'villager', team: 'townsfolk', hooks: {} }, ...extra,
  ]);
  const state = testState('day', 1, [
    testPlayer(1, { role: ownerRole, alignment: 'evil' }),
    testPlayer(2, { role: 'imp', alignment: 'evil' }),
    testPlayer(3, { role: 'villager' }), testPlayer(4, { role: 'villager' }),
  ]);
  const host = createTestHost(state, registry, createStubDecisionGateway(Array.from({ length: 40 }, () => 'inFavor'), { autoConfirm: true }));
  const { player, ctx, afflict } = createSeatHelpers(state, host.factory, 2);
  const bus = createDayBus(state, { registry, buildContext: value => host.factory.buildContext(value) });
  const finishNomination = async () => {
    if (state.dayState.acceptedNomination) await voteAcceptedNomination(state, state.dayState.acceptedNomination.token, { bus, gateway: host.gateway });
  };
  const nominate = async (nominee = 1, nominator = 3) => {
    await finishNomination();
    return acceptNomination(state, { nominator, nominee }, { bus, gateway: host.gateway });
  };
  const claim = (seat = 1, claim: PublicClaim = { type: 'custom', tag: 'goblin' }) =>
    submitPublicClaim(state, { player: seat, claim }, { bus, registry });
  const execute = async (seat = 1) => {
    await finishNomination();
    return executeSeat(state, seat, { bus, deathResolver: host.deathResolver });
  };
  const verdict = async (trigger: WinCheckTrigger = 'execution') =>
    (await evaluateWinCondition(state, { registry, buildContext: value => host.factory.buildContext(value) }, { trigger, base: null })).verdict;
  return { ...host, state, registry, player, ctx, bus, nominate, claim, execute, verdict, afflict };
}

describe('哥布林的提名声明和处决胜利', () => {
  it('当天已经声明的哥布林在入夜后被处决仍不触发当天白天胜利', async () => {
    const h=harness();
    await h.nominate();await h.claim();
    h.state.phase='night';
    await h.execute();
    expect(await h.verdict()).toBeNull();
  });
  it.each(['evil', 'good'] as const)('正式声明后实际处决死亡，%s哥布林让自身真实阵营获胜', async alignment => {
    const h = harness();
    h.player(1).alignment = alignment;
    await h.nominate(1, 4);
    await h.claim();
    expect(await h.execute()).toMatchObject({ seat: 1, died: true });
    expect(await h.verdict()).toEqual({ winner: alignment, reason: 'goblin-executed' });
  });

  it.each([
    ['只剩哥布林和两名善良玩家', 'baron', false, { winner: 'good', reason: 'all-demons-dead' }],
    ['另有存活爪牙', 'baron', true, { winner: 'good', reason: 'all-demons-dead' }],
    ['另有存活恶魔', 'imp', true, { winner: 'evil', reason: 'goblin-executed' }],
  ] as const)('照看小怪宝的哥布林宣称后被处决（%s）', async (_, role, alive, expected) => {
    const h = harness([baron]);
    h.player(2).role = role;
    h.player(2).alive = alive;
    h.ctx().setDemonHolder(1);
    const loop = createGameLoop({ ...h, contexts: h.factory });
    await h.nominate();
    await h.claim();
    await loop.startVote(h.state.dayState.acceptedNomination!.token);
    expect((await loop.endDay()).verdict).toEqual(expected);
  });

  it('自提名声明仍触发，后续他人的提名不会抹掉已公开的风险', async () => {
    const h = harness();
    await h.nominate(1, 1);
    await h.claim();
    await h.nominate(4, 3);
    await h.execute();
    expect(await h.verdict()).toEqual({ winner: 'evil', reason: 'goblin-executed' });
  });

  it('处决受到保护而没有死亡时仍获胜', async () => {
    const protector: CharacterPlugin = { id: 'protector', team: 'townsfolk', hooks: {
      passive: { deathImmunity: (_ctx, intent) => intent.target.seat === 1 },
    } };
    const h = harness([protector]);
    h.player(4).role = 'protector';
    await h.nominate(); await h.claim();
    expect(await h.execute()).toMatchObject({ seat: 1, died: false });
    expect(await h.verdict()).toEqual({ winner: 'evil', reason: 'goblin-executed' });
  });

  it('被提名但未声明不获胜', async () => {
    const h = harness();
    await h.nominate(); await h.execute();
    expect(await h.verdict()).toBeNull();
  });

  it('他人的声明以及其他自定义声明不冒充本人哥布林声明', async () => {
    const h = harness();
    await h.nominate(4);
    await h.claim(4);
    await h.nominate(1, 4);
    await h.claim(1, { type: 'custom', tag: 'gossip', text: '我是哥布林' });
    await h.execute();
    expect(await h.verdict()).toBeNull();
  });

  it('未被提名的原始声明钩子不会激活胜利', async () => {
    const h = harness();
    await goblin.hooks.onPublicClaim?.(h.ctx(), { player: h.player(1), claim: { type: 'custom', tag: 'goblin' } });
    await h.nominate(); await h.execute();
    expect(await h.verdict()).toBeNull();
  });

  it('今天的声明不会触发次日处决，次日重新声明可以触发', async () => {
    for (const declareAgain of [false, true]) {
      const h = harness();
      await h.nominate(); await h.claim();
      h.state.dayNumber = 2;
      h.state.dayState = { nominations: [], pendingExecution: null, executedToday: false, dayEnded: false };
      await h.nominate();
      if (declareAgain) await h.claim();
      await h.execute();
      expect(await h.verdict()).toEqual(declareAgain ? { winner: 'evil', reason: 'goblin-executed' } : null);
    }
  });

  it('同日重新被提名时必须为新提名重新声明', async () => {
    const h = harness();
    await h.nominate(); await h.claim();
    // 通用提名限制由宿主负责；插件仍不能把上一次提名的声明继承给新提名。
    await h.bus.emit({ type: 'nomination', nominator: h.player(4), nominee: h.player(1) });
    await h.execute();
    expect(await h.verdict()).toBeNull();
  });

  it.each(['drunk', 'poisoned'] as const)('声明时%s但处决前恢复，仍能触发胜利', async kind => {
    const h = harness();
    const recover = await h.afflict(1, kind);
    await h.nominate(); await h.claim();
    await recover(); await h.execute();
    expect(await h.verdict()).toEqual({ winner: 'evil', reason: 'goblin-executed' });
  });

  it.each(['drunk', 'poisoned'] as const)('有效声明后处决时%s，恢复也不追补已错过的胜利', async kind => {
    const h = harness();
    await h.nominate(); await h.claim();
    const recover = await h.afflict(1, kind);
    await h.execute();
    expect(await h.verdict()).toBeNull();
    await recover();
    expect(await h.verdict()).toBeNull();
  });

  it('按处决时真实阵营获胜，不采用声明时阵营', async () => {
    const h = harness();
    await h.nominate(); await h.claim();
    await h.ctx(2).changeAlignment(h.player(1), 'good');
    await h.execute();
    expect(await h.verdict()).toEqual({ winner: 'good', reason: 'goblin-executed' });
  });

  it('普通死亡不会胜利，尸体失去能力后再处决也不会胜利', async () => {
    const h = harness();
    await h.nominate(); await h.claim();
    await h.ctx(2).kill(h.player(1));
    expect(await h.verdict('death')).toBeNull();
    await h.execute();
    expect(await h.verdict()).toBeNull();
  });

  it('声明后更换角色再换回，不继承旧能力实例的声明', async () => {
    const h = harness();
    await h.nominate(); await h.claim();
    await h.ctx(2).changeRole(h.player(1), 'villager');
    await h.ctx(2).changeRole(h.player(1), 'goblin');
    await h.execute();
    expect(await h.verdict()).toBeNull();
  });

  it('复活后不继承死亡前的声明，重新提名声明则可以获胜', async () => {
    for (const declareAgain of [false, true]) {
      const h = harness();
      await h.nominate(); await h.claim();
      await h.ctx(2).kill(h.player(1));
      await h.ctx(2).revive(h.player(1));
      if (declareAgain) {
        h.state.dayNumber = 2;
        h.state.dayState = { nominations: [], pendingExecution: null, executedToday: false, dayEnded: false };
        await h.nominate(); await h.claim();
      }
      await h.execute();
      expect(await h.verdict()).toEqual(declareAgain ? { winner: 'evil', reason: 'goblin-executed' } : null);
    }
  });

  it('胜利只响应本次处决，不污染其他触发点、未来日期和后续处决', async () => {
    const h = harness();
    await h.nominate(); await h.claim(); await h.execute();
    expect(await h.verdict()).toEqual({ winner: 'evil', reason: 'goblin-executed' });
    for (const trigger of ['death', 'publicClaim', 'dawn', 'dusk', 'ability'] as const) expect(await h.verdict(trigger)).toBeNull();
    h.state.dayNumber = 2;
    expect(await h.verdict()).toBeNull();
    h.state.dayNumber = 1;
    await h.execute(4);
    expect(await h.verdict()).toBeNull();
  });

  it('亡骨魔保留能力的死者可以被提名并公开声明，处决尸体仍获胜', async () => {
    const h = harness();
    await h.ctx(2).retainAbility(h.player(1), ['minion']);
    await h.ctx(2).kill(h.player(1));
    expect(h.ctx().ability.active).toBe(true);
    await h.nominate(); await h.claim();
    expect(await h.execute()).toMatchObject({ seat: 1, died: false });
    expect(await h.verdict()).toEqual({ winner: 'evil', reason: 'goblin-executed' });
  });

  it('保留能力来源醉毒时胜利暂停，来源处决前恢复则生效', async () => {
    for (const restore of [false, true]) {
      const h = harness();
      await h.ctx(2).retainAbility(h.player(1), ['minion']);
      await h.ctx(2).kill(h.player(1));
      const recover = await h.afflict(2);
      await h.nominate(); await h.claim();
      if (restore) await recover();
      await h.execute();
      expect(await h.verdict()).toEqual(restore ? { winner: 'evil', reason: 'goblin-executed' } : null);
    }
  });

  it('活哥布林处决死亡时的胜利不被死亡后失效的保留能力覆盖', async () => {
    const h = harness();
    await h.ctx(2).retainAbility(h.player(1), ['minion']);
    await h.afflict(2);
    await h.nominate(); await h.claim(); await h.execute();
    // 处决前仍是活人的有效能力；处决之后的保留来源失效不撤销这次胜利。
    expect(h.ctx().ability.active).toBe(false);
    expect(await h.verdict()).toEqual({ winner: 'evil', reason: 'goblin-executed' });
  });

  it.each(['healthy', 'drunk', 'poisoned'] as const)('处决时%s的哥布林，在吟游诗人随后施醉后仍按处决时状态结算', async before => {
    const h = harness([minstrel]);
    h.player(4).role = 'minstrel';
    if (before !== 'healthy') await h.afflict(1, before);
    await h.nominate(); await h.claim();
    expect(await h.execute()).toMatchObject({ seat: 1, died: true });
    expect(h.ctx().self.status.drunk).toBe(true);
    expect(await h.verdict()).toEqual(before === 'healthy' ? { winner: 'evil', reason: 'goblin-executed' } : null);
  });

  it('模拟哥布林不会通过处决死亡钩子赢得真实游戏', async () => {
    const h = harness();
    await h.nominate(); await h.claim();
    await goblin.hooks.onDeath?.(h.ctx().simulate('goblin', ['simulation']), {
      player: h.player(1), phase: 'day', tags: ['execution'], sourceSeat: null,
    });
    await h.afflict(); await h.execute();
    expect(await h.verdict()).toBeNull();
  });
});

describe('哥布林声明使用通用公开策略', () => {
  it('只允许当前被提名者在辩论中声明，不允许投票中打断，也不设一次限制', () => {
    const h = harness();
    const claim: PublicClaim = { type: 'custom', tag: 'goblin' };
    const policy = resolveDayDeclaration(h.registry, claim);
    expect(policy.id).toBe('goblin');
    expect(declarationStages(policy)).toEqual(['debate']);
    expect(declarationCanInterrupt(policy, 'debate')).toBe(true);
    expect(declarationCanInterrupt(policy, 'vote')).toBe(false);
    expect(declarationQuota(policy, claim).limit).toBeGreaterThan(1);
    expect(policy).toMatchObject({ nomination: 'nominee', allowDead: true });
  });

  it('非哥布林玩家假宣称与真哥布林走相同公开记录，假声明不触发胜利', async () => {
    const h = harness([], 'villager');
    await h.nominate(); await h.claim();
    expect(h.state.journal.entries.filter(entry => entry.event.type === 'public.claim').map(entry => entry.event)).toEqual([
      { type: 'public.claim', seat: 1, claim: { type: 'custom', tag: 'goblin' } },
    ]);
    await h.execute();
    expect(await h.verdict()).toBeNull();
  });

  it('公开受理拒绝提名前、他人被提名时和投票已经开始后的哥布林声明', async () => {
    const h = harness();
    await expect(h.claim()).rejects.toThrow('current nomination nominee before voting');
    await h.nominate(4);
    await expect(h.claim()).rejects.toThrow('current nomination nominee before voting');
    await h.nominate(1, 4);
    await expect(h.claim()).resolves.toBeUndefined();
    h.state.dayState.acceptedNomination = { ...h.state.dayState.acceptedNomination!, votingStarted: true };
    await expect(h.claim()).rejects.toThrow('current nomination nominee before voting');
    expect(h.state.journal.entries.filter(entry => entry.event.type === 'public.claim')).toHaveLength(1);
  });
});

it.each([undefined, '随附文字不能撤回已经提交的技能声明'])('renders the explicit public Goblin declaration unambiguously: %s', text => {
  const state = testState('day', 1);
  recordGameEvent(state, {
    audience: { kind: 'public' },
    event: { type: 'public.claim', seat: 2, claim: { type: 'custom', tag: 'goblin', ...(text === undefined ? {} : { text }) } },
  });
  expect(renderJournalEntry(state.journal.entries[0]!)).toContain('公开宣称自己是哥布林');
});
