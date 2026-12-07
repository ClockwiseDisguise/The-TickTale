import { confirmationFixtureAnswer } from '@ticktale/core/testing';
import { fixtureJournal } from './effect-fixture.js';
import { fixturePlayer } from './effect-fixture.js';
import { memorySnapshot } from './effect-fixture.js';
import { effectFixture } from './effect-fixture.js';
import { describe, expect, it } from 'vitest';
import type { Alignment, DeathEvent, NightContext, PlayerRef, RoleId, Team, } from '@ticktale/core';
import { imp, poisoner } from '../src/index.js';
interface PlayerSpec {
  readonly seat: number;
  readonly alive: boolean;
  readonly role?: RoleId;
  readonly team?: Team;
}
interface Harness {
  readonly ctx: NightContext;
  readonly state: Record<string, unknown>;
  readonly chosen: readonly {
    prompt: string;
    candidates: readonly PlayerRef[];
  }[];
  readonly decided: readonly {
    prompt: string;
    candidates: readonly PlayerRef[];
  }[];
  readonly kills: readonly PlayerRef[];
  readonly roleChanges: readonly {
    target: PlayerRef;
    role: RoleId;
  }[];
  readonly effects: ReturnType<typeof effectFixture>;
}
function makeHarness(options: {
  readonly seat: number;
  readonly role: RoleId;
  readonly team: Team;
  readonly alignment: Alignment;
  readonly answers: readonly number[];
  readonly storytellerAnswers?: readonly number[];
  readonly players?: readonly PlayerSpec[];
}): Harness {
  const answers = [...options.answers];
  const storytellerAnswers = [...(options.storytellerAnswers ?? [])];
  const state: Record<string, unknown> = {};
  const chosen: {
    prompt: string;
    candidates: readonly PlayerRef[];
  }[] = [];
  const decided: {
    prompt: string;
    candidates: readonly PlayerRef[];
  }[] = [];
  const kills: PlayerRef[] = [];
  const roleChanges: {
    target: PlayerRef;
    role: RoleId;
  }[] = [];
  const players: readonly PlayerSpec[] = options.players ?? [
    {
      seat: 1, alive: true
    },
    {
      seat: 2, alive: true
    },
    {
      seat: 3, alive: true
    },
    {
      seat: 4, alive: true
    },
    {
      seat: 5, alive: true
    },
  ];
  const truthBySeat = new Map(players.map((player) => [
    player.seat,
    {
      role: player.role ?? 'washerwoman',
      team: player.team ?? 'townsfolk',
      alignment: (player.team ?? 'townsfolk') === 'townsfolk' ? 'good' : 'evil',
    } as const,
  ]));
  const effects = effectFixture(players, {
    seat: options.seat, role: options.role, alignment: options.alignment
  }, state);
  const journal = fixtureJournal({ seat: options.seat, role: options.role, mode: 'actual', alignment: options.alignment });
  const ctx = {
    ...journal,
    effects: effects.effects,
    ability: effects.ability,
    self: fixturePlayer({
      status: {
        alive: true, drunk: false, poisoned: false
      },
      seat: options.seat,
      alive: true,
      role: options.role,
      team: options.team,
      alignment: options.alignment,
    }),
    players: players.map((player) => fixturePlayer({
      ...player, ...truthBySeat.get(player.seat)
    })),
    get state() {
      return memorySnapshot(state);
    },
    update: effects.update,
    storyteller: {
      decide: async (question: {
        readonly type: string;
        readonly prompt: string;
        readonly candidates?: readonly PlayerRef[];
        readonly count?: {
          readonly min: number;
          readonly max: number;
        };
      }) => {
        const fixture = confirmationFixtureAnswer(question); if (fixture) return fixture.answer;
        if (question.type !== 'choosePlayer' || !question.candidates) {
          throw new Error(`unexpected storyteller question ${question.type}`);
        }
        decided.push({
          prompt: question.prompt, candidates: question.candidates
        });
        const seat = storytellerAnswers.shift();
        const target = question.candidates.find((player) => player.seat === seat);
        if (!target)
          throw new Error(`seat ${String(seat)} is not a candidate`);
        return [target];
      },
    },
    choose: {
      player: async (request: {
        readonly prompt: string;
        readonly candidates: readonly PlayerRef[];
      }) => {
        chosen.push({
          prompt: request.prompt, candidates: request.candidates
        });
        const seat = answers.shift();
        const target = request.candidates.find((player) => player.seat === seat);
        if (!target)
          throw new Error(`seat ${String(seat)} is not a candidate`);
        return target;
      },
    },
    kill: async (target: PlayerRef) => {
      kills.push(target);
      return {
        actuallyDied: [{
            seat: target.seat, alive: false
          }],
        preventedBy: [],
        chainTriggered: [],
      };
    },
    changeRole: async (target: PlayerRef, role: RoleId) => {
      roleChanges.push({
        target, role
      });
    },
  } as unknown as NightContext;
  return {
    ctx, state, chosen, decided, kills, roleChanges, effects
  };
}
function poisonerHarness(answers: readonly number[], players?: readonly PlayerSpec[]): Harness {
  return makeHarness({
    seat: 4,
    role: 'poisoner',
    team: 'minion',
    alignment: 'evil',
    answers,
    ...(players ? {
      players
    } : {}),
  });
}
describe('投毒者', () => {
  it('首夜建立真实中毒效果，下一次入夜终结旧毒后选择新目标', async () => {
    const h = poisonerHarness([1, 3]);
    await poisoner.hooks.onFirstNight!(h.ctx);
    expect(h.effects.status(1).poisoned).toBe(true);
    const old = (h.state.poison as {
      effectId: import('@ticktale/core').EffectId;
    }).effectId;
    await poisoner.hooks.onDusk!(h.ctx, {});
    expect(h.effects.status(1).poisoned).toBe(false);
    await poisoner.hooks.onNight!(h.ctx);
    expect(h.effects.status(3).poisoned).toBe(true);
    expect(h.ctx.effects.get(old)?.state).toBe('ended');
  });
  it('入夜与能力失效清理都幂等', async () => {
    const h = poisonerHarness([1, 2]);
    await poisoner.hooks.onFirstNight!(h.ctx);
    await poisoner.hooks.onDusk!(h.ctx, {});
    await poisoner.hooks.onDusk!(h.ctx, {});
    await poisoner.hooks.onNight!(h.ctx);
    await poisoner.hooks.onAbilityLost!(h.ctx, {
      reason: 'death'
    });
    await poisoner.hooks.onAbilityLost!(h.ctx, {
      reason: 'death'
    });
    expect(h.effects.status(1).poisoned).toBe(false);
    expect(h.effects.status(2).poisoned).toBe(false);
    expect(h.state.poison).toBeUndefined();
  });
  it('候选包含死人，死人也可以真实中毒', async () => {
    const h = poisonerHarness([2], [{
        seat: 1, alive: true
      }, {
        seat: 2, alive: false
      }, {
        seat: 4, alive: true
      }]);
    await poisoner.hooks.onFirstNight!(h.ctx);
    expect(h.chosen[0]?.candidates).toEqual([{
        seat: 1, alive: true
      }, {
        seat: 2, alive: false
      }, {
        seat: 4, alive: true
      }]);
    expect(h.effects.status(2).poisoned).toBe(true);
  });
});
describe('小恶魔', () => {
  function impHarness(answers: readonly number[], overrides: {
    readonly players?: readonly PlayerSpec[];
    readonly storytellerAnswers?: readonly number[];
  } = {}): Harness {
    return makeHarness({
      seat: 5,
      role: 'imp',
      team: 'demon',
      alignment: 'evil',
      answers,
      ...overrides,
    });
  }
  const selfKill: DeathEvent = {
    player: {
      seat: 5, alive: false
    },
    tags: ['demon-ability'],
    sourceSeat: 5,
    phase: 'night',
  };
  it('互认由系统排期，角色只在其他夜晚下刀', () => {
    expect(imp.order).toBe(154);
    expect(imp.firstNightOrder).toBeUndefined();
    expect(imp.hooks.onNightSchedule).toBeUndefined();
    expect(imp.hooks.onFirstNight).toBeUndefined();
  });
  it('选中一名玩家，经 ctx.kill 提交死亡', async () => {
    const harness = impHarness([2]);
    await imp.hooks.onNight!(harness.ctx);
    expect(harness.chosen[0]?.prompt).toContain('小恶魔');
    expect(harness.kills).toEqual([{
        seat: 2, alive: true
      }]);
  });
  it('候选是全部玩家，包含自己（自杀接任走 onDeath）', async () => {
    const harness = impHarness([5]);
    await imp.hooks.onNight!(harness.ctx);
    expect(harness.chosen[0]?.candidates.map((player) => player.seat)).toEqual([
      1, 2, 3, 4, 5,
    ]);
    expect(harness.kills).toEqual([{
        seat: 5, alive: true
      }]);
  });
  it('自杀时由说书人从存活爪牙中挑一名接任，经 ctx.changeRole 换成小恶魔', async () => {
    const harness = impHarness([], {
      players: [
        {
          seat: 1, alive: true, role: 'washerwoman', team: 'townsfolk'
        },
        {
          seat: 2, alive: true, role: 'poisoner', team: 'minion'
        },
        {
          seat: 3, alive: false, role: 'poisoner', team: 'minion'
        },
        {
          seat: 4, alive: true, role: 'investigator', team: 'townsfolk'
        },
        {
          seat: 5, alive: true, role: 'imp', team: 'demon'
        },
      ],
      storytellerAnswers: [2],
    });
    await imp.hooks.onDeath!(harness.ctx, selfKill);
    // 候选只含真实阵营为爪牙的活人：死爪牙与镇民都不在其中。
    expect(harness.decided).toHaveLength(1);
    expect(harness.decided[0]?.prompt).toContain('小恶魔');
    expect(harness.decided[0]?.candidates).toEqual([{
        seat: 2, alive: true
      }]);
    expect(harness.roleChanges).toEqual([
      {
        target: {
          seat: 2, alive: true
        }, role: 'imp'
      },
    ]);
  });
  it('没有存活的爪牙时直接结束，不开说书人决策点', async () => {
    const harness = impHarness([], {
      players: [
        {
          seat: 1, alive: true, role: 'washerwoman', team: 'townsfolk'
        },
        {
          seat: 2, alive: false, role: 'poisoner', team: 'minion'
        },
        {
          seat: 5, alive: true, role: 'imp', team: 'demon'
        },
      ],
    });
    await imp.hooks.onDeath!(harness.ctx, selfKill);
    expect(harness.decided).toEqual([]);
    expect(harness.roleChanges).toEqual([]);
  });
  it('处决与别的来源不触发接任', async () => {
    const harness = impHarness([], {
      players: [
        {
          seat: 2, alive: true, role: 'poisoner', team: 'minion'
        },
        {
          seat: 5, alive: true, role: 'imp', team: 'demon'
        },
      ],
      storytellerAnswers: [2],
    });
    await imp.hooks.onDeath!(harness.ctx, {
      player: {
        seat: 5, alive: false
      },
      tags: ['execution'],
      sourceSeat: null,
      phase: 'day',
    });
    await imp.hooks.onDeath!(harness.ctx, {
      player: {
        seat: 5, alive: false
      },
      tags: ['demon-ability'],
      sourceSeat: 3,
      phase: 'night',
    });
    expect(harness.decided).toEqual([]);
    expect(harness.roleChanges).toEqual([]);
  });
});
