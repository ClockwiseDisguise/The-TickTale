import { describe, expect, it } from 'vitest';
import type {
  Alignment,
  LearnQuery,
  NightContext,
  PlayerRef,
  RoleId,
  Team,
} from '@ticktale/core';
import { chef, countAdjacentEvilPairs } from '../src/index.js';

interface PlayerSpec {
  readonly seat: number;
  readonly alive?: boolean;
  readonly role?: RoleId;
  readonly team?: Team;
  /** 覆盖登记结果的阵营，用来验证厨师读的是 perceive 而不是真相。 */
  readonly alignment?: Alignment;
}

interface Harness {
  readonly ctx: NightContext;
  readonly learned: readonly LearnQuery[];
}

function makeHarness(players: readonly PlayerSpec[]): Harness {
  const learned: LearnQuery[] = [];
  const bySeat = new Map(players.map((player) => [player.seat, player]));

  const ctx = {
    self: {
      seat: 1,
      alive: true,
      role: 'chef',
      team: 'townsfolk',
      alignment: 'good',
    },
    players: players.map((player) => ({
      seat: player.seat,
      alive: player.alive ?? true,
    })),
    query: {
      perceive: async (target: PlayerRef) => {
        const spec = bySeat.get(target.seat);
        if (!spec) throw new Error(`no player at seat ${target.seat}`);
        const team = spec.team ?? 'townsfolk';
        return {
          seat: spec.seat,
          role: spec.role ?? 'washerwoman',
          team,
          alignment:
            spec.alignment ??
            (team === 'minion' || team === 'demon' ? 'evil' : 'good'),
        };
      },
    },
    learn: async (info: LearnQuery) => {
      learned.push(info);
    },
  } as unknown as NightContext;

  return { ctx, learned };
}

describe('厨师', () => {
  it('只在首夜占 132，没有常规夜晚行动', () => {
    expect(chef.team).toBe('townsfolk');
    expect(chef.firstNightOrder).toBe(132);
    expect(chef.order).toBeUndefined();
    expect(chef.hooks.onFirstNight).toBeTypeOf('function');
    expect(chef.hooks.onNight).toBeUndefined();
  });

  it('没有邪恶玩家时得知 0 对', async () => {
    const { ctx, learned } = makeHarness([
      { seat: 1 },
      { seat: 2 },
      { seat: 3 },
    ]);

    await chef.hooks.onFirstNight!(ctx);

    expect(learned).toEqual([{ type: 'evilNeighborPairs', count: 0 }]);
  });

  it('连续邪恶与座位环回绕各算一对', async () => {
    const { ctx, learned } = makeHarness([
      { seat: 1, team: 'minion' },
      { seat: 2, team: 'minion' },
      { seat: 3 },
      { seat: 4, team: 'demon' },
    ]);

    await chef.hooks.onFirstNight!(ctx);

    // (1,2) 与 (4,1) 相邻且都邪恶；(2,3)、(3,4) 不是。
    expect(learned).toEqual([{ type: 'evilNeighborPairs', count: 2 }]);
  });

  it('按登记阵营计数，而不是按真实队伍', async () => {
    const { ctx, learned } = makeHarness([
      { seat: 1, team: 'townsfolk', alignment: 'evil' },
      { seat: 2, team: 'townsfolk', alignment: 'good' },
      { seat: 3, team: 'minion', alignment: 'good' },
      { seat: 4, team: 'townsfolk', alignment: 'evil' },
    ]);

    await chef.hooks.onFirstNight!(ctx);

    // 登记结果：[邪恶, 善良, 善良, 邪恶] → 只有 (4,1) 一对。
    expect(learned).toEqual([{ type: 'evilNeighborPairs', count: 1 }]);
  });

  it('两人局环上只有一个相邻对，不重复计数', () => {
    expect(countAdjacentEvilPairs(['evil', 'evil'])).toBe(1);
    expect(countAdjacentEvilPairs(['evil', 'good'])).toBe(0);
    expect(countAdjacentEvilPairs(['evil'])).toBe(0);
    expect(countAdjacentEvilPairs([])).toBe(0);
  });
});
