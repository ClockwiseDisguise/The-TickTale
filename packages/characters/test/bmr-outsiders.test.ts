import { describe, expect, it } from 'vitest';
import {
  createContextFactory,
  createDeathResolver,
  type ContextFactory,
  type DecisionGateway,
  type NightContext,
  type Player,
  type PluginState,
} from '@ticktale/core';
import { createStubDecisionGateway } from '@ticktale/core/testing';
import { testPlayer, testState } from '../../core/test/night-test-kit.js';
import {
  createCharacterRegistry,
  moonchild,
  officialCharacters,
  tinker,
} from '../src/index.js';

const random = {
  next: () => 0,
  int: (minInclusive: number) => minInclusive,
  pick: <T,>(items: readonly T[]) => items[0]!,
  shuffle: <T,>(items: readonly T[]) => items,
};

const noNight = { insert() {}, suppress() {}, suppressWake() {}, awaken() {} };

function harness(
  players: readonly Player[],
  answers: readonly unknown[] = [],
  gatewayOverride?: DecisionGateway,
) {
  const state = testState('night', 0, [...players]);
  const registry = createCharacterRegistry(officialCharacters);
  const gateway = gatewayOverride ?? createStubDecisionGateway(answers, { autoConfirm: true });
  let factory!: ContextFactory;
  const deathResolver = createDeathResolver(state, {
    registry,
    buildContext: (player) => factory.buildContext(player),
  });
  const pluginStates = new Map<number, PluginState>(state.players.map((player) => [player.seat, {}]));
  factory = createContextFactory({
    state, registry, gateway, deathResolver, pluginStates, random,
  });
  const playerAt = (seat: number): Player => state.players.find((player) => player.seat === seat)!;
  const nightFor = (seat: number, role: string, nightNumber = 2): NightContext =>
    factory.buildNightContext({
      owner: playerAt(seat), role, nightNumber, night: noNight,
    });
  const afflict = async (seat: number, kind: 'drunk' | 'poisoned'): Promise<void> => {
    const ctx = factory.buildContext(playerAt(seat));
    await ctx.update((draft) => {
      draft.effects.create({ target: seat, kind });
    });
  };
  const flush = async (): Promise<void> => {
    for (let index = 0; index < 10; index++) {
      await new Promise((resolve) => setTimeout(resolve, 0));
    }
  };
  return { state, gateway, factory, playerAt, nightFor, afflict, flush };
}

describe('修补匠', () => {

  it('说书人选择执行时死亡，留空则保持存活', async () => {
    const killed = harness([
      testPlayer(1, { role: 'tinker' }),
      testPlayer(2, { role: 'soldier' }),
    ], [[1]]);
    await tinker.hooks.onNight!(killed.nightFor(1, 'tinker'));
    expect(killed.playerAt(1).alive).toBe(false);

    const spared = harness([
      testPlayer(1, { role: 'tinker' }),
      testPlayer(2, { role: 'soldier' }),
    ], [[]]);
    await tinker.hooks.onNight!(spared.nightFor(1, 'tinker'));
    expect(spared.playerAt(1).alive).toBe(true);
  });

  it('醉毒时不询问说书人', async () => {
    const h = harness([
      testPlayer(1, { role: 'tinker' }),
      testPlayer(2, { role: 'soldier' }),
    ]);
    await h.afflict(1, 'poisoned');
    await tinker.hooks.onNight!(h.nightFor(1, 'tinker'));
    expect(h.playerAt(1).alive).toBe(true);
  });
});

describe('月之子', () => {
  const recordOf = (h: ReturnType<typeof harness>, seat: number) =>
    (h.factory.buildContext(h.playerAt(seat)).state as Record<string, unknown>).moonchild;
  const claim = (h: ReturnType<typeof harness>, target: number, intentId = 'moonchild-claim') =>
    moonchild.hooks.onPublicClaim!(h.factory.buildContext(h.playerAt(1)), {
      player: { seat: 1, alive: false },
      claim: { type: 'moonchild', target, intentId },
    });

  it('夜间死亡不在当晚提问：死后的第一个白天才开放公开选择，善良目标当晚 218 死亡', async () => {
    const h = harness([
      testPlayer(1, { role: 'moonchild', alive: false }),
      testPlayer(2, { role: 'soldier' }),
      testPlayer(3, { role: 'imp', alignment: 'evil' }),
    ]);
    const dead = h.playerAt(1);
    await moonchild.hooks.onDeath!(h.factory.buildContext(dead), {
      player: { seat: 1, alive: false }, tags: ['demon-ability'], sourceSeat: 3, phase: 'night',
    });
    expect(h.playerAt(2).alive).toBe(true);
    expect(recordOf(h, 1)).toEqual({});

    // 同一个夜晚的 218 时段不补刀：选择窗口还没到。
    await moonchild.hooks.onNight!(h.nightFor(1, 'moonchild'));
    expect(h.playerAt(2).alive).toBe(true);
    expect(recordOf(h, 1)).toEqual({});

    await moonchild.hooks.onDawn!(h.factory.buildContext(dead), {});
    expect(recordOf(h, 1)).toEqual({ offered: true });
    await claim(h, 2);
    expect(recordOf(h, 1)).toEqual({ offered: true, resolved: true, targetSeat: 2 });
    expect(h.playerAt(2).alive).toBe(true);

    await moonchild.hooks.onNight!(h.nightFor(1, 'moonchild'));
    expect(h.playerAt(2).alive).toBe(false);
    expect(recordOf(h, 1)).toBeUndefined();
  });

  it('白天死亡当场开放公开选择，结果留到当晚 218 结算', async () => {
    const h = harness([
      testPlayer(1, { role: 'moonchild', alive: false }),
      testPlayer(2, { role: 'soldier' }),
    ]);
    const dead = h.playerAt(1);
    await moonchild.hooks.onDeath!(h.factory.buildContext(dead), {
      player: { seat: 1, alive: false }, tags: ['execution'], sourceSeat: null, phase: 'day',
    });
    expect(recordOf(h, 1)).toEqual({ offered: true });
    await claim(h, 2);
    expect(recordOf(h, 1)).toEqual({ offered: true, resolved: true, targetSeat: 2 });
    expect(h.playerAt(2).alive).toBe(true);

    await moonchild.hooks.onNight!(h.nightFor(1, 'moonchild'));
    expect(h.playerAt(2).alive).toBe(false);
    expect(recordOf(h, 1)).toBeUndefined();
  });

  it.each([2, 3])('白天未声明时由说书人代选 %i 号，只有善良目标在当晚死亡', async target => {
    const h = harness([
      testPlayer(1, { role: 'moonchild', alive: false }),
      testPlayer(2, { role: 'soldier' }),
      testPlayer(3, { role: 'imp', alignment: 'evil' }),
    ], [[target]]);
    const dead = h.playerAt(1);
    await moonchild.hooks.onDeath!(h.factory.buildContext(dead), {
      player: { seat: 1, alive: false }, tags: ['demon-ability'], sourceSeat: 3, phase: 'night',
    });
    await moonchild.hooks.onDawn!(h.factory.buildContext(dead), {});
    expect(recordOf(h, 1)).toEqual({ offered: true });

    await moonchild.hooks.onDusk!(h.factory.buildContext(dead), {});
    expect(recordOf(h, 1)).toEqual({ offered: true, resolved: true, ...(target === 2 ? { targetSeat: 2 } : {}) });
    expect(h.playerAt(2).alive).toBe(true);

    await moonchild.hooks.onNight!(h.nightFor(1, 'moonchild'));
    expect(h.playerAt(2).alive).toBe(target !== 2);
    expect(h.playerAt(3).alive).toBe(true);
    expect(recordOf(h, 1)).toBeUndefined();
  });

  it('只认本人发出的月之子声明，且同一窗口重复声明不会改写已落定的选择', async () => {
    const h = harness([
      testPlayer(1, { role: 'moonchild', alive: false }),
      testPlayer(2, { role: 'soldier' }),
      testPlayer(3, { role: 'imp', alignment: 'evil' }),
    ]);
    const dead = h.playerAt(1);
    await moonchild.hooks.onDeath!(h.factory.buildContext(dead), {
      player: { seat: 1, alive: false }, tags: ['execution'], sourceSeat: null, phase: 'day',
    });
    const other = h.playerAt(2);
    await moonchild.hooks.onPublicClaim!(h.factory.buildContext(other), {
      player: { seat: 2, alive: true },
      claim: { type: 'moonchild', target: 3, intentId: 'other-claim' },
    });
    expect(recordOf(h, 1)).toEqual({ offered: true });
    await claim(h, 2, 'first');
    await claim(h, 3, 'second');
    await moonchild.hooks.onDusk!(h.factory.buildContext(dead), {});
    expect(recordOf(h, 1)).toEqual({ offered: true, resolved: true, targetSeat: 2 });
  });

  it('选到邪恶目标时不落待结算的刀', async () => {
    const h = harness([
      testPlayer(1, { role: 'moonchild', alive: false }),
      testPlayer(2, { role: 'soldier' }),
      testPlayer(3, { role: 'imp', alignment: 'evil' }),
    ]);
    const dead = h.playerAt(1);
    await moonchild.hooks.onDeath!(h.factory.buildContext(dead), {
      player: { seat: 1, alive: false }, tags: ['demon-ability'], sourceSeat: 3, phase: 'night',
    });
    await moonchild.hooks.onDawn!(h.factory.buildContext(dead), {});
    await claim(h, 3);
    await moonchild.hooks.onDusk!(h.factory.buildContext(dead), {});
    expect(recordOf(h, 1)).toEqual({ offered: true, resolved: true });

    await moonchild.hooks.onNight!(h.nightFor(1, 'moonchild'));
    expect(h.playerAt(3).alive).toBe(true);
    expect(recordOf(h, 1)).toBeUndefined();
  });

  it('醉毒时不开放选择也不记录', async () => {
    const h = harness([
      testPlayer(1, { role: 'moonchild', alive: false }),
      testPlayer(2, { role: 'soldier' }),
    ]);
    await h.afflict(1, 'drunk');
    const dead = h.playerAt(1);
    await moonchild.hooks.onDeath!(h.factory.buildContext(dead), {
      player: { seat: 1, alive: false }, tags: ['execution'], sourceSeat: null, phase: 'day',
    });
    await moonchild.hooks.onDawn!(h.factory.buildContext(dead), {});
    await claim(h, 2);
    await moonchild.hooks.onDusk!(h.factory.buildContext(dead), {});
    expect(recordOf(h, 1)).toBeUndefined();
    expect(h.playerAt(2).alive).toBe(true);
  });

  it('换角色清掉待结算记录，死亡本身保留记录', async () => {
    const h = harness([
      testPlayer(1, { role: 'moonchild', alive: false }),
      testPlayer(2, { role: 'soldier' }),
    ]);
    const dead = h.playerAt(1);
    await moonchild.hooks.onDeath!(h.factory.buildContext(dead), {
      player: { seat: 1, alive: false }, tags: ['demon-ability'], sourceSeat: 3, phase: 'night',
    });
    await moonchild.hooks.onAbilityLost!(h.factory.buildContext(dead), { reason: 'death' });
    expect(recordOf(h, 1)).toEqual({});

    await moonchild.hooks.onAbilityLost!(h.factory.buildContext(dead), { reason: 'roleChange' });
    expect(recordOf(h, 1)).toBeUndefined();
  });
});
