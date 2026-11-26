import { describe, expect, it } from 'vitest';
import {
  createContextFactory, createDeathResolver, journalEntriesFor, recordGameEvent, statusOf,
  type CharacterPlugin, type ContextFactory, type DeathTag, type EffectId,
  type NightContext, type Player, type PluginState,
} from '@ticktale/core';
import { createStubDecisionGateway } from '@ticktale/core/testing';
import { testPlayer, testState } from '../../core/test/night-test-kit.js';
import { createCharacterRegistry } from '../src/registry.js';
import { gossip } from '../src/townsfolk/gossip.js';
import { minstrel } from '../src/townsfolk/minstrel.js';
import { godfather } from '../src/minions/godfather.js';
import { spy } from '../src/minions/spy.js';

const ordinary: CharacterPlugin[] = [
  { id: 'outsider', team: 'outsider', hooks: {} },
  { id: 'second-outsider', team: 'outsider', hooks: {} },
  { id: 'minion', team: 'minion', hooks: {} },
  { id: 'demon', team: 'demon', hooks: {} },
  { id: 'controller', team: 'townsfolk', hooks: {} },
  { id: 'traveler', team: 'traveler', hooks: {} },
  { id: 'dead', team: 'townsfolk', hooks: {} },
  { id: 'guarded', team: 'townsfolk', hooks: { passive: { deathImmunity: (_ctx, intent) => intent.target.seat === 2 } } },
];

function harness(plugin: CharacterPlugin, answers: readonly unknown[] = [], roles?: readonly string[]) {
  const players: Player[] = (roles ?? [plugin.id, 'outsider', 'minion', 'demon', 'controller', 'traveler', 'dead', 'second-outsider'])
    .map((role, index) => testPlayer(index + 1, { role, alive: role !== 'dead', alignment: ['minion', 'demon', 'godfather', 'spy'].includes(role) ? 'evil' : 'good' }));
  const state = testState('day', 1, players);
  const registry = createCharacterRegistry([gossip, minstrel, godfather, spy, ...ordinary]);
  const gateway = createStubDecisionGateway(answers, { autoConfirm: true });
  let contexts!: ContextFactory;
  const death = createDeathResolver(state, { registry, buildContext: player => contexts.buildContext(player) });
  contexts = createContextFactory({
    state, registry, deathResolver: death, gateway,
    pluginStates: new Map<number, PluginState>(players.map(player => [player.seat, {}])),
    random: { next: () => 0, int: min => min, pick: items => items[0]!, shuffle: items => items },
  });
  const player = (seat: number) => players.find(value => value.seat === seat)!;
  const ctx = (seat = 1) => contexts.buildContext(player(seat));
  const night = (nightNumber = state.dayNumber + 1): NightContext => {
    state.phase = 'night';
    return contexts.buildNightContext({ owner: player(1), role: plugin.id, nightNumber,
      night: { insert() {}, suppress() {}, suppressWake() {}, awaken() {} } });
  };
  const attack = (seat: number, tags: readonly DeathTag[] = []) => death.submit({
    target: { seat, alive: player(seat).alive }, source: 'test:attack' as never, sourceSeat: null, tags,
  });
  const afflict = async (seat: number, kind: 'drunk' | 'poisoned') => {
    let id!: EffectId;
    await ctx(5).update(draft => { id = draft.effects.create({ target: seat, kind }); });
    return id;
  };
  const end = (id: EffectId) => ctx(5).update(draft => draft.effects.end(id));
  const publish = (text = '恶魔是四号', seat = 1) => {
    const claim = { type: 'custom' as const, tag: 'gossip', text };
    recordGameEvent(state, { audience: { kind: 'public' }, event: { type: 'public.claim', seat, claim } });
    return claim;
  };
  const claim = (text = '恶魔是四号', seat = 1) => gossip.hooks.onPublicClaim!(ctx(), {
    player: { seat, alive: player(seat).alive }, claim: publish(text, seat),
  });
  const statement = (text = '恶魔是四号') => {
    const claim = { type: 'statement' as const, text };
    recordGameEvent(state, { audience: { kind: 'public' }, event: { type: 'public.claim', seat: 1, claim } });
    return gossip.hooks.onPublicClaim!(ctx(), { player: { seat: 1, alive: player(1).alive }, claim });
  };
  const dusk = async (dayNumber = state.dayNumber) => {
    state.phase = 'day'; state.dayNumber = dayNumber;
    await plugin.hooks.onDusk?.(ctx(), {});
  };
  const drunk = (seat: number) => statusOf(player(seat)).drunk;
  const ownEffects = (seat: number) => player(seat).status.effects.filter(effect => effect.source.role === plugin.id);
  return { state, ctx, night, attack, afflict, end, claim, statement, publish, player, dusk, drunk, ownEffects };
}

describe('造谣者的正式声明与夜间回溯', () => {
  it('本人第一条正式声明由说书人判真，夜214只结算一次普通死亡', async () => {
    const h = harness(gossip, [true, [3]]);
    await h.claim('这是别人的假声明', 2);
    await h.claim('  ');
    await h.claim();
    await h.claim('第二条不再生效');
    expect(h.player(3).alive).toBe(true);
    await gossip.hooks.onNight!(h.night());
    expect(h.player(3).alive).toBe(false);
    await gossip.hooks.onNight!(h.night());
    const resolved = h.state.journal.entries.filter(entry => entry.event.type === 'death.resolved');
    expect(resolved).toHaveLength(1);
    expect(gossip.order).toBe(214);
    expect(gossip.firstNightOrder).toBeUndefined();
  });

  it('假声明不杀人，下一白天可以重新声明', async () => {
    const h = harness(gossip, [false, true, [3]]);
    await h.claim();
    await gossip.hooks.onNight!(h.night());
    expect(h.player(3).alive).toBe(true);
    h.state.phase = 'day'; h.state.dayNumber = 2;
    await h.claim();
    await gossip.hooks.onNight!(h.night());
    expect(h.player(3).alive).toBe(false);
  });

  it.each(['drunk', 'poisoned'] as const)('白天%s时仍保存真值，夜晚恢复后照常杀人', async kind => {
    const h = harness(gossip, [true, [3]]);
    const id = await h.afflict(1, kind);
    await h.claim();
    await h.end(id);
    await gossip.hooks.onNight!(h.night());
    expect(h.player(3).alive).toBe(false);
  });

  it.each(['drunk', 'poisoned'] as const)('夜间%s时消耗当天记录，不询问死亡目标或留到下一晚', async kind => {
    const h = harness(gossip, [true]);
    await h.claim();
    const id = await h.afflict(1, kind);
    await gossip.hooks.onNight!(h.night());
    await h.end(id);
    h.state.dayNumber = 2;
    await gossip.hooks.onNight!(h.night());
    expect(h.player(3).alive).toBe(true);
  });

  it('普通保护可以阻止造谣者的刀，真值与死亡裁定不向玩家泄露', async () => {
    const h = harness(gossip, [true, [2]], ['gossip', 'guarded', 'minion', 'demon', 'controller']);
    await h.claim();
    await gossip.hooks.onNight!(h.night());
    expect(h.player(2).alive).toBe(true);
    const own = journalEntriesFor(h.state.journal, { kind: 'player', seat: 1 });
    expect(own.some(entry => ['decision.requested', 'decision.answered', 'action.resolved'].includes(entry.event.type))).toBe(false);
  });

  it.each(['death', 'roleChange'] as const)('%s清除待结算声明', async reason => {
    const h = harness(gossip, [true]);
    await h.claim();
    if (reason === 'death') await h.attack(1);
    else await h.ctx(5).changeRole({ seat: 1, alive: true }, 'controller');
    expect(h.ctx().state.gossip).toBeUndefined();
  });

  it('拒绝非布尔值的真值裁定', async () => {
    for (const answer of ['yes', { correct: true }]) {
      await expect(harness(gossip, [answer]).claim()).rejects.toThrow();
    }
  });

  it('模拟造谣者可以正式声明但不造成死亡', async () => {
    const h = harness(gossip, [true]);
    const simulated = h.ctx().simulate('gossip', ['simulation']);
    await gossip.hooks.onPublicClaim!(simulated, { player: { seat: 1, alive: true }, claim: { type: 'custom', tag: 'gossip', text: '测试' } });
    await gossip.hooks.onNight!(Object.assign(simulated, { nightNumber: 2 }));
    expect(h.player(3).alive).toBe(true);
  });

  it('中途获得造谣者时，回溯本人当天第一条正式声明并在夜晚裁定', async () => {
    const h = harness(gossip, [true, [3]], ['controller', 'outsider', 'minion', 'demon', 'controller']);
    h.publish('恶魔是四号');
    await h.ctx(5).changeRole({ seat: 1, alive: true }, 'gossip');
    await gossip.hooks.onNight!(h.night());
    expect(h.player(3).alive).toBe(false);
  });

  it('过往白天的声明不留到下一夜，夜间声明也无效', async () => {
    const h = harness(gossip, [true]);
    await h.claim();
    h.state.dayNumber = 2;
    await gossip.hooks.onNight!(h.night());
    await h.claim('夜间说的声明');
    expect(h.player(3).alive).toBe(true);
  });

  it('现有公开文字声明与custom声明共用当天第一次机会', async () => {
    const plain = harness(gossip, [true, [3]]);
    await plain.statement();
    await gossip.hooks.onNight!(plain.night());
    expect(plain.player(3).alive).toBe(false);

    const h = harness(gossip, [true, [3]]);
    await h.statement();
    await h.claim('再一次声明不覆盖');
    await gossip.hooks.onNight!(h.night());
    expect(h.player(3).alive).toBe(false);

    const falseFirst = harness(gossip, [false]);
    await falseFirst.statement();
    await falseFirst.claim('第二条自定义声明也不再生效');
    await gossip.hooks.onNight!(falseFirst.night());
    expect(falseFirst.player(3).alive).toBe(true);
  });

  it('换角获得造谣者后能从history回溯既有公开文字声明', async () => {
    const h = harness(gossip, [true, [3]], ['controller', 'outsider', 'minion', 'demon', 'controller']);
    recordGameEvent(h.state, { audience: { kind: 'public' }, event: { type: 'public.claim', seat: 1,
      claim: { type: 'statement', text: '恶魔是四号' } } });
    await h.ctx(5).changeRole({ seat: 1, alive: true }, 'gossip');
    await gossip.hooks.onNight!(h.night());
    expect(h.player(3).alive).toBe(false);
  });
});

describe('吟游诗人的实际处决死亡', () => {
  it('爪牙实际死于处决后，除自己和旅行者外包括死者都醉到次日黄昏', async () => {
    const h = harness(minstrel);
    await h.attack(3, ['execution']);
    expect([1, 2, 3, 4, 5, 6, 7, 8].map(h.drunk)).toEqual([false, true, true, true, true, false, true, true]);
    await h.dusk(1);
    expect(h.drunk(4)).toBe(true);
    await h.dusk(2);
    expect(h.drunk(4)).toBe(false);
    expect(h.ownEffects(4)[0]?.state).toBe('ended');
  });

  it('夜晚死亡、非处决死亡和未实际死亡的处决不触发', async () => {
    const h = harness(minstrel);
    h.state.phase = 'night';
    await h.attack(3, ['execution']);
    expect(h.drunk(4)).toBe(false);
    const other = harness(minstrel);
    await other.attack(3);
    expect(other.drunk(4)).toBe(false);
    await minstrel.hooks.onExecution?.(other.ctx(), { player: { seat: 3, alive: false } });
    expect(other.drunk(4)).toBe(false);
  });

  it('登记为爪牙的非爪牙处决死亡也能触发', async () => {
    const masking: CharacterPlugin = { id: 'mask', team: 'townsfolk', hooks: {
      onIdentityRegistration: async (_ctx, event) => ({ ...event.truth, role: 'minion', team: 'minion' }),
    } };
    // 用真实角色登记应答者验证，并非从真实队伍硬编码触发。
    const h = harness(minstrel, [{ role: 'outsider', team: 'outsider' }], ['minstrel', 'outsider', 'spy', 'demon', 'controller']);
    await h.attack(3, ['execution']);
    expect(h.drunk(4)).toBe(false);
    const registry = createCharacterRegistry([minstrel, masking, ...ordinary]);
    const state = testState('day', 1, [testPlayer(1, { role: 'minstrel' }), testPlayer(2, { role: 'mask' }), testPlayer(3, { role: 'demon' })]);
    let factory!: ContextFactory;
    const death = createDeathResolver(state, { registry, buildContext: player => factory.buildContext(player) });
    factory = createContextFactory({ state, registry, deathResolver: death, pluginStates: new Map(state.players.map(player => [player.seat, {}])), gateway: createStubDecisionGateway(), random: { next: () => 0, int: min => min, pick: items => items[0]!, shuffle: items => items } });
    await death.submit({ target: { seat: 2, alive: true }, source: 'test' as never, sourceSeat: null, tags: ['execution'] });
    expect(statusOf(state.players[2]!).drunk).toBe(true);
  });

  it.each(['drunk', 'poisoned'] as const)('触发时来源%s则不建立醉酒', async kind => {
    const h = harness(minstrel);
    await h.afflict(1, kind);
    await h.attack(3, ['execution']);
    expect(h.drunk(4)).toBe(false);
  });

  it.each(['drunk', 'poisoned'] as const)('来源%s暂停已有同一病层，恢复后继续且保留其他来源', async kind => {
    const h = harness(minstrel);
    await h.attack(3, ['execution']);
    const own = h.ownEffects(4)[0]!;
    const independent = await h.afflict(4, 'drunk');
    const id = await h.afflict(1, kind);
    expect(h.ctx().effects.get(own.id)?.state).toBe('suspended');
    await h.end(independent);
    expect(h.drunk(4)).toBe(false);
    await h.end(id);
    expect(h.drunk(4)).toBe(true);
    expect(h.ownEffects(4)[0]?.id).toBe(own.id);
  });

  it('暂停期间到期的醉酒不在来源恢复后重生', async () => {
    const h = harness(minstrel);
    await h.attack(3, ['execution']);
    const id = await h.afflict(1, 'poisoned');
    await h.dusk(2);
    await h.end(id);
    expect(h.drunk(4)).toBe(false);
  });

  it.each(['death', 'roleChange'] as const)('%s经真实宿主立即结束全员醉酒', async reason => {
    const h = harness(minstrel);
    await h.attack(3, ['execution']);
    if (reason === 'death') await h.attack(1);
    else await h.ctx(5).changeRole({ seat: 1, alive: true }, 'controller');
    expect(h.drunk(4)).toBe(false);
    expect(h.ownEffects(4)[0]?.state).toBe('ended');
  });

  it('次日又有爪牙死于处决时，效果延续到新的次日黄昏', async () => {
    const h = harness(minstrel, [], ['minstrel', 'minion', 'minion', 'demon', 'controller']);
    await h.attack(2, ['execution']);
    await h.dusk(1);
    h.state.dayNumber = 2;
    await h.attack(3, ['execution']);
    await h.dusk(2);
    expect(h.drunk(4)).toBe(true);
    await h.dusk(3);
    expect(h.drunk(4)).toBe(false);
  });
});

describe('教父的首夜角色信息与白天死亡回溯', () => {
  it('首夜86私密告知在场外来者角色列表，接受既有±1设置', async () => {
    const h = harness(godfather);
    h.state.dayNumber = 0;
    await godfather.hooks.onFirstNight!(h.night(1));
    const info = journalEntriesFor(h.state.journal, { kind: 'player', seat: 1 }).find(entry => entry.event.type === 'information.received');
    expect(info?.event).toMatchObject({ type: 'information.received', actualMessage: { type: 'outsiderRoles', roles: ['outsider', 'second-outsider'] } });
    expect(journalEntriesFor(h.state.journal, { kind: 'player', seat: 2 }).some(entry => entry.event.type === 'information.received')).toBe(false);
    expect(godfather.setup?.outsiderDelta).toEqual([-1, 1]);
    expect(godfather.firstNightOrder).toBe(86);
    expect(godfather.order).toBe(206);
  });

  it('首夜列表按角色登记读取并去重，不能泄露座位', async () => {
    const h = harness(godfather, [{ role: 'outsider', team: 'outsider' }], ['godfather', 'outsider', 'spy', 'demon', 'controller']);
    h.state.dayNumber = 0;
    await godfather.hooks.onFirstNight!(h.night(1));
    const info = journalEntriesFor(h.state.journal, { kind: 'player', seat: 1 }).find(entry => entry.event.type === 'information.received');
    expect(info?.event).toMatchObject({ actualMessage: { type: 'outsiderRoles', roles: ['outsider'] } });
  });

  it('白天任意方式实际死亡的外来者触发，多个死者仍只选杀一次', async () => {
    const h = harness(godfather, [[3]]);
    await h.attack(2);
    await h.attack(8, ['execution']);
    expect(h.player(3).alive).toBe(true);
    await godfather.hooks.onNight!(h.night());
    expect(h.player(3).alive).toBe(false);
    await godfather.hooks.onNight!(h.night());
    expect(h.state.journal.entries.filter(entry => entry.event.type === 'choice.made')).toHaveLength(1);
  });

  it('夜晚死亡、非外来者死亡、处决事件本身不会额外唤醒', async () => {
    const h = harness(godfather);
    await h.attack(3, ['execution']);
    h.state.phase = 'night';
    await h.attack(2);
    await godfather.hooks.onExecution?.(h.ctx(), { player: { seat: 8, alive: true } });
    await godfather.hooks.onNight!(h.night());
    expect(h.state.journal.entries.filter(entry => entry.event.type === 'choice.made')).toHaveLength(0);
  });

  it.each(['drunk', 'poisoned'] as const)('白天%s时仍记外来者死亡，夜晚恢复后可以杀人', async kind => {
    const h = harness(godfather, [[3]]);
    const id = await h.afflict(1, kind);
    await h.attack(2);
    await h.end(id);
    await godfather.hooks.onNight!(h.night());
    expect(h.player(3).alive).toBe(false);
  });

  it.each(['drunk', 'poisoned'] as const)('夜晚%s照常选择但不会杀人，且不留到下一晚', async kind => {
    const h = harness(godfather, [[3]]);
    await h.attack(2);
    const id = await h.afflict(1, kind);
    await godfather.hooks.onNight!(h.night());
    expect(h.player(3).alive).toBe(true);
    expect(h.state.journal.entries.filter(entry => entry.event.type === 'choice.made')).toHaveLength(1);
    await h.end(id);
    h.state.dayNumber = 2;
    await godfather.hooks.onNight!(h.night());
    expect(h.player(3).alive).toBe(true);
  });

  it('按死者角色登记触发，夜间普通保护仍生效', async () => {
    const h = harness(godfather, [{ role: 'outsider', team: 'outsider' }, [2]], ['godfather', 'guarded', 'spy', 'demon', 'controller']);
    await h.attack(3);
    await godfather.hooks.onNight!(h.night());
    expect(h.player(2).alive).toBe(true);
    expect(h.state.journal.entries.filter(entry => entry.event.type === 'choice.made')).toHaveLength(1);
  });

  it.each(['death', 'roleChange'] as const)('%s清除待结算的额外击杀', async reason => {
    const h = harness(godfather);
    await h.attack(2);
    if (reason === 'death') await h.attack(1);
    else await h.ctx(5).changeRole({ seat: 1, alive: true }, 'controller');
    expect(h.ctx().state.godfather).toBeUndefined();
  });

  it('中途获得教父时回溯当天外来者死亡，死者此后换角不改变事实', async () => {
    const h = harness(godfather, [[3]], ['controller', 'outsider', 'minion', 'demon', 'controller']);
    await h.attack(2);
    await h.ctx(5).changeRole({ seat: 2, alive: false }, 'controller');
    await h.ctx(5).changeRole({ seat: 1, alive: true }, 'godfather');
    await godfather.hooks.onNight!(h.night());
    expect(h.player(3).alive).toBe(false);
  });

  it.each(['drunk', 'poisoned'] as const)('首夜%s可收到合法外来者角色假报', async kind => {
    const h = harness(godfather, [{ type: 'outsiderRoles', roles: [] }]);
    await h.afflict(1, kind);
    h.state.dayNumber = 0;
    await godfather.hooks.onFirstNight!(h.night(1));
    const own = journalEntriesFor(h.state.journal, { kind: 'player', seat: 1 });
    expect(own.find(entry => entry.event.type === 'information.received')?.event)
      .toMatchObject({ actualMessage: { type: 'outsiderRoles', roles: [] } });
  });

  it('首夜假报拒绝重复角色和非外来者角色', async () => {
    for (const roles of [['outsider', 'outsider'], ['minion']]) {
      const h = harness(godfather, [{ type: 'outsiderRoles', roles }]);
      await h.afflict(1, 'poisoned');
      h.state.dayNumber = 0;
      await expect(godfather.hooks.onFirstNight!(h.night(1))).rejects.toThrow();
    }
  });

  it('过去的外来者死亡不触发新一天额外击杀，模拟能力不造成真实死亡', async () => {
    const old = harness(godfather);
    await old.attack(2);
    old.state.dayNumber = 2;
    await godfather.hooks.onNight!(old.night());
    expect(old.state.journal.entries.filter(entry => entry.event.type === 'choice.made')).toHaveLength(0);

    const simulated = harness(godfather, [[3]]);
    await simulated.attack(2);
    const ctx = Object.assign(simulated.night().simulate('godfather', ['simulation']), { nightNumber: 2 });
    await godfather.hooks.onNight!(ctx);
    expect(simulated.player(3).alive).toBe(true);
  });
});
