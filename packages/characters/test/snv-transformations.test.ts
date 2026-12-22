import { describe, expect, it } from 'vitest';
import {
  assertCharacterContracts, createContextFactory, createDeathResolver, createNightScheduler, runNight,
  type CharacterPlugin, type ContextFactory, type GameState, type NightContext,
  type NightScheduler, type Player, type PluginState,
} from '@ticktale/core';
import { createStubDecisionGateway } from '@ticktale/core/testing';
import { createCharacterRegistry, officialCharacters } from '../src/registry.js';
import { snakeCharmer } from '../src/townsfolk/snake-charmer.js';
import { barber } from '../src/outsiders/barber.js';
import { pitHag } from '../src/minions/pit-hag.js';
import { fangGu } from '../src/demons/fang-gu.js';

const plugins: readonly CharacterPlugin[] = [snakeCharmer, barber, pitHag, fangGu];

function harness(roles: readonly string[], answers: readonly unknown[] = [], scriptRoles?: readonly string[]) {
  const registry = createCharacterRegistry([...officialCharacters, ...plugins,
    { id: 'villager', team: 'townsfolk', hooks: {} },
    { id: 'second-outsider', team: 'outsider', hooks: {} },
    { id: 'spare-demon', team: 'demon', order: 166, hooks: { onNight: async () => {} } },
  ]);
  for (const role of roles) expect(registry.get(role), `missing executable ${role} character`).toBeDefined();
  const players: Player[] = roles.map((role, index) => ({
    seat: index + 1, role, alive: true, votes: 99999, status: { effects: [] },
    alignment: ['demon', 'minion'].includes(registry.get(role)!.team) ? 'evil' : 'good',
  }));
  const state: GameState = {
    gameId: 'snv-transformation' as GameState['gameId'], players,
    setup: { spectatorVisibility: 'public' }, phase: 'night', dayNumber: 1,
    status: 'running', verdict: null,
    dayState: { nominations: [], pendingExecution: null, executedToday: false, dayEnded: false },
    journal: { entries: [], revealed: false },
  };
  const pluginStates = new Map<number, PluginState>(players.map(player => [player.seat, {}]));
  let contexts!: ContextFactory;
  let scheduler: NightScheduler | undefined;
  const deathResolver = createDeathResolver(state, { registry, buildContext: player => contexts.buildContext(player) });
  contexts = createContextFactory({
    state, registry, pluginStates, deathResolver, scriptRoles,
    gateway: createStubDecisionGateway(answers, { autoConfirm: true }),
    random: { next: () => 0, int: min => min, pick: values => values[0]!, shuffle: values => values },
    onRoleChanged: seat => scheduler?.rescheduleAfterRoleChange(seat),
  });
  const player = (seat: number) => players[seat - 1]!;
  const ctx = (seat = 1) => contexts.buildContext(player(seat));
  const nightCtx = (seat = 1): NightContext => contexts.buildNightContext({
    owner: player(seat), role: player(seat).role, nightNumber: state.dayNumber + 1,
    night: scheduler?.controlFor(seat, player(seat).role) ?? { insert() {}, suppress() {}, suppressWake() {}, awaken() {} },
  });
  const act = async (seat = 1) => {
    const plugin = registry.get(player(seat).role)!;
    expect(plugin.hooks.onNight, `missing night action for ${plugin.id}`).toBeTypeOf('function');
    await plugin.hooks.onNight!(nightCtx(seat));
  };
  const night = async () => {
    scheduler = createNightScheduler(state, registry);
    await runNight(state, { registry, scheduler, buildContext: request => contexts.buildNightContext(request) });
    scheduler = undefined;
  };
  const poison = async (seat: number) => ctx(seat).update(draft => { draft.effects.create({ target: seat, kind: 'poisoned' }); });
  const messages = (seat: number) => state.journal.entries
    .filter(entry => entry.event.type === 'information.received' && entry.event.recipientSeat === seat)
    .map(entry => entry.event);
  return { state, player, ctx, nightCtx, act, night, poison, messages, registry, pluginStates, contexts };
}

describe('舞蛇人交换角色与阵营', () => {
  it('选择恶魔后交换真实阵营，并让旧恶魔永久中毒而不死亡', async () => {
    const h = harness(['snakecharmer', 'fanggu', 'villager', 'villager'], [[2]]);
    h.player(1).alignment = 'evil';
    h.player(2).alignment = 'good';
    await h.act();
    expect(h.player(1)).toMatchObject({ role: 'fanggu', alignment: 'good', alive: true });
    expect(h.player(2)).toMatchObject({ role: 'snakecharmer', alignment: 'evil', alive: true });
    expect(h.ctx(2).self.status.poisoned).toBe(true);
    await h.ctx(1).changeRole(h.player(1), 'villager');
    await h.ctx(1).kill(h.player(1));
    expect(h.ctx(2).self.status.poisoned).toBe(true);
    expect(h.messages(1)).toContainEqual(expect.objectContaining({ actualMessage: { type: 'identity', role: 'fanggu', alignment: 'good' } }));
  });

  it('可以选自己，且选中非恶魔不改变任何身份', async () => {
    const h = harness(['snakecharmer', 'fanggu', 'villager'], [[1]]);
    await h.act();
    expect(h.player(1)).toMatchObject({ role: 'snakecharmer', alignment: 'good' });
    expect(h.player(2).role).toBe('fanggu');
  });

  it('中毒时仍然选择但不能交换恶魔', async () => {
    const h = harness(['snakecharmer', 'fanggu', 'villager'], [[2]]);
    await h.poison(1);
    await h.act();
    expect(h.player(1).role).toBe('snakecharmer');
    expect(h.player(2).role).toBe('fanggu');
    expect(h.ctx(2).self.status.poisoned).toBe(false);
  });

  it('真实夜序中交换后新恶魔当夜行动，旧恶魔不再执行原来的攻击', async () => {
    const h = harness(['snakecharmer', 'fanggu', 'villager', 'villager'], [[2], [3]]);
    await h.night();
    expect(h.player(1)).toMatchObject({ role: 'fanggu', alive: true, alignment: 'evil' });
    expect(h.player(2)).toMatchObject({ role: 'snakecharmer', alive: true, alignment: 'good' });
    expect(h.player(3).alive).toBe(false);
    expect(h.ctx(2).self.status.poisoned).toBe(true);
    const attacks = h.state.journal.entries.filter(entry => entry.event.type === 'action.started' && entry.event.abilityKey === 'kill');
    expect(attacks).toHaveLength(1);
    expect(attacks[0]!.actorSeat).toBe(1);
  });

  it('哲学家借用舞蛇人能力时交出去的是哲学家实际角色', async () => {
    const h = harness(['villager', 'fanggu', 'villager'], [[2]]);
    h.registry.register({ id: 'philosopher-fixture', team: 'townsfolk', hooks: {} });
    await h.ctx().changeRole(h.player(1), 'philosopher-fixture');
    const grant = await h.ctx().grantAbility!({ role: 'snakecharmer', statePath: ['borrowed'] });
    const borrowed = Object.assign(h.contexts.buildGrantedContext!(grant), { nightNumber: 2 });
    await snakeCharmer.hooks.onNight!(borrowed);
    expect(h.player(1)).toMatchObject({ role: 'fanggu', alignment: 'evil' });
    expect(h.player(2)).toMatchObject({ role: 'philosopher-fixture', alignment: 'good' });
    expect(h.ctx(2).self.status.poisoned).toBe(true);
  });
});

describe('麻脸巫婆角色变化', () => {
  it('改变角色而保留阵营，并告知目标新身份', async () => {
    const h = harness(['pithag', 'fanggu', 'villager'], [[3], 'assassin']);
    await h.act();
    expect(h.player(3)).toMatchObject({ role: 'assassin', alignment: 'good' });
    expect(h.messages(3)).toContainEqual(expect.objectContaining({ actualMessage: { type: 'identity', role: 'assassin', alignment: 'good' } }));
  });

  it('死亡玩家的角色也算在场，不允许创造重复角色', async () => {
    const h = harness(['pithag', 'fanggu', 'assassin', 'villager'], [[4], 'assassin']);
    h.player(3).alive = false;
    await h.act();
    expect(h.player(4).role).toBe('villager');
  });

  it('可以改变死者的角色，仍然保持死亡', async () => {
    const h = harness(['pithag', 'fanggu', 'villager'], [[3], 'assassin']);
    h.player(3).alive = false;
    await h.act();
    expect(h.player(3)).toMatchObject({ role: 'assassin', alive: false });
  });

  it('中毒时不能创造新角色', async () => {
    const h = harness(['pithag', 'fanggu', 'villager'], [[3], 'assassin']);
    await h.poison(1);
    await h.act();
    expect(h.player(3).role).toBe('villager');
  });

  it('被亡骨魔保留能力的死亡麻脸巫婆仍可变更角色', async () => {
    const h = harness(['pithag', 'fanggu', 'villager'], [[3], 'assassin']);
    await h.ctx(2).retainAbility(h.player(1), ['minion']);
    await h.ctx(2).kill(h.player(1));
    await h.act();
    expect(h.player(3).role).toBe('assassin');
  });

  it('换成认知覆盖角色时只通知onSetup返回的认知身份', async () => {
    const h = harness(['pithag', 'fanggu', 'villager'], [[3], 'masked-fixture']);
    h.registry.register({ id: 'masked-fixture', team: 'outsider', hooks: { onSetup: () => ({ role: 'empath', alignment: 'good' }) } });
    await h.act();
    expect(h.player(3).role).toBe('masked-fixture');
    expect(h.messages(3)).toContainEqual(expect.objectContaining({ actualMessage: { type: 'identity', role: 'empath', alignment: 'good' } }));
    expect(h.messages(3)).not.toContainEqual(expect.objectContaining({ actualMessage: expect.objectContaining({ role: 'masked-fixture' }) }));
  });

  it('把自己变成恶魔后仍建立当晚死亡裁定，额外死亡归因麻脸巫婆并可杀死士兵', async () => {
    const h = harness(['pithag', 'fanggu', 'soldier', 'villager'], [[1], 'spare-demon', [3]]);
    await h.act();
    expect(h.player(1)).toMatchObject({ role: 'spare-demon', alignment: 'evil' });
    expect(h.player(3).alive).toBe(true);
    await h.ctx(2).nightDeathPolicy.resolve();
    expect(h.player(3).alive).toBe(false);
    const action = h.state.journal.entries.find(entry => entry.event.type === 'action.started' && entry.event.role === 'pithag');
    const death = h.state.journal.entries.find(entry => entry.event.type === 'death.resolved');
    expect(action?.actionId).toBeTruthy();
    expect(death?.presentation?.actionId).toBe(action?.actionId);
    expect(death?.presentation?.groupId).toBe(action?.presentation?.groupId);
    expect(death?.presentation?.stepIndex).toBeGreaterThan(h.state.arbitraryDeathSource!.presentation!.stepIndex);
    expect(h.state.journal.entries.find(entry => entry.event.type === 'death.resolved')?.event)
      .toMatchObject({ sourceSeat: 1, tags: [], seat: 3, outcome: 'killed' });
  });

  it('可以阻止恶魔死亡但不能阻止非恶魔死亡，来源换角后裁定仍保留', async () => {
    const h = harness(['pithag', 'fanggu', 'soldier', 'villager'], [[1], 'spare-demon', [4], false]);
    await h.act();
    await h.act(2);
    expect(h.player(4).alive).toBe(true);
    await h.ctx(3).kill(h.player(4));
    expect(h.player(4).alive).toBe(false);
  });

  it('允许原本恶魔攻击时保留恶魔来源，且下个夜晚恢复普通死亡', async () => {
    const h = harness(['pithag', 'fanggu', 'soldier', 'villager', 'villager'], [[1], 'spare-demon', [4], true, [5]]);
    await h.act();
    await h.act(2);
    expect(h.player(4).alive).toBe(false);
    expect(h.state.journal.entries.find(entry => entry.event.type === 'death.resolved' && entry.event.seat === 4)?.event)
      .toMatchObject({ sourceSeat: 2, tags: ['demon-ability'], outcome: 'killed' });
    h.state.dayNumber = 2;
    await h.act(2);
    expect(h.player(5).alive).toBe(false);
  });

  it('真实夜序允许在恶魔行动前杀死尚未唤醒的新恶魔', async () => {
    const h = harness(['pithag', 'fanggu', 'villager', 'villager'], [[3], 'spare-demon', [3], [4], true]);
    await h.night();
    expect(h.player(3)).toMatchObject({ role: 'spare-demon', alive: false, alignment: 'good' });
    expect(h.player(4).alive).toBe(false);
    expect(h.state.journal.entries.filter(entry => entry.event.type === 'choice.made' && entry.event.chooserSeat === 3)).toHaveLength(0);
  });

  it('真实夜序的任意死亡规则不阻止普卡施加中毒等非死亡能力', async () => {
    const roles = ['pithag', 'fanggu', 'villager', 'barber', 'villager'];
    const h = harness(roles, [
      [3], 'pukka', [], [4], [5], false,
    ], [...roles, 'pukka']);
    await h.night();
    expect(h.player(3)).toMatchObject({ role: 'pukka', alignment: 'good' });
    expect(h.ctx(4).self.status.poisoned).toBe(true);
    expect(h.player(5).alive).toBe(true);
  });
});

describe('理发师死亡后的恶魔选择', () => {
  it.each(['barber', 'seamstress'])('rejects one target at the gateway before %s can consume the selection', async role => {
    const h = harness([role, 'fanggu', 'villager', 'villager'], [[3]]);
    if (role === 'barber') await h.ctx(2).kill(h.player(1));
    await expect(h.act()).rejects.toThrow(/scripted answer did not pass validation/);
    expect(h.state.journal.entries.some(entry => entry.event.type === 'choice.made')).toBe(false);
    expect(h.pluginStates.get(1)?.usesRemaining?.seamstress).toBeUndefined();
  });

  it('preserves the real Seamstress use on pass and resolves an exact pair', async () => {
    const h = harness(['seamstress', 'fanggu', 'villager', 'villager'], [[], [3, 4]]);
    await h.act();
    expect(h.pluginStates.get(1)?.usesRemaining?.seamstress).toBeUndefined();
    await h.act();
    expect(h.pluginStates.get(1)?.usesRemaining?.seamstress).toBe(0);
    expect(h.messages(1)).toContainEqual(expect.objectContaining({ actualMessage: {
      type: 'sameAlignment', players: [{ seat: 3 }, { seat: 4 }], yes: true,
    } }));
  });

  it('白天死亡当晚让恶魔交换两人的角色，阵营保留并可选择死者', async () => {
    const h = harness(['barber', 'fanggu', 'assassin', 'villager'], [[3, 4]]);
    h.state.phase = 'day';
    h.player(3).alive = false;
    await h.ctx(2).kill(h.player(1));
    h.state.phase = 'night';
    await h.act(1);
    expect(h.player(3)).toMatchObject({ role: 'villager', alignment: 'evil', alive: false });
    expect(h.player(4)).toMatchObject({ role: 'assassin', alignment: 'good', alive: true });
    const choice = h.state.journal.entries.find(entry => entry.event.type === 'choice.made');
    expect(choice?.event).toMatchObject({ chooserSeat: 2, selection: { seats: [3, 4] }, grantedByOther: true, choiceOperation: 'exchange' });
    // The Demon is woken by another character's ability, so this does not
    // count as a wake caused by its own ability for the Chambermaid.
    expect(h.ctx().nightAwakened).not.toContain(2);
    expect(h.ctx().nightAwakened).not.toContain(1);
  });

  it('恶魔可以拒绝交换，且同一次死亡不能重复使用', async () => {
    const h = harness(['barber', 'fanggu', 'assassin', 'villager'], [[]]);
    await h.ctx(2).kill(h.player(1));
    await h.act(1);
    await h.act(1);
    expect(h.player(3).role).toBe('assassin');
    expect(h.state.journal.entries.filter(entry => entry.event.type === 'choice.passed')).toHaveLength(1);
    expect(h.state.journal.entries.find(entry => entry.event.type === 'choice.passed')?.event)
      .toMatchObject({ choiceOperation: 'exchange', grantedByOther: true });
  });

  it('死亡时中毒不会授予恶魔换角', async () => {
    const h = harness(['barber', 'fanggu', 'assassin', 'villager']);
    await h.poison(1);
    await h.ctx(2).kill(h.player(1));
    await h.act(1);
    expect(h.state.journal.entries.filter(entry => entry.event.type === 'choice.made')).toHaveLength(0);
  });

  it('真实夜序中被恶魔杀死后，在当晚226时段完成交换', async () => {
    const h = harness(['barber', 'imp', 'assassin', 'villager'], [[1], [3, 4]]);
    h.player(3).alive = false;
    await h.night();
    expect(h.player(1).alive).toBe(false);
    expect(h.player(3)).toMatchObject({ role: 'villager', alive: false });
    expect(h.player(4)).toMatchObject({ role: 'assassin', alignment: 'good' });
  });

  it('恶魔可以交换自己，但其他恶魔不能成为交换目标', async () => {
    const h = harness(['barber', 'fanggu', 'spare-demon', 'villager'], [[2], [2, 4]]);
    await h.ctx(2).kill(h.player(1));
    await h.act();
    expect(h.player(2)).toMatchObject({ role: 'villager', alignment: 'evil' });
    expect(h.player(4)).toMatchObject({ role: 'fanggu', alignment: 'good' });
    expect(h.player(3).role).toBe('spare-demon');
  });

  it('交换认知覆盖角色后不向新持有者泄漏真实角色', async () => {
    const h = harness(['barber', 'fanggu', 'villager', 'villager'], [[3, 4]]);
    h.registry.register({ id: 'masked-fixture', team: 'outsider', hooks: { onSetup: () => ({ role: 'empath', alignment: 'good' }) } });
    await h.ctx().changeRole(h.player(3), 'masked-fixture');
    await h.ctx(2).kill(h.player(1));
    await h.act();
    expect(h.player(4).role).toBe('masked-fixture');
    expect(h.messages(4)).toContainEqual(expect.objectContaining({ actualMessage: { type: 'identity', role: 'empath', alignment: 'good' } }));
  });
});

describe('方古的整局一次外来者转化', () => {
  it('外来者不实际死亡，转为邪恶方古后旧方古才代死', async () => {
    const h = harness(['fanggu', 'saint', 'scarlet-woman', 'villager', 'villager'], [[2]]);
    await h.act();
    expect(h.player(1).alive).toBe(false);
    expect(h.player(2)).toMatchObject({ role: 'fanggu', alignment: 'evil', alive: true });
    expect(h.player(3).role).toBe('scarlet-woman');
    expect(h.messages(2)).toContainEqual(expect.objectContaining({ actualMessage: { type: 'identity', role: 'fanggu', alignment: 'evil' } }));
  });

  it('跳转次数在新方古处和角色重新进入游戏后都不会刷新', async () => {
    const h = harness(['fanggu', 'saint', 'second-outsider', 'villager'], [[2], [3], [3]]);
    await h.act(1);
    await h.act(2);
    expect(h.player(3)).toMatchObject({ role: 'second-outsider', alive: false });
    await h.ctx(2).changeRole(h.player(1), 'villager');
    await h.ctx(2).changeRole(h.player(2), 'villager');
    await h.ctx(2).changeRole(h.player(4), 'fanggu');
    await h.ctx(4).revive(h.player(3));
    await h.act(4);
    expect(h.player(3)).toMatchObject({ role: 'second-outsider', alive: false });
    expect(h.player(4)).toMatchObject({ role: 'fanggu', alive: true });
  });

  it('受保护外来者不转化也不消耗跳转次数', async () => {
    const h = harness(['fanggu', 'saint', 'second-outsider', 'tealady', 'villager'], [[2], [3]]);
    // Tea Lady neighbours are seats 3 and 5; make seat 2 another protected outsider through a real passive fixture.
    h.registry.register({ id: 'guardian', team: 'townsfolk', hooks: { passive: { deathImmunity: (_ctx, intent) => intent.target.seat === 2 } } });
    await h.ctx(4).changeRole(h.player(4), 'guardian');
    await h.act();
    expect(h.player(1).alive).toBe(true);
    expect(h.player(2)).toMatchObject({ role: 'saint', alive: true });
    await h.act();
    expect(h.player(3)).toMatchObject({ role: 'fanggu', alignment: 'evil', alive: true });
    expect(h.player(1).alive).toBe(false);
  });

  it('条件免死和目标自己的替死钩子都先于外来者跳转', async () => {
    const h = harness(['fanggu', 'second-outsider', 'villager'], [[2], [2], [2]]);
    h.registry.register({ id: 'second-outsider', team: 'outsider', hooks: { onPreventDeath: async () => true } });
    await h.act();
    expect(h.player(2)).toMatchObject({ role: 'second-outsider', alive: true });
    h.registry.register({ id: 'second-outsider', team: 'outsider', hooks: { onWillDeath: async () => true } });
    await h.act();
    expect(h.player(1).alive).toBe(true);
    h.registry.register({ id: 'second-outsider', team: 'outsider', hooks: {} });
    await h.act();
    expect(h.player(1).alive).toBe(false);
    expect(h.player(2)).toMatchObject({ role: 'fanggu', alive: true, alignment: 'evil' });
  });

  it('中毒时不能杀人或消耗跳转，恢复健康后仍可跳转', async () => {
    const h = harness(['fanggu', 'saint', 'villager'], [[2], [2]]);
    await h.poison(1);
    await h.act();
    expect(h.player(2)).toMatchObject({ role: 'saint', alive: true });
    await h.ctx().update(draft => { draft.effects.purify(1, 'poisoned'); });
    await h.act();
    expect(h.player(2)).toMatchObject({ role: 'fanggu', alive: true });
  });

  it('真实夜序中跳转后的新方古当夜不能追加第二次攻击', async () => {
    const h = harness(['fanggu', 'saint', 'villager', 'villager'], [[2]]);
    await h.night();
    expect(h.player(1).alive).toBe(false);
    expect(h.player(2)).toMatchObject({ role: 'fanggu', alignment: 'evil', alive: true });
    expect(h.player(3).alive).toBe(true);
    expect(h.state.journal.entries.filter(entry => entry.event.type === 'choice.made')).toHaveLength(1);
  });

  it('四个新角色可加入完整官方注册表而不造成夜间槽位冲突', () => {
    const all = new Map([...officialCharacters, ...plugins].map(plugin => [plugin.id, plugin]));
    expect(() => assertCharacterContracts([...all.values()])).not.toThrow();
  });
});
