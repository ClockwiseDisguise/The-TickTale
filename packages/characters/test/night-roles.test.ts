import { describe, expect, it } from 'vitest';
import type {
  Alignment,
  DeathEvent,
  MaladyLayer,
  NightContext,
  PlayerRef,
  RoleId,
  Team,
} from '@ticktale/core';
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
  readonly chosen: readonly { prompt: string; candidates: readonly PlayerRef[] }[];
  readonly decided: readonly { prompt: string; candidates: readonly PlayerRef[] }[];
  readonly applied: readonly { target: PlayerRef; layer: MaladyLayer }[];
  readonly released: readonly { target: PlayerRef; layer: MaladyLayer }[];
  readonly kills: readonly PlayerRef[];
  readonly roleChanges: readonly { target: PlayerRef; role: RoleId }[];
  readonly layers: readonly MaladyLayer[];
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
  const chosen: { prompt: string; candidates: readonly PlayerRef[] }[] = [];
  const decided: { prompt: string; candidates: readonly PlayerRef[] }[] = [];
  const applied: { target: PlayerRef; layer: MaladyLayer }[] = [];
  const released: { target: PlayerRef; layer: MaladyLayer }[] = [];
  const kills: PlayerRef[] = [];
  const roleChanges: { target: PlayerRef; role: RoleId }[] = [];
  const layers: MaladyLayer[] = [];
  const players: readonly PlayerSpec[] = options.players ?? [
    { seat: 1, alive: true },
    { seat: 2, alive: true },
    { seat: 3, alive: true },
    { seat: 4, alive: true },
    { seat: 5, alive: true },
  ];
  const truthBySeat = new Map(
    players.map((player) => [
      player.seat,
      {
        role: player.role ?? 'washerwoman',
        team: player.team ?? 'townsfolk',
        alignment: (player.team ?? 'townsfolk') === 'townsfolk' ? 'good' : 'evil',
      } as const,
    ]),
  );

  const ctx = {
    self: {
      seat: options.seat,
      alive: true,
      role: options.role,
      team: options.team,
      alignment: options.alignment,
    },
    players: players.map((player) => ({ seat: player.seat, alive: player.alive })),
    state,
    query: {
      truePerceive: async (target: PlayerRef) => {
        const truth = truthBySeat.get(target.seat);
        if (!truth) throw new Error(`no player at seat ${target.seat}`);
        return { seat: target.seat, ...truth };
      },
    },
    storyteller: {
      decide: async (question: {
        readonly type: string;
        readonly prompt: string;
        readonly candidates?: readonly PlayerRef[];
        readonly count?: { readonly min: number; readonly max: number };
      }) => {
        if (question.type !== 'choosePlayer' || !question.candidates) {
          throw new Error(`unexpected storyteller question ${question.type}`);
        }
        decided.push({ prompt: question.prompt, candidates: question.candidates });
        const seat = storytellerAnswers.shift();
        const target = question.candidates.find((player) => player.seat === seat);
        if (!target) throw new Error(`seat ${String(seat)} is not a candidate`);
        return [target];
      },
    },
    choose: {
      player: async (request: {
        readonly prompt: string;
        readonly candidates: readonly PlayerRef[];
      }) => {
        chosen.push({ prompt: request.prompt, candidates: request.candidates });
        const seat = answers.shift();
        const target = request.candidates.find((player) => player.seat === seat);
        if (!target) throw new Error(`seat ${String(seat)} is not a candidate`);
        return target;
      },
    },
    applyMalady: async (target: PlayerRef) => {
      const layer: MaladyLayer = {
        applierSeat: ctx.self.seat,
        applierAlignment: ctx.self.alignment,
      };
      layers.push(layer);
      applied.push({ target, layer });
      return layer;
    },
    releaseMalady: async (target: PlayerRef, layer: MaladyLayer) => {
      released.push({ target, layer });
      const index = layers.indexOf(layer);
      if (index >= 0) layers.splice(index, 1);
    },
    kill: async (target: PlayerRef) => {
      kills.push(target);
      return {
        actuallyDied: [{ seat: target.seat, alive: false }],
        preventedBy: [],
        chainTriggered: [],
      };
    },
    changeRole: async (target: PlayerRef, role: RoleId) => {
      roleChanges.push({ target, role });
    },
  } as unknown as NightContext;

  return { ctx, state, chosen, decided, applied, released, kills, roleChanges, layers };
}

function poisonerHarness(answers: readonly number[], players?: readonly PlayerSpec[]): Harness {
  return makeHarness({
    seat: 4,
    role: 'poisoner',
    team: 'minion',
    alignment: 'evil',
    answers,
    ...(players ? { players } : {}),
  });
}

describe('投毒者', () => {
  it('首夜选人下毒，层与目标记进按座位的插件状态', async () => {
    const harness = poisonerHarness([1]);

    await poisoner.hooks.onFirstNight!(harness.ctx);

    expect(harness.chosen).toHaveLength(1);
    expect(harness.applied).toEqual([
      {
        target: { seat: 1, alive: true },
        layer: { applierSeat: 4, applierAlignment: 'evil' },
      },
    ]);
    expect(harness.state.poison).toEqual({
      target: { seat: 1, alive: true },
      layer: { applierSeat: 4, applierAlignment: 'evil' },
    });
  });

  it('下一次入夜先摘掉昨晚的层，再给新目标下毒', async () => {
    const harness = poisonerHarness([1, 3]);
    await poisoner.hooks.onFirstNight!(harness.ctx);

    await poisoner.hooks.onDusk!(harness.ctx, {});
    expect(harness.released).toHaveLength(1);
    expect(harness.layers).toEqual([]);

    await poisoner.hooks.onNight!(harness.ctx);
    expect(harness.applied.at(-1)?.target).toEqual({ seat: 3, alive: true });
    expect(harness.layers).toHaveLength(1);
    expect(harness.state.poison).toMatchObject({ target: { seat: 3 } });
  });

  it('入夜清理与能力失效清理都幂等', async () => {
    const harness = poisonerHarness([1, 2]);
    await poisoner.hooks.onFirstNight!(harness.ctx);

    await poisoner.hooks.onDusk!(harness.ctx, {});
    await poisoner.hooks.onDusk!(harness.ctx, {});
    expect(harness.released).toHaveLength(1);

    await poisoner.hooks.onNight!(harness.ctx);
    await poisoner.hooks.onAbilityLost!(harness.ctx, { reason: 'death' });
    await poisoner.hooks.onAbilityLost!(harness.ctx, { reason: 'death' });
    expect(harness.released).toHaveLength(2);
    expect(harness.layers).toEqual([]);
    expect(harness.state.poison).toBeUndefined();
  });

  it('候选是全部玩家，死人也包括在内（角色文本不限制目标存活）', async () => {
    const harness = poisonerHarness([2], [
      { seat: 1, alive: true },
      { seat: 2, alive: false },
      { seat: 3, alive: true },
    ]);

    await poisoner.hooks.onFirstNight!(harness.ctx);

    expect(harness.chosen[0]?.candidates).toEqual([
      { seat: 1, alive: true },
      { seat: 2, alive: false },
      { seat: 3, alive: true },
    ]);
    expect(harness.applied[0]?.target).toEqual({ seat: 2, alive: false });
  });
});

describe('小恶魔', () => {
  function impHarness(
    answers: readonly number[],
    overrides: {
      readonly players?: readonly PlayerSpec[];
      readonly storytellerAnswers?: readonly number[];
    } = {},
  ): Harness {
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
    player: { seat: 5, alive: false },
    tags: ['demon-ability'],
    sourceSeat: 5,
    phase: 'night',
  };

  it('首夜只互认和选伪装，其他夜晚才下刀', () => {
    expect(imp.order).toBe(154);
    expect(imp.firstNightOrder).toBe(14);
    expect(imp.hooks.onFirstNight).toBeTypeOf('function');
  });

  it('选中一名玩家，经 ctx.kill 提交死亡', async () => {
    const harness = impHarness([2]);

    await imp.hooks.onNight!(harness.ctx);

    expect(harness.chosen[0]?.prompt).toContain('小恶魔');
    expect(harness.kills).toEqual([{ seat: 2, alive: true }]);
  });

  it('候选是全部玩家，包含自己（自杀接任走 onDeath）', async () => {
    const harness = impHarness([5]);

    await imp.hooks.onNight!(harness.ctx);

    expect(harness.chosen[0]?.candidates.map((player) => player.seat)).toEqual([
      1, 2, 3, 4, 5,
    ]);
    expect(harness.kills).toEqual([{ seat: 5, alive: true }]);
  });

  it('自杀时由说书人从存活爪牙中挑一名接任，经 ctx.changeRole 换成小恶魔', async () => {
    const harness = impHarness([], {
      players: [
        { seat: 1, alive: true, role: 'washerwoman', team: 'townsfolk' },
        { seat: 2, alive: true, role: 'poisoner', team: 'minion' },
        { seat: 3, alive: false, role: 'poisoner', team: 'minion' },
        { seat: 4, alive: true, role: 'investigator', team: 'townsfolk' },
        { seat: 5, alive: true, role: 'imp', team: 'demon' },
      ],
      storytellerAnswers: [2],
    });

    await imp.hooks.onDeath!(harness.ctx, selfKill);

    // 候选只含真实阵营为爪牙的活人：死爪牙与镇民都不在其中。
    expect(harness.decided).toHaveLength(1);
    expect(harness.decided[0]?.prompt).toContain('小恶魔');
    expect(harness.decided[0]?.candidates).toEqual([{ seat: 2, alive: true }]);
    expect(harness.roleChanges).toEqual([
      { target: { seat: 2, alive: true }, role: 'imp' },
    ]);
  });

  it('没有存活的爪牙时直接结束，不开说书人决策点', async () => {
    const harness = impHarness([], {
      players: [
        { seat: 1, alive: true, role: 'washerwoman', team: 'townsfolk' },
        { seat: 2, alive: false, role: 'poisoner', team: 'minion' },
        { seat: 5, alive: true, role: 'imp', team: 'demon' },
      ],
    });

    await imp.hooks.onDeath!(harness.ctx, selfKill);

    expect(harness.decided).toEqual([]);
    expect(harness.roleChanges).toEqual([]);
  });

  it('处决与别的来源不触发接任', async () => {
    const harness = impHarness([], {
      players: [
        { seat: 2, alive: true, role: 'poisoner', team: 'minion' },
        { seat: 5, alive: true, role: 'imp', team: 'demon' },
      ],
      storytellerAnswers: [2],
    });

    await imp.hooks.onDeath!(harness.ctx, {
      player: { seat: 5, alive: false },
      tags: ['execution'],
      sourceSeat: null,
      phase: 'day',
    });
    await imp.hooks.onDeath!(harness.ctx, {
      player: { seat: 5, alive: false },
      tags: ['demon-ability'],
      sourceSeat: 3,
      phase: 'night',
    });

    expect(harness.decided).toEqual([]);
    expect(harness.roleChanges).toEqual([]);
  });
});
