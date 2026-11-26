import { describe, expect, it } from 'vitest';
import {
  createContextFactory, createDeathResolver, createDecisionGateway, journalEntriesFor, recordGameEvent, runNight,
  type CharacterPlugin, type ContextFactory, type DecisionGateway, type EffectId, type GameState,
  type NightContext, type Player, type PluginState,
} from '@ticktale/core';
import { createStubDecisionGateway } from '@ticktale/core/testing';
import { createCharacterRegistry } from '../src/registry.js';
import { professor } from '../src/townsfolk/professor.js';
import { spy } from '../src/minions/spy.js';
import { fool } from '../src/townsfolk/fool.js';
import { chef } from '../src/townsfolk/chef.js';

function harness(answers: readonly unknown[], gateway?: DecisionGateway, extras: readonly CharacterPlugin[] = []) {
  const players: Player[] = ['professor', 'target', 'outsider', 'minion', 'demon', 'controller'].map((role, index) => ({
    seat: index + 1, role, alignment: index === 3 || index === 4 ? 'evil' : 'good',
    alive: index === 0 || index === 5, votes: 1, status: { effects: [] },
  }));
  const state: GameState = {
    gameId: 'professor' as GameState['gameId'], players, setup: { spectatorVisibility: 'public' },
    phase: 'night', dayNumber: 1, status: 'running', verdict: null,
    dayState: { nominations: [], pendingExecution: null, executedToday: false, dayEnded: false },
    journal: { entries: [], revealed: false },
  };
  for (const seat of [2, 3, 4, 5]) recordGameEvent(state, { audience: { kind: 'public' }, event: { type: 'life.announced', seat, alive: false } });
  const registry = createCharacterRegistry([professor, spy, fool, chef,
    { id: 'target', team: 'townsfolk', hooks: {} }, { id: 'controller', team: 'townsfolk', hooks: {} },
    { id: 'outsider', team: 'outsider', hooks: {} }, { id: 'minion', team: 'minion', hooks: {} },
    { id: 'demon', team: 'demon', hooks: {} }, ...extras,
  ]);
  let contexts: ContextFactory;
  const pluginStates = new Map<number, PluginState>(players.map(player => [player.seat, {}]));
  const death = createDeathResolver(state, { registry, buildContext: player => contexts.buildContext(player) });
  contexts = createContextFactory({
    state, registry, pluginStates, deathResolver: death, gateway: gateway ?? createStubDecisionGateway(answers, { autoConfirm: true }),
    random: { next: () => 0, int: min => min, pick: items => items[0]!, shuffle: items => items },
  });
  const player = (seat: number) => players[seat - 1]!;
  const ctx = (seat = 1) => contexts.buildContext(player(seat));
  const nightCtx = (): NightContext => contexts.buildNightContext({
    owner: player(1), role: 'professor', nightNumber: 2,
    night: { insert() {}, suppress() {}, suppressWake() {}, awaken() {} },
  });
  const act = () => professor.hooks.onNight!(nightCtx());
  const night = () => runNight(state, { registry, buildContext: request => contexts.buildNightContext(request) });
  const afflict = async (kind: 'drunk' | 'poisoned') => {
    let effectId!: EffectId;
    await ctx(6).update(draft => { effectId = draft.effects.create({ target: 1, kind }); });
    return () => ctx(6).update(draft => draft.effects.end(effectId));
  };
  const selected = () => state.journal.entries.filter(entry => entry.event.type === 'choice.made' || entry.event.type === 'choice.passed');
  const consumed = () => ctx().state.usesRemaining?.professor;
  const choicesVisibleTo = (seat: number) => journalEntriesFor(state.journal, { kind: 'player', seat }).filter(entry => entry.event.type === 'choice.made' || entry.event.type === 'choice.passed');
  return { state, player, ctx, nightCtx, act, night, afflict, selected, consumed, choicesVisibleTo, pluginStates };
}

describe('教授的一次性公开死者复活', () => {
  it('选择公开死亡的镇民，确认后经真实宿主复活并永久消耗', async () => {
    const h = harness([[2]]);
    await h.act();
    expect(h.player(2).alive).toBe(true);
    expect(h.consumed()).toBe(0);
    await h.act();
    expect(h.selected()).toHaveLength(1);
    expect(h.state.journal.entries.filter(entry => entry.event.type === 'life.changed' && entry.event.alive)).toHaveLength(1);
  });

  it('放弃不消耗，下一夜仍可使用', async () => {
    const h = harness([[], [2]]);
    await h.act();
    expect(h.consumed() ?? 1).toBe(1);
    expect(h.player(2).alive).toBe(false);
    await h.act();
    expect(h.player(2).alive).toBe(true);
    expect(h.consumed()).toBe(0);
  });

  it.each([3, 4, 5])('选择非镇民死者%s也消耗，不能复活', async seat => {
    const h = harness([[seat]]);
    await h.act();
    expect(h.player(seat).alive).toBe(false);
    expect(h.consumed()).toBe(0);
    await h.act();
    expect(h.selected()).toHaveLength(1);
  });

  it.each(['drunk', 'poisoned'] as const)('%s 时照常选人并消耗，恢复后不能补复活', async kind => {
    const h = harness([[2]]);
    const recover = await h.afflict(kind);
    await h.act();
    expect(h.selected()).toHaveLength(1);
    expect(h.consumed()).toBe(0);
    expect(h.player(2).alive).toBe(false);
    await recover();
    await h.act();
    expect(h.player(2).alive).toBe(false);
  });

  it('模拟教授只消耗模拟记忆，不复活真实玩家', async () => {
    const h = harness([[2]]);
    const simulated = () => Object.assign(h.nightCtx().simulate('professor', ['simulation']), { nightNumber: 2 });
    await professor.hooks.onNight!(simulated());
    expect(simulated().state.usesRemaining?.professor).toBe(0);
    expect(h.consumed()).toBeUndefined();
    expect(h.player(2).alive).toBe(false);
    await professor.hooks.onNight!(simulated());
    expect(h.selected()).toHaveLength(1);
  });

  it('按角色登记复活被当作镇民的间谍，保持其真实角色与邪恶阵营', async () => {
    const h = harness([[4], { role: 'target', team: 'townsfolk' }]);
    h.player(4).role = 'spy';
    await h.act();
    expect(h.player(4).alive).toBe(true);
    expect(h.player(4).role).toBe('spy');
    expect(h.player(4).alignment).toBe('evil');
    expect(h.consumed()).toBe(0);
  });

  it('登记仍是间谍时不能复活，但同样消耗', async () => {
    const h = harness([[4], { role: 'spy', team: 'minion' }]);
    h.player(4).role = 'spy';
    await h.act();
    expect(h.player(4).alive).toBe(false);
    expect(h.consumed()).toBe(0);
  });

  it('公开假死但实际仍活的恶魔可被选中，消耗机会而没有真实复活', async () => {
    const h = harness([[5]]);
    h.player(5).alive = true;
    h.player(5).registeredDead = true;
    await h.act();
    expect(h.player(5).alive).toBe(true);
    expect(h.player(5).registeredDead).toBe(true);
    expect(h.consumed()).toBe(0);
    expect(h.selected()).toHaveLength(1);
    expect(h.state.journal.entries.filter(entry => entry.event.type === 'life.changed' && entry.event.alive)).toHaveLength(0);
  });

  it('没有公开死者就不醒，不打开无解选择', async () => {
    const h = harness([]);
    h.state.journal.entries = [];
    await h.night();
    expect(h.selected()).toHaveLength(0);
    expect(h.consumed() ?? 1).toBe(1);
    expect(h.ctx().nightAwakened).not.toContain(1);
    expect(h.state.journal.entries.filter(entry => entry.event.type === 'action.started')).toHaveLength(0);
  });

  it('不能选择仍活着的玩家', async () => {
    await expect(harness([[6]]).act()).rejects.toThrow();
  });

  it('不能选择当夜已死但尚未公布死亡的玩家', async () => {
    const h = harness([[2]]);
    h.state.journal.entries = h.state.journal.entries.filter(entry => entry.event.type !== 'life.announced' || entry.event.seat !== 2);
    await expect(h.act()).rejects.toThrow();
  });

  it('不能选择当夜被他人复活、尚未公布复活的玩家', async () => {
    const h = harness([[2]]);
    await h.ctx(6).revive({ seat: 2, alive: false });
    await expect(h.act()).rejects.toThrow();
  });

  it('正式确认前不复活也不消耗，确认后重新检查来源状态', async () => {
    const gateway = createDecisionGateway();
    const h = harness([], gateway);
    const action = h.act();
    expect(gateway.pending()[0]).toMatchObject({ kind: 'choose', ownerSeat: 1 });
    gateway.answer(gateway.pending()[0]!.id, [2]);
    await expect.poll(() => gateway.pending()[0]?.kind).toBe('storyteller');
    expect(gateway.pending()[0]!.question).toMatchObject({ form: { type: 'confirmation' }, reference: { targets: [2] } });
    expect(h.consumed()).toBeUndefined();
    expect(h.player(2).alive).toBe(false);
    await h.afflict('poisoned');
    gateway.answer(gateway.pending()[0]!.id, { confirmed: true });
    await action;
    expect(h.consumed()).toBe(0);
    expect(h.player(2).alive).toBe(false);
  });

  it('复活已用过能力的镇民时恢复次数，保留其他角色设置', async () => {
    const h = harness([[2]]);
    h.player(2).role = 'fool';
    await h.ctx(2).update(draft => {
      draft.state.usesRemaining = { fool: 0 };
      draft.state.fixedSetup = { seat: 5 };
    });
    await h.act();
    expect(h.player(2).alive).toBe(true);
    expect(h.ctx(2).state.usesRemaining?.fool ?? 1).toBe(1);
    expect(h.ctx(2).state.fixedSetup).toEqual({ seat: 5 });
  });

  it('真实夜间管线会让复活的首夜专属角色重新获知信息', async () => {
    const h = harness([[2]]);
    h.player(2).role = 'chef';
    await h.night();
    expect(h.player(2).alive).toBe(true);
    expect(h.state.journal.entries.filter(entry => entry.event.type === 'information.received' && entry.event.recipientSeat === 2)).toHaveLength(1);
  });

  it('只把选择给本人，目标和普通旁观者不获知复活来源', async () => {
    const h = harness([[2]]);
    await h.act();
    expect(h.choicesVisibleTo(1)).toHaveLength(1);
    expect(h.choicesVisibleTo(2)).toHaveLength(0);
    expect(journalEntriesFor(h.state.journal, { kind: 'spectator', fullTruth: false }).map(entry => entry.event.type)).toEqual(['life.announced', 'life.announced', 'life.announced', 'life.announced']);
    expect(h.state.journal.entries.filter(entry => entry.event.type === 'information.received')).toEqual([]);
  });
});
