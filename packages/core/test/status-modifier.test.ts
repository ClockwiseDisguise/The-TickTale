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
import { FakeInfoError, fakeStatusSchema } from '../src/storyteller/fake-info.js';
import { createStubStoryteller } from '../src/testing/stub-storyteller.js';
import type { StubStoryteller } from '../src/testing/stub-storyteller.js';
import { testPlayer } from './night-test-kit.js';

/**
 * 状态修饰层（Architecture.md §7）的测试。说书人一律用脚本化替身
 * （testing/stub-storyteller），答案预先写死。
 */

interface Interactions {
  readonly learned: LearnQuery[];
  readonly kills: Array<{ target: PlayerRef; options?: KillOptions }>;
  readonly protects: PlayerRef[];
  readonly revives: PlayerRef[];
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
): { ctx: PluginContext; interactions: Interactions } {
  const interactions: Interactions = {
    learned: [],
    kills: [],
    protects: [],
    revives: [],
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
    players: [],
    query: {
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
    choose: {} as ChooseContext,
    night: {} as NightControl,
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
    protect: async (target) => {
      interactions.protects.push(target);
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
    const { ctx, interactions } = makeContext(owner, createStubStoryteller());
    const wrapped = applyStatusModifiers(ctx, owner);

    const outcome = await wrapped.kill({ seat: 5, alive: true }, { tags: ['demon-ability'] });

    expect(outcome).toEqual({
      actuallyDied: [{ seat: 5, alive: false }],
      preventedBy: [],
      chainTriggered: [],
    });
    expect(interactions.kills).toEqual([]);
  });

  it('protect and revive resolve normally and do nothing', async () => {
    const owner = playerWithMalady(3, 'good');
    const { ctx, interactions } = makeContext(owner, createStubStoryteller());
    const wrapped = applyStatusModifiers(ctx, owner);

    await expect(wrapped.protect({ seat: 5, alive: true })).resolves.toBeUndefined();
    await expect(wrapped.revive({ seat: 5, alive: false })).resolves.toBeUndefined();
    expect(interactions.protects).toEqual([]);
    expect(interactions.revives).toEqual([]);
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

describe('status modifiers: everything else passes through', () => {
  it('keeps truth and registration channels, storyteller, log and malady ops untouched', () => {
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
    expect(wrapped.applyMalady).toBe(ctx.applyMalady);
    expect(wrapped.releaseMalady).toBe(ctx.releaseMalady);
    expect(wrapped.purify).toBe(ctx.purify);
    expect(wrapped.night).toBe(ctx.night);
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
