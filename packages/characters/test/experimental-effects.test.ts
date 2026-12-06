import { describe, expect, it } from 'vitest';
import { createDayBus, evaluateWinCondition, journalEntriesFor, nominate, runNight, settleExecution, type CharacterPlugin, type EffectId, type Player } from '@ticktale/core';
import { createStubDecisionGateway } from '@ticktale/core/testing';
import { createTestHost } from '../../core/test/production-test-host.js';
import { testPlayer, testState } from '../../core/test/night-test-kit.js';
import { createCharacterRegistry } from '../src/registry.js';
import { acrobat } from '../src/townsfolk/acrobat.js';
import { farmer } from '../src/townsfolk/farmer.js';
import { fearmonger } from '../src/minions/fearmonger.js';
import { xaan } from '../src/minions/xaan.js';
import { ojo } from '../src/demons/ojo.js';
import { goon } from '../src/outsiders/goon.js';
import { spy } from '../src/minions/spy.js';
import { soldier } from '../src/townsfolk/soldier.js';

function harness(roles: readonly string[], answers: readonly unknown[] = [], extra: readonly CharacterPlugin[] = [], initialOutsiderCount = 0) {
  const registry = createCharacterRegistry([acrobat, farmer, fearmonger, xaan, ojo, soldier, ...extra,
    { id: 'imp', team: 'demon', hooks: {} }, { id: 'villager', team: 'townsfolk', hooks: {} },
    { id: 'outsider', team: 'outsider', hooks: {} }]);
  const players = roles.map((role, index) => testPlayer(index + 1, { role, alignment: ['demon', 'minion'].includes(registry.get(role)?.team ?? '') ? 'evil' : 'good' }));
  const state = { ...testState('night', 1, players), setup: { spectatorVisibility: 'public' as const, initialOutsiderCount } };
  const host = createTestHost(state, registry, createStubDecisionGateway(answers, { autoConfirm: true }));
  const player = (seat: number): Player => state.players.find(p => p.seat === seat)!;
  const ctx = (seat: number) => host.factory.buildContext(player(seat));
  const act = async (seat: number, first = false) => {
    const hook = registry.get(player(seat).role)!.hooks[first ? 'onFirstNight' : 'onNight'];
    await hook?.(host.factory.buildNightContext({ owner: player(seat), role: player(seat).role, nightNumber: state.dayNumber + 1,
      night: { insert() {}, suppress() {}, suppressWake() {}, awaken() {} } }));
  };
  const afflict = async (seat: number, kind: 'drunk' | 'poisoned' = 'poisoned') => {
    let id!: EffectId;
    await ctx(2).update(draft => { id = draft.effects.create({ target: seat, kind }); });
    return () => ctx(2).update(draft => draft.effects.end(id));
  };
  const attack = (seat: number) => host.deathResolver.submit({ target: { seat, alive: player(seat).alive }, source: 'test:death' as never, sourceSeat: null, tags: [] });
  const night = async (number: number) => { state.phase = 'night'; state.dayNumber = number - 1; await runNight(state, { registry, buildContext: request => host.factory.buildNightContext(request) }); };
  const bus = createDayBus(state, { registry, buildContext: p => host.factory.buildContext(p) });
  const verdict = async () => (await evaluateWinCondition(state, { registry, buildContext: p => host.factory.buildContext(p) }, { trigger: 'execution', base: null })).verdict;
  return { ...host, state, registry, player, ctx, act, afflict, attack, night, bus, verdict };
}

describe('杂技演员观察整夜的登记状态', () => {
  it('目标当时中毒时自己普通死亡，不伤害目标', async () => {
    const h = harness(['acrobat', 'imp', 'villager'], [[3]]);
    await h.afflict(3);
    await h.act(1);
    expect(h.player(1).alive).toBe(false);
    expect(h.player(3).alive).toBe(true);
    expect(h.state.journal.entries.find(e => e.event.type === 'death.resolved')?.event).toMatchObject({ sourceSeat: 1, tags: [] });
  });

  it('目标之后醉酒时也触发，白天醉毒不触发', async () => {
    const h = harness(['acrobat', 'imp', 'villager'], [[3]]);
    await h.act(1);
    expect(h.player(1).alive).toBe(true);
    await h.afflict(3, 'drunk');
    expect(h.player(1).alive).toBe(false);
    const day = harness(['acrobat', 'imp', 'villager'], [[3]]);
    await day.act(1);
    day.state.phase = 'day';
    await day.afflict(3);
    expect(day.player(1).alive).toBe(true);
  });

  it('使用状态登记识别没有真实醉酒层的目标', async () => {
    const registeredDrunk: CharacterPlugin = { id: 'registered-drunk', team: 'outsider', hooks: {
      onStatusRegistration: (_ctx, event) => ({ ...event.truth, drunk: true }),
    } };
    const h = harness(['acrobat', 'imp', 'registered-drunk'], [[3]], [registeredDrunk]);
    await h.act(1);
    expect(h.player(1).alive).toBe(false);
  });

  it('目标当夜换角后登记为醉酒时也触发', async () => {
    const registeredDrunk: CharacterPlugin = { id: 'registered-drunk', team: 'outsider', hooks: {
      onStatusRegistration: (_ctx, event) => ({ ...event.truth, drunk: true }),
    } };
    const h = harness(['acrobat', 'imp', 'villager'], [[3]], [registeredDrunk]);
    await h.act(1);
    await h.ctx(2).changeRole(h.player(3), 'registered-drunk');
    expect(h.player(1).alive).toBe(false);
  });

  it.each(['drunk', 'poisoned'] as const)('自身%s时选择有病目标不会死亡', async kind => {
    const h = harness(['acrobat', 'imp', 'villager'], [[3]]);
    await h.afflict(1, kind);
    await h.afflict(3);
    await h.act(1);
    expect(h.player(1).alive).toBe(true);
  });

  it('选择莽夫时先被醉倒，因此不会死亡', async () => {
    const h = harness(['acrobat', 'imp', 'goon'], [[3]], [goon]);
    await h.act(1);
    expect(h.ctx(1).self.status.drunk).toBe(true);
    expect(h.player(1).alive).toBe(true);
  });

  it('首夜不选择、换角清理，上一夜的目标不会保留到下一夜', async () => {
    const h = harness(['acrobat', 'imp', 'villager'], [[3]]);
    await h.night(1);
    expect(h.state.journal.entries.some(e => e.event.type === 'choice.made')).toBe(false);
    await h.act(1);
    h.state.dayNumber = 2;
    await h.afflict(3);
    expect(h.player(1).alive).toBe(true);
    await h.ctx(1).changeRole(h.player(1), 'villager');
    expect(h.ctx(1).state.acrobat).toBeUndefined();
  });

  it('模拟杂技演员仍选择但不能因有病目标杀死真实玩家', async () => {
    const h = harness(['acrobat', 'imp', 'villager'], [[3]]);
    await h.afflict(3);
    await acrobat.hooks.onNight!({ ...h.ctx(1).simulate('acrobat', ['simulation']), nightNumber: 2 });
    expect(h.player(1).alive).toBe(true);
    expect(h.state.journal.entries.filter(e => e.event.type === 'choice.made')).toHaveLength(1);
  });
});

describe('农夫夜间死亡接力', () => {
  it('非恶魔夜死也转化善良活人，私密告知角色且保留阵营', async () => {
    const h = harness(['farmer', 'imp', 'villager', 'villager'], [[3]]);
    await h.attack(1);
    expect(h.player(3)).toMatchObject({ role: 'farmer', alignment: 'good', alive: true });
    expect(h.player(1).role).toBe('farmer');
    expect(journalEntriesFor(h.state.journal, { kind: 'player', seat: 3 }).some(e => e.event.type === 'information.received' && e.event.actualMessage.type === 'identity' && e.event.actualMessage.role === 'farmer')).toBe(true);
    expect(journalEntriesFor(h.state.journal, { kind: 'player', seat: 4 }).some(e => e.event.type === 'information.received')).toBe(false);
  });

  it('新农夫再次夜死继续接力，能力实例独立', async () => {
    const h = harness(['farmer', 'imp', 'villager', 'villager'], [[3], [4]]);
    const previous = h.ctx(3).ability.instanceId;
    await h.attack(1);
    expect(h.ctx(3).ability.instanceId).not.toBe(previous);
    await h.attack(3);
    expect(h.player(4).role).toBe('farmer');
  });

  it('善良登记的间谍可变农夫并保留邪恶阵营', async () => {
    const h = harness(['farmer', 'imp', 'spy', 'villager'], [{ alignment: 'good' }, [3]], [spy]);
    await h.attack(1);
    expect(h.player(3)).toMatchObject({ role: 'farmer', alignment: 'evil' });
  });

  it('白天死亡或死亡时醉毒不转化', async () => {
    for (const kind of ['day', 'drunk', 'poisoned'] as const) {
      const h = harness(['farmer', 'imp', 'villager']);
      if (kind === 'day') h.state.phase = 'day'; else await h.afflict(1, kind);
      await h.attack(1);
      expect(h.player(3).role).toBe('villager');
    }
  });

  it('邪恶农夫可以创造农夫，模拟农夫无法转化玩家', async () => {
    const h = harness(['farmer', 'imp', 'villager'], [[3]]);
    h.player(1).alignment = 'evil';
    await h.attack(1);
    expect(h.player(3).role).toBe('farmer');
    const simulated = harness(['farmer', 'imp', 'villager']);
    await farmer.hooks.onDeath!(simulated.ctx(1).simulate('farmer', ['simulation']), { player: { seat: 1, alive: false }, phase: 'night', sourceSeat: 2, tags: ['demon-ability'] });
    expect(simulated.player(3).role).toBe('villager');
  });
});

describe('恐惧之灵的公开提示和处决因果', () => {
  const announcements = (h: ReturnType<typeof harness>) => journalEntriesFor(h.state.journal, { kind: 'spectator', fullTruth: false }).filter(e => e.event.type === 'ability.announced');
  it('首次和换目标各公开一次，相同目标不重复，公告不带来源和目标', async () => {
    const h = harness(['fearmonger', 'imp', 'villager', 'villager'], [[3], [3], [4]]);
    await h.act(1, true); await h.act(1); await h.act(1);
    expect(announcements(h)).toHaveLength(2);
    for (const entry of announcements(h)) {
      expect(entry.actorSeat).toBeUndefined();
      expect(entry.actionId).toBeUndefined();
      expect(entry.event).toEqual({ type: 'ability.announced', text: '恐惧之灵选择了一名新玩家。' });
    }
  });

  it('由自己提名并处决当前目标，即使没死也让目标真实阵营落败', async () => {
    const h = harness(['fearmonger', 'imp', 'villager'], [[3]]);
    await h.act(1);
    h.state.phase = 'day';
    await h.bus.emit({ type: 'execution', player: h.player(3), nominator: h.player(1) }, { executionDied: false });
    expect(await h.verdict()).toMatchObject({ winner: 'evil', reason: 'fearmonger-executed' });
  });

  it('真实提名与处决自己时，即使本人先死亡仍让自己的阵营落败', async () => {
    const h = harness(['fearmonger', 'imp', 'villager'], [[1], 'inFavor', 'inFavor', 'inFavor']);
    await h.act(1);
    h.state.phase = 'day';
    await nominate(h.state, { nominator: 1, nominee: 1 }, { gateway: h.gateway, bus: h.bus });
    const result = await settleExecution(h.state, { bus: h.bus, deathResolver: h.deathResolver });
    expect(result).toMatchObject({ seat: 1, died: true });
    expect(await h.verdict()).toMatchObject({ winner: 'good', reason: 'fearmonger-executed' });
    await h.bus.emit({ type: 'execution', player: h.player(3), nominator: h.player(2) }, { executionDied: false });
    expect(await h.verdict()).toBeNull();
  });

  it('真实提名他人且处决没死时仍生效，其他提名导致的处决不生效', async () => {
    const protectedRole: CharacterPlugin = { id: 'protected', team: 'townsfolk', hooks: { passive: { deathImmunity: (_ctx, intent) => intent.target.seat === 3 } } };
    for (const nominator of [1, 2]) {
      const h = harness(['fearmonger', 'imp', 'protected'], [[3], 'inFavor', 'inFavor', 'inFavor'], [protectedRole]);
      await h.act(1);
      h.state.phase = 'day';
      await nominate(h.state, { nominator, nominee: 3 }, { gateway: h.gateway, bus: h.bus });
      expect(await settleExecution(h.state, { bus: h.bus, deathResolver: h.deathResolver })).toMatchObject({ seat: 3, died: false });
      expect((await h.verdict())?.winner ?? null).toBe(nominator === 1 ? 'evil' : null);
    }
  });

  it('目标改变阵营后，按处决时真实阵营判断', async () => {
    const h = harness(['fearmonger', 'imp', 'villager'], [[3]]);
    await h.act(1);
    await h.ctx(1).changeAlignment(h.player(3), 'evil');
    await h.bus.emit({ type: 'execution', player: h.player(3), nominator: h.player(1) }, { executionDied: false });
    expect(await h.verdict()).toMatchObject({ winner: 'good' });
  });

  it('他人提名或无提名因果的处决都不算，旧目标也不算', async () => {
    const h = harness(['fearmonger', 'imp', 'villager', 'villager'], [[3], [4]]);
    await h.act(1); await h.act(1);
    for (const event of [{ player: h.player(3), nominator: h.player(1) }, { player: h.player(4), nominator: h.player(3) }, { player: h.player(4) }]) {
      await h.bus.emit({ type: 'execution', ...event }, { executionDied: false });
      expect(await h.verdict()).toBeNull();
    }
  });

  it('醉毒期间不公开提示、不触发败局，恢复后继续使用目标', async () => {
    const h = harness(['fearmonger', 'imp', 'villager'], [[3]]);
    await h.act(1);
    const recover = await h.afflict(1);
    await h.bus.emit({ type: 'execution', player: h.player(3), nominator: h.player(1) }, { executionDied: false });
    expect(await h.verdict()).toBeNull();
    await recover();
    await h.bus.emit({ type: 'execution', player: h.player(3), nominator: h.player(1) }, { executionDied: false });
    expect(await h.verdict()).toMatchObject({ winner: 'evil' });
  });

  it('模拟能力和醉毒期间的新选择不公开公告，换角清理目标', async () => {
    const h = harness(['fearmonger', 'imp', 'villager'], [[3], [3]]);
    await fearmonger.hooks.onNight!({ ...h.ctx(1).simulate('fearmonger', ['simulation']), nightNumber: 2 });
    await h.afflict(1);
    await h.act(1);
    expect(announcements(h)).toEqual([]);
    await h.ctx(1).changeRole(h.player(1), 'villager');
    expect(h.ctx(1).state.fearmonger).toBeUndefined();
  });
});

describe('限冻结的开局外来者数量和持续中毒', () => {
  it('只在开局数量对应夜晚使全部镇民中毒，维持到下个黄昏', async () => {
    const h = harness(['xaan', 'imp', 'villager', 'outsider'], [], [], 2);
    h.state.dayNumber = 0;
    await h.act(1, true);
    expect(h.ctx(3).self.status.poisoned).toBe(false);
    await h.ctx(1).changeRole(h.player(4), 'villager');
    h.state.dayNumber = 1;
    await h.act(1);
    expect(h.ctx(3).self.status.poisoned).toBe(true);
    expect(h.ctx(4).self.status.poisoned).toBe(true);
    expect(h.ctx(1).self.status.poisoned).toBe(false);
    expect(h.ctx(2).self.status.poisoned).toBe(false);
    h.state.phase = 'day';
    await h.bus.emit({ type: 'dawn' });
    expect(h.ctx(3).self.status.poisoned).toBe(true);
    await h.bus.emit({ type: 'dusk' });
    expect(h.ctx(3).self.status.poisoned).toBe(false);
  });

  it('X为零永不触发，X为一在首夜触发', async () => {
    for (const count of [0, 1]) {
      const h = harness(['xaan', 'imp', 'villager'], [], [], count);
      await h.night(1);
      expect(h.ctx(3).self.status.poisoned).toBe(count === 1);
    }
  });

  it('持续期间转换镇民会重算对象，来源醉毒时暂停、恢复时继续', async () => {
    const h = harness(['xaan', 'imp', 'villager', 'outsider'], [], [], 2);
    await h.act(1);
    await h.ctx(1).changeRole(h.player(4), 'villager');
    expect(h.ctx(4).self.status.poisoned).toBe(true);
    await h.ctx(1).changeRole(h.player(3), 'outsider');
    expect(h.ctx(3).self.status.poisoned).toBe(false);
    const recover = await h.afflict(1);
    expect(h.ctx(4).self.status.poisoned).toBe(false);
    await recover();
    expect(h.ctx(4).self.status.poisoned).toBe(true);
  });

  it.each(['death', 'roleChange'] as const)('来源%s立即结束所有中毒', async cause => {
    const h = harness(['xaan', 'imp', 'villager'], [], [], 2);
    await h.act(1);
    if (cause === 'death') await h.attack(1); else await h.ctx(1).changeRole(h.player(1), 'villager');
    expect(h.ctx(3).self.status.poisoned).toBe(false);
  });

  it('X夜开始时已中毒的限恢复后施毒，模拟能力不施毒', async () => {
    const h = harness(['xaan', 'imp', 'villager'], [], [], 2);
    const recover = await h.afflict(1);
    await h.act(1);
    expect(h.ctx(3).self.status.poisoned).toBe(false);
    await recover();
    expect(h.ctx(3).self.status.poisoned).toBe(true);
    const simulated = harness(['xaan', 'imp', 'villager'], [], [], 2);
    await xaan.hooks.onNight!({ ...simulated.ctx(1).simulate('xaan', ['simulation']), nightNumber: 2 });
    expect(simulated.ctx(3).self.status.poisoned).toBe(false);
  });
});

describe('奥赫选择角色与说书人选刀', () => {
  it('选择角色只杀对应玩家，遵守士兵恶魔保护', async () => {
    const h = harness(['ojo', 'soldier', 'villager'], ['soldier']);
    await h.act(1);
    expect(h.player(2).alive).toBe(true);
    expect(h.state.journal.entries.some(e => e.event.type === 'death.resolved' && e.event.outcome === 'prevented')).toBe(true);
  });

  it('重复角色由说书人选择其中一个，只杀一人', async () => {
    const h = harness(['ojo', 'villager', 'villager'], ['villager', [3]]);
    await h.act(1);
    expect(h.player(2).alive).toBe(true);
    expect(h.player(3).alive).toBe(false);
  });

  it('选不在场角色时说书人可以选死者，死者在场角色则不会转入替代分支', async () => {
    const h = harness(['ojo', 'villager', 'outsider'], ['soldier', [2], 'outsider']);
    h.player(2).alive = false;
    await h.act(1);
    h.player(3).alive = false;
    await h.act(1);
    expect(h.player(1).alive).toBe(true);
    expect(h.state.journal.entries.filter(e => e.event.type === 'death.resolved')).toHaveLength(2);
  });

  it('不在场角色且剧本有多杀恶魔时，说书人可以选择多刀', async () => {
    const h = harness(['ojo', 'villager', 'outsider'], ['soldier', [2, 3]], [{ id: 'shabaloth', team: 'demon', hooks: {} }]);
    await h.act(1);
    expect(h.player(2).alive).toBe(false);
    expect(h.player(3).alive).toBe(false);
    expect(h.state.journal.entries.filter(e => e.event.type === 'death.resolved').every(e => e.event.type === 'death.resolved' && e.event.tags.includes('demon-ability'))).toBe(true);
  });

  it.each(['drunk', 'poisoned', 'simulated'] as const)('%s时仍选择角色但不造成死亡', async cause => {
    const h = harness(['ojo', 'villager', 'outsider'], ['villager']);
    if (cause === 'simulated') await ojo.hooks.onNight!({ ...h.ctx(1).simulate('ojo', ['simulation']), nightNumber: 2 });
    else { await h.afflict(1, cause); await h.act(1); }
    expect(h.player(2).alive).toBe(true);
    expect(h.state.journal.entries.filter(e => e.event.type === 'choice.made')).toHaveLength(1);
  });

  it('剧本没有多杀恶魔时不接受多刀或零刀裁决', async () => {
    for (const selection of [[], [2, 3]]) {
      const h = harness(['ojo', 'villager', 'outsider'], ['soldier', selection]);
      await expect(h.act(1)).rejects.toThrow('validation');
      expect(h.player(2).alive).toBe(true);
    }
  });
});
