import { describe, expect, it } from 'vitest';
import { applyMalady } from '../src/domain/status.js';
import type { PlayerStatus } from '../src/domain/status.js';
import type { Player } from '../src/domain/player.js';
import type { PlayerRef } from '../src/perception/player-ref.js';
import type {
  ChooseContext,
  KillOptions,
  LearnQuery,
  PluginContext,
} from '../src/plugin/plugin-context.js';
import type { NightControl } from '../src/night/night-control.js';
import type { RandomSource } from '../src/ports/random-source.js';
import type { NightContext } from '../src/night/night-context.js';
import { applyStatusModifiers } from '../src/status/apply-status-modifiers.js';
import { createMaladyActions } from '../src/status/malady-actions.js';
import { StatusQueryError } from '../src/status/status-resolver.js';
import { DeathPipelineError } from '../src/death/death-errors.js';
import { RevivalError } from '../src/revival/revival-actions.js';
import { RoleChangeError } from '../src/rules/role-change.js';
import { FakeInfoError, fakeStatusSchema } from '../src/storyteller/fake-info.js';
import { createStubStoryteller } from '../src/testing/stub-storyteller.js';
import type { StubStoryteller } from '../src/testing/stub-storyteller.js';
import { testPlayer, testState } from './night-test-kit.js';

/**
 * 状态修饰层（Architecture.md §7）的测试。说书人一律用脚本化替身
 * （testing/stub-storyteller），答案预先写死。
 */

interface Interactions {
  readonly learned: LearnQuery[];
  readonly kills: Array<{ target: PlayerRef; options?: KillOptions }>;
  readonly revives: PlayerRef[];
  readonly roleChanges: Array<{ target: PlayerRef; role: string }>;
  /** 内层 `query.status`（登记应答链）被问过的目标，按顺序。 */
  readonly statusQueries: PlayerRef[];
}

function makeContext(
  owner: Player,
  storyteller: StubStoryteller,
  registeredStatus: (target: PlayerRef) => PlayerStatus = (target) => ({
    alive: target.alive,
    drunk: false,
    poisoned: false,
  }),
  players: readonly PlayerRef[] = [{ seat: owner.seat, alive: owner.alive }],
): { ctx: PluginContext; interactions: Interactions } {
  const interactions: Interactions = {
    learned: [],
    kills: [],
    revives: [],
    roleChanges: [],
    statusQueries: [],
  };
  const ctx: PluginContext = {
    self: {
      seat: owner.seat,
      alive: owner.alive,
      role: owner.role,
      team: 'townsfolk',
      alignment: owner.alignment,
    },
    players: [...players],
    query: {
      roles: async () => [],
      perceive: async () => {
        throw new Error('perceive is not wired in this fixture');
      },
      truePerceive: async () => {
        throw new Error('truePerceive is not wired in this fixture');
      },
      status: async (target) => {
        interactions.statusQueries.push(target);
        return registeredStatus(target);
      },
      trueStatus: async () => {
        throw new Error('trueStatus is not wired in this fixture');
      },
      candidates: async () => [],
    },
    storyteller,
    random: {} as RandomSource,
    state: {},
    setup: { choices: {} },
    choose: {} as ChooseContext,
    night: {} as NightControl,
    tell: async () => {},
    learn: async (info) => {
      interactions.learned.push(info);
    },
    log: async () => {},
    kill: async (target, options) => {
      interactions.kills.push({ target, options });
      return { actuallyDied: [], preventedBy: [], chainTriggered: [] };
    },
    revive: async (target) => {
      interactions.revives.push(target);
    },
    changeRole: async (target, role) => {
      interactions.roleChanges.push({ target, role });
    },
    applyMalady: async () => {
      throw new Error('applyMalady is not wired in this fixture');
    },
    releaseMalady: async () => {},
    purify: async () => {},
  };
  return { ctx, interactions };
}

/** 好人下的是醉酒，坏人下的是中毒（Architecture.md §7）。 */
function playerWithMalady(seat: number, applierAlignment: 'good' | 'evil'): Player {
  const player = testPlayer(seat);
  applyMalady(player, { applierSeat: seat + 1, applierAlignment });
  return player;
}

/**
 * 带真实病操作的上下文：病层确实写进 `state`，用来验证修饰层拦住的是
 * 效果而不是记账。
 */
function makeMaladyContext(owner: Player, target: Player): PluginContext {
  const { ctx } = makeContext(owner, createStubStoryteller());
  const state = testState('night', 1, [owner, target]);
  const actions = createMaladyActions(state, ctx.self);
  return {
    ...ctx,
    players: state.players.map((player) => ({ seat: player.seat, alive: player.alive })),
    applyMalady: actions.applyMalady,
    releaseMalady: actions.releaseMalady,
    purify: actions.purify,
  };
}

describe('status modifiers: who gets wrapped', () => {
  it('returns the very same context when the owner has no malady', () => {
    const owner = testPlayer(3);
    const { ctx } = makeContext(owner, createStubStoryteller());

    expect(applyStatusModifiers(ctx, owner)).toBe(ctx);
  });

  it('wraps drunk and poisoned owners alike — no mechanical difference', async () => {
    for (const applierAlignment of ['good', 'evil'] as const) {
      const owner = playerWithMalady(3, applierAlignment);
      const storyteller = createStubStoryteller({ lies: [{ type: 'ping' }] });
      const { ctx, interactions } = makeContext(owner, storyteller);
      const wrapped = applyStatusModifiers(ctx, owner);

      expect(wrapped).not.toBe(ctx);
      await wrapped.learn({ type: 'empathCount', count: 0 });
      expect(interactions.learned).toEqual([{ type: 'ping' }]);
    }
  });

  it('wraps once for an owner who is drunk and poisoned at the same time', async () => {
    const owner = testPlayer(3);
    applyMalady(owner, { applierSeat: 2, applierAlignment: 'good' });
    applyMalady(owner, { applierSeat: 4, applierAlignment: 'evil' });
    const storyteller = createStubStoryteller({ lies: [{ type: 'ping' }] });
    const { ctx, interactions } = makeContext(owner, storyteller);
    const wrapped = applyStatusModifiers(ctx, owner);

    await wrapped.learn({ type: 'empathCount', count: 0 });
    expect(storyteller.lieRequests).toEqual([{ seat: 3, truth: { type: 'empathCount', count: 0 } }]);
    expect(interactions.learned).toEqual([{ type: 'ping' }]);
  });
});

describe('status modifiers: learn is replaced', () => {
  it('asks the storyteller for a plausible lie and delivers that instead', async () => {
    const owner = playerWithMalady(3, 'good');
    const storyteller = createStubStoryteller({ lies: [{ type: 'empathCount', count: 1 }] });
    const { ctx, interactions } = makeContext(owner, storyteller);
    const wrapped = applyStatusModifiers(ctx, owner);

    await wrapped.learn({ type: 'empathCount', count: 0 });

    // 真信息作为参照发给说书人……
    expect(storyteller.lieRequests).toEqual([{ seat: 3, truth: { type: 'empathCount', count: 0 } }]);
    // ……送达玩家的却是编出来的假话。
    expect(interactions.learned).toEqual([{ type: 'empathCount', count: 1 }]);
  });

  it('rejects a lie that fails the fake-info gate and never delivers the truth', async () => {
    const owner = playerWithMalady(3, 'evil');
    const storyteller = createStubStoryteller({ lies: [{ payload: 'missing type' }] });
    const { ctx, interactions } = makeContext(owner, storyteller);
    const wrapped = applyStatusModifiers(ctx, owner);

    await expect(wrapped.learn({ type: 'empathCount', count: 0 })).rejects.toBeInstanceOf(
      FakeInfoError,
    );
    expect(interactions.learned).toEqual([]);
  });

  it('lets the plugin skip the storyteller by simply not calling learn', async () => {
    const owner = playerWithMalady(3, 'good');
    const storyteller = createStubStoryteller();
    const { ctx } = makeContext(owner, storyteller);
    const wrapped = applyStatusModifiers(ctx, owner);

    await wrapped.log({ type: 'actionRecord' }); // log 不是能力输出，不拦截

    expect(storyteller.lieRequests).toEqual([]);
    expect(storyteller.decided).toEqual([]);
  });
});

describe('status modifiers: skills fail silently', () => {
  it('kill reports a success-shaped outcome without touching the pipeline', async () => {
    const owner = playerWithMalady(3, 'evil');
    const { ctx, interactions } = makeContext(owner, createStubStoryteller(), undefined, [
      { seat: 5, alive: true },
    ]);
    const wrapped = applyStatusModifiers(ctx, owner);

    const outcome = await wrapped.kill({ seat: 5, alive: true }, { tags: ['demon-ability'] });

    expect(outcome).toEqual({
      actuallyDied: [{ seat: 5, alive: false }],
      preventedBy: [],
      chainTriggered: [],
    });
    expect(interactions.kills).toEqual([]);
  });

  it('kill on a dead target returns the real pipeline empty outcome', async () => {
    const owner = playerWithMalady(3, 'evil');
    const { ctx, interactions } = makeContext(owner, createStubStoryteller(), undefined, [
      { seat: 5, alive: false },
    ]);
    const wrapped = applyStatusModifiers(ctx, owner);

    // 过期的 ref 报活着：权威生死按座位表读，不信快照。
    const outcome = await wrapped.kill({ seat: 5, alive: true });

    expect(outcome).toEqual({ actuallyDied: [], preventedBy: [], chainTriggered: [] });
    expect(interactions.kills).toEqual([]);
  });

  it('keeps the death pipeline mechanical failure for an unoccupied seat', async () => {
    const owner = playerWithMalady(3, 'evil');
    const { ctx, interactions } = makeContext(owner, createStubStoryteller());

    await expect(
      applyStatusModifiers(ctx, owner).kill({ seat: 99, alive: true }),
    ).rejects.toBeInstanceOf(DeathPipelineError);
    expect(interactions.kills).toEqual([]);
  });

  it('revive resolves normally and does nothing', async () => {
    const owner = playerWithMalady(3, 'good');
    const { ctx, interactions } = makeContext(owner, createStubStoryteller(), undefined, [
      { seat: 5, alive: false },
    ]);
    const wrapped = applyStatusModifiers(ctx, owner);

    await expect(wrapped.revive({ seat: 5, alive: false })).resolves.toBeUndefined();
    expect(interactions.revives).toEqual([]);
  });

  it('keeps the revival mechanical failure for an unoccupied seat', async () => {
    const owner = playerWithMalady(3, 'good');
    const { ctx, interactions } = makeContext(owner, createStubStoryteller());

    await expect(
      applyStatusModifiers(ctx, owner).revive({ seat: 99, alive: false }),
    ).rejects.toBeInstanceOf(RevivalError);
    expect(interactions.revives).toEqual([]);
  });

  it('turns changeRole into a silent no-op', async () => {
    const owner = playerWithMalady(3, 'evil');
    const { ctx, interactions } = makeContext(owner, createStubStoryteller(), undefined, [
      { seat: 3, alive: true },
      { seat: 5, alive: true },
    ]);
    const wrapped = applyStatusModifiers(ctx, owner);

    await expect(wrapped.changeRole({ seat: 5, alive: true }, 'imp')).resolves.toBeUndefined();
    expect(interactions.roleChanges).toEqual([]);
  });

  it('keeps the role-change mechanical failure for an unoccupied seat', async () => {
    const owner = playerWithMalady(3, 'evil');
    const { ctx, interactions } = makeContext(owner, createStubStoryteller());

    await expect(
      applyStatusModifiers(ctx, owner).changeRole({ seat: 99, alive: true }, 'imp'),
    ).rejects.toBeInstanceOf(RoleChangeError);
    expect(interactions.roleChanges).toEqual([]);
  });
});

describe('status modifiers: query.status gets a fabricated answer', () => {
  it('runs the responder chain as reference and returns the storyteller fake', async () => {
    const owner = playerWithMalady(3, 'good');
    const storyteller = createStubStoryteller({
      answers: [{ alive: true, drunk: false, poisoned: false }],
    });
    // 登记应答链像僵王那样说谎：死了也登记成活着。
    const { ctx, interactions } = makeContext(
      owner,
      storyteller,
      () => ({ alive: true, drunk: false, poisoned: false }),
    );
    const wrapped = applyStatusModifiers(ctx, owner);

    const answer = await wrapped.query.status({ seat: 5, alive: false });

    // 应答链照常运转（其结果只作参照）……
    expect(interactions.statusQueries).toEqual([{ seat: 5, alive: false }]);
    // ……最终答案整个换成说书人编的假值。
    expect(answer).toEqual({ alive: true, drunk: false, poisoned: false });

    const question = storyteller.decided[0];
    expect(question?.type).toBe('freeform');
    if (question?.type === 'freeform') {
      expect(question.schema).toBe(fakeStatusSchema);
      expect(question.prompt).toContain('座位 3');
      expect(question.prompt).toContain('座位 5');
    }
  });

  it('fakes self-queries too: the drunk owner reads himself as sober', async () => {
    const owner = playerWithMalady(3, 'good');
    const storyteller = createStubStoryteller({
      answers: [{ alive: true, drunk: false, poisoned: false }],
    });
    const { ctx, interactions } = makeContext(owner, storyteller);
    const wrapped = applyStatusModifiers(ctx, owner);

    const answer = await wrapped.query.status({ seat: 3, alive: true });

    expect(answer).toEqual({ alive: true, drunk: false, poisoned: false });
    expect(interactions.statusQueries).toEqual([{ seat: 3, alive: true }]);
  });

  it('rejects when the storyteller answer fails the fake-status schema', async () => {
    const owner = playerWithMalady(3, 'evil');
    const storyteller = createStubStoryteller({
      answers: [{ alive: 'yes', drunk: false, poisoned: false }],
    });
    const { ctx } = makeContext(owner, storyteller);
    const wrapped = applyStatusModifiers(ctx, owner);

    await expect(wrapped.query.status({ seat: 5, alive: true })).rejects.toBeInstanceOf(
      FakeInfoError,
    );
  });
});

describe('status modifiers: malady operations split effect from bookkeeping', () => {
  it('fakes applyMalady without touching any layer stack', async () => {
    const owner = playerWithMalady(3, 'good');
    const target = testPlayer(5);
    const ctx = makeMaladyContext(owner, target);
    const wrapped = applyStatusModifiers(ctx, owner);

    const layer = await wrapped.applyMalady({ seat: 5, alive: true });

    expect(layer).toEqual({ applierSeat: 3, applierAlignment: 'good' });
    expect(target.status.layers).toEqual([]);
    // 宿主把假 handle 交回来解除：归属检查能过，引用相等自然幂等。
    await expect(
      wrapped.releaseMalady({ seat: 5, alive: true }, layer),
    ).resolves.toBeUndefined();
  });

  it('turns purify into a silent no-op', async () => {
    const owner = playerWithMalady(3, 'good');
    const target = testPlayer(5);
    applyMalady(target, { applierSeat: 9, applierAlignment: 'evil' });
    const ctx = makeMaladyContext(owner, target);
    const wrapped = applyStatusModifiers(ctx, owner);

    await wrapped.purify({ seat: 5, alive: true });

    expect(target.status.layers).toHaveLength(1);
  });

  it('keeps releaseMalady real so a drunk applier can still clean up on death', async () => {
    const owner = testPlayer(3);
    const target = testPlayer(5);
    const ctx = makeMaladyContext(owner, target);
    const layer = await ctx.applyMalady({ seat: 5, alive: true });
    applyMalady(owner, { applierSeat: 7, applierAlignment: 'evil' });
    const wrapped = applyStatusModifiers(ctx, owner);

    await wrapped.releaseMalady({ seat: 5, alive: true }, layer);

    expect(target.status.layers).toEqual([]);
  });

  it('keeps the mechanical failure for a seat nobody occupies', async () => {
    const owner = playerWithMalady(3, 'good');
    const ctx = makeMaladyContext(owner, testPlayer(5));
    const wrapped = applyStatusModifiers(ctx, owner);

    await expect(wrapped.applyMalady({ seat: 99, alive: true })).rejects.toBeInstanceOf(
      StatusQueryError,
    );
  });
});

describe('status modifiers: silent night controls', () => {
  it('turns insert / suppress / awaken into silent no-ops', () => {
    const owner = playerWithMalady(3, 'good');
    const { ctx } = makeContext(owner, createStubStoryteller());
    const calls: string[] = [];
    const night: NightControl = {
      insert: () => {
        calls.push('insert');
      },
      suppress: () => {
        calls.push('suppress');
      },
      awaken: () => {
        calls.push('awaken');
      },
    };
    const wrapped = applyStatusModifiers({ ...ctx, night }, owner);

    wrapped.night.insert(async () => {}, { order: 5 });
    wrapped.night.suppress({ seat: 5, alive: true });
    wrapped.night.awaken({ seat: 5, alive: false });

    expect(calls).toEqual([]);
    expect(wrapped.night).not.toBe(night);
  });
});

describe('status modifiers: everything else passes through', () => {
  it('keeps truth and registration channels, storyteller, log and choice untouched', () => {
    const owner = playerWithMalady(3, 'good');
    const { ctx } = makeContext(owner, createStubStoryteller());
    const wrapped = applyStatusModifiers(ctx, owner);

    expect(wrapped.self).toBe(ctx.self);
    expect(wrapped.players).toBe(ctx.players);
    expect(wrapped.storyteller).toBe(ctx.storyteller);
    expect(wrapped.query.perceive).toBe(ctx.query.perceive);
    expect(wrapped.query.truePerceive).toBe(ctx.query.truePerceive);
    expect(wrapped.query.trueStatus).toBe(ctx.query.trueStatus);
    expect(wrapped.query.candidates).toBe(ctx.query.candidates);
    expect(wrapped.log).toBe(ctx.log);
    expect(wrapped.releaseMalady).toBe(ctx.releaseMalady);
    expect(wrapped.state).toBe(ctx.state);
    expect(wrapped.choose).toBe(ctx.choose);
    expect(wrapped.random).toBe(ctx.random);
  });

  it('preserves the specific context shape (NightContext stays a NightContext)', async () => {
    const owner = playerWithMalady(3, 'good');
    const storyteller = createStubStoryteller({ lies: [{ type: 'ping' }] });
    const { ctx, interactions } = makeContext(owner, storyteller);
    const nightCtx: NightContext = { ...ctx, nightNumber: 2 };

    const wrapped = applyStatusModifiers(nightCtx, owner);

    expect(wrapped.nightNumber).toBe(2);
    await wrapped.learn({ type: 'empathCount', count: 0 });
    expect(interactions.learned).toEqual([{ type: 'ping' }]);
  });
});
