import { describe, expect, it } from 'vitest';
import {
  createContextFactory,
  createDeathResolver,
  evaluateWinCondition,
  statusOf,
  type ContextFactory,
  type NightContext,
  type Player,
  type PluginState,
} from '@ticktale/core';
import { createStubDecisionGateway } from '@ticktale/core/testing';
import { testPlayer, testState } from '../../core/test/night-test-kit.js';
import {
  acrobat,
  createCharacterRegistry,
  heretic,
  klutz,
  moonchild,
  officialCharacters,
  sweetheart,
} from '../src/index.js';

const random = {
  next: () => 0,
  int: (minInclusive: number) => minInclusive,
  pick: <T>(items: readonly T[]) => items[0]!,
  shuffle: <T>(items: readonly T[]) => items,
};

function harness(players: readonly Player[], answers: readonly unknown[] = []) {
  const state = testState('night', 0, [...players]);
  const registry = createCharacterRegistry(officialCharacters);
  const gateway = createStubDecisionGateway(answers, { autoConfirm: true });
  let factory!: ContextFactory;
  const deathResolver = createDeathResolver(state, {
    registry, buildContext: (player) => factory.buildContext(player),
  });
  const pluginStates = new Map<number, PluginState>(state.players.map((player) => [player.seat, {}]));
  factory = createContextFactory({
    state, registry, gateway, deathResolver, pluginStates, random,
  });
  const playerAt = (seat: number): Player => state.players.find((player) => player.seat === seat)!;
  const nightFor = (seat: number, role: string, nightNumber = 2): NightContext =>
    factory.buildNightContext({
      owner: playerAt(seat), role, nightNumber,
      night: { insert() {}, suppress() {}, suppressWake() {}, awaken() {} },
    });
  const afflict = async (seat: number, kind: 'drunk' | 'poisoned'): Promise<void> => {
    const ctx = factory.buildContext(playerAt(seat));
    await ctx.update((draft) => {
      draft.effects.create({ target: seat, kind });
    });
  };
  const wins = (trigger: 'death' | 'execution' | 'dawn' | 'dusk' | 'publicClaim') =>
    evaluateWinCondition(state, {
      registry, buildContext: (player) => factory.buildContext(player),
    }, { trigger });
  return { state, gateway, factory, playerAt, nightFor, afflict, wins };
}

describe('月之子', () => {
  it('死亡时选到善良玩家，下一夜落在对应时段处决', async () => {
    const h = harness([
      testPlayer(1, { role: 'moonchild', alive: false }),
      testPlayer(2, { role: 'soldier' }),
      testPlayer(3, { role: 'imp', alignment: 'evil' }),
    ], [[2]]);
    const dead = h.playerAt(1);
    await moonchild.hooks.onDeath!(h.factory.buildContext(dead), {
      player: { seat: 1, alive: false }, tags: ['execution'], sourceSeat: null, phase: 'day',
    });
    expect(h.playerAt(2).alive).toBe(true);

    await moonchild.hooks.onNight!(h.nightFor(1, 'moonchild'));
    expect(h.playerAt(2).alive).toBe(false);
    expect((h.factory.buildContext(dead).state as Record<string, unknown>).moonchild).toBeUndefined();
  });

  it('选到邪恶玩家只记录选择，不落待结算的刀', async () => {
    const h = harness([
      testPlayer(1, { role: 'moonchild', alive: false }),
      testPlayer(2, { role: 'soldier' }),
      testPlayer(3, { role: 'imp', alignment: 'evil' }),
    ], [[3]]);
    const dead = h.playerAt(1);
    await moonchild.hooks.onDeath!(h.factory.buildContext(dead), {
      player: { seat: 1, alive: false }, tags: ['execution'], sourceSeat: null, phase: 'day',
    });
    expect((h.factory.buildContext(dead).state as Record<string, unknown>).moonchild).toBeUndefined();
    await moonchild.hooks.onNight!(h.nightFor(1, 'moonchild'));
    expect(h.playerAt(3).alive).toBe(true);
  });

  it('醉毒时不提问也不记录', async () => {
    const h = harness([
      testPlayer(1, { role: 'moonchild', alive: false }),
      testPlayer(2, { role: 'soldier' }),
    ]);
    await h.afflict(1, 'poisoned');
    const dead = h.playerAt(1);
    await moonchild.hooks.onDeath!(h.factory.buildContext(dead), {
      player: { seat: 1, alive: false }, tags: ['execution'], sourceSeat: null, phase: 'day',
    });
    expect((h.factory.buildContext(dead).state as Record<string, unknown>).moonchild).toBeUndefined();
  });
});

describe('呆瓜', () => {
  it('选到邪恶玩家后，死亡判定改为对方阵营获胜', async () => {
    const h = harness([
      testPlayer(1, { role: 'klutz', alive: false }),
      testPlayer(2, { role: 'soldier' }),
      testPlayer(3, { role: 'imp', alignment: 'evil' }),
    ], [[3]]);
    const dead = h.playerAt(1);
    await klutz.hooks.onDeath!(h.factory.buildContext(dead), {
      player: { seat: 1, alive: false }, tags: ['execution'], sourceSeat: null, phase: 'day',
    });
    await expect(h.wins('execution')).resolves.toMatchObject({
      verdict: { winner: 'evil', reason: 'klutz-evil-choice' },
    });
    await expect(h.wins('dawn')).resolves.toMatchObject({
      verdict: { winner: 'evil', reason: 'klutz-evil-choice' },
    });
  });

  it('选到善良玩家不落败', async () => {
    const h = harness([
      testPlayer(1, { role: 'klutz', alive: false }),
      testPlayer(2, { role: 'soldier' }),
      testPlayer(3, { role: 'imp', alignment: 'evil' }),
    ], [[2]]);
    const dead = h.playerAt(1);
    await klutz.hooks.onDeath!(h.factory.buildContext(dead), {
      player: { seat: 1, alive: false }, tags: ['execution'], sourceSeat: null, phase: 'day',
    });
    await expect(h.wins('execution')).resolves.toMatchObject({ verdict: null });
  });

  it('醉毒时不落旗', async () => {
    const h = harness([
      testPlayer(1, { role: 'klutz', alive: false }),
      testPlayer(2, { role: 'imp', alignment: 'evil' }),
    ], [[2]]);
    await h.afflict(1, 'drunk');
    const dead = h.playerAt(1);
    await klutz.hooks.onDeath!(h.factory.buildContext(dead), {
      player: { seat: 1, alive: false }, tags: ['execution'], sourceSeat: null, phase: 'day',
    });
    await expect(h.wins('execution')).resolves.toMatchObject({ verdict: null });
  });

  it('死亡保留旗子，换角色才清掉', async () => {
    const h = harness([
      testPlayer(1, { role: 'klutz', alive: false }),
      testPlayer(2, { role: 'imp', alignment: 'evil' }),
    ], [[2]]);
    const dead = h.playerAt(1);
    await klutz.hooks.onDeath!(h.factory.buildContext(dead), {
      player: { seat: 1, alive: false }, tags: ['execution'], sourceSeat: null, phase: 'day',
    });
    await klutz.hooks.onAbilityLost!(h.factory.buildContext(dead), { reason: 'death' });
    await expect(h.wins('execution')).resolves.toMatchObject({
      verdict: { winner: 'evil', reason: 'klutz-evil-choice' },
    });
    await klutz.hooks.onAbilityLost!(h.factory.buildContext(dead), { reason: 'roleChange' });
    await expect(h.wins('execution')).resolves.toMatchObject({ verdict: null });
  });
});

describe('心上人', () => {
  it('死亡后由说书人选一名玩家永久醉酒', async () => {
    const h = harness([
      testPlayer(1, { role: 'sweetheart', alive: false }),
      testPlayer(2, { role: 'soldier' }),
    ], [[2]]);
    const dead = h.playerAt(1);
    await sweetheart.hooks.onDeath!(h.factory.buildContext(dead), {
      player: { seat: 1, alive: false }, tags: ['execution'], sourceSeat: null, phase: 'day',
    });
    expect(statusOf(h.playerAt(2)).drunk).toBe(true);
    expect(h.playerAt(2).alive).toBe(true);
  });

  it('醉毒时不施加醉酒', async () => {
    const h = harness([
      testPlayer(1, { role: 'sweetheart', alive: false }),
      testPlayer(2, { role: 'soldier' }),
    ]);
    await h.afflict(1, 'drunk');
    const dead = h.playerAt(1);
    await sweetheart.hooks.onDeath!(h.factory.buildContext(dead), {
      player: { seat: 1, alive: false }, tags: ['execution'], sourceSeat: null, phase: 'day',
    });
    expect(statusOf(h.playerAt(2)).drunk).toBe(false);
  });
});

describe('杂技演员', () => {
  it('善良邻居醉酒时在夜晚死亡', async () => {
    const h = harness([
      testPlayer(1, { role: 'acrobat' }),
      testPlayer(2, { role: 'soldier' }),
      testPlayer(3, { role: 'imp', alignment: 'evil' }),
      testPlayer(4, { role: 'chef' }),
    ]);
    await h.afflict(2, 'drunk');
    await acrobat.hooks.onNight!(h.nightFor(1, 'acrobat'));
    expect(h.playerAt(1).alive).toBe(false);
  });

  it('邪恶邻居醉酒不触发，邻居中毒同样触发', async () => {
    const h = harness([
      testPlayer(1, { role: 'acrobat' }),
      testPlayer(2, { role: 'imp', alignment: 'evil' }),
      testPlayer(3, { role: 'soldier' }),
    ]);
    await h.afflict(2, 'drunk');
    await acrobat.hooks.onNight!(h.nightFor(1, 'acrobat'));
    expect(h.playerAt(1).alive).toBe(true);

    await h.afflict(3, 'poisoned');
    await acrobat.hooks.onNight!(h.nightFor(1, 'acrobat'));
    expect(h.playerAt(1).alive).toBe(false);
  });

  it('自身醉毒时不落刀', async () => {
    const h = harness([
      testPlayer(1, { role: 'acrobat' }),
      testPlayer(2, { role: 'soldier' }),
      testPlayer(3, { role: 'imp', alignment: 'evil' }),
    ]);
    await h.afflict(1, 'drunk');
    await h.afflict(2, 'drunk');
    await acrobat.hooks.onNight!(h.nightFor(1, 'acrobat'));
    expect(h.playerAt(1).alive).toBe(true);
  });
});

describe('异端分子', () => {
  it('对调已有结论，死者照常生效', async () => {
    const h = harness([
      testPlayer(1, { role: 'heretic', alive: false }),
      testPlayer(2, { role: 'soldier' }),
    ]);
    const ctx = h.factory.buildContext(h.playerAt(1));
    expect(heretic.hooks.winCondition!(ctx, {
      trigger: 'dawn', current: { winner: 'good', reason: 'all-demons-dead' },
    })).toEqual({ winner: 'evil', reason: 'heretic-inverted' });
    expect(heretic.hooks.winCondition!(ctx, {
      trigger: 'dawn', current: null,
    })).toBeNull();
  });

  it('经胜负判定链改写基础结论', async () => {
    const h = harness([
      testPlayer(1, { role: 'heretic', alive: false }),
      testPlayer(2, { role: 'soldier' }),
    ]);
    const outcome = await evaluateWinCondition(h.state, {
      registry: createCharacterRegistry(officialCharacters),
      buildContext: (player) => h.factory.buildContext(player),
    }, { trigger: 'dusk', base: { winner: 'good', reason: 'base' } });
    expect(outcome).toEqual({
      deferred: false,
      verdict: { winner: 'evil', reason: 'heretic-inverted' },
    });
  });

  it('醉毒时不改写', async () => {
    const h = harness([
      testPlayer(1, { role: 'heretic' }),
      testPlayer(2, { role: 'soldier' }),
    ]);
    await h.afflict(1, 'drunk');
    const ctx = h.factory.buildContext(h.playerAt(1));
    expect(heretic.hooks.winCondition!(ctx, {
      trigger: 'dawn', current: { winner: 'good', reason: 'all-demons-dead' },
    })).toBeNull();
  });
});
