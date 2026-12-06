import { fixtureRegistration } from './effect-fixture.js';
import { fixtureJournal } from './effect-fixture.js';
import { fixtureAbility, fixturePlayer } from './effect-fixture.js';
import { describe, expect, it } from 'vitest';
import type { Alignment, GameInformation, NightContext, PlayerRef, RoleId, Team, } from '@ticktale/core';
import { chef } from '../src/index.js';
interface PlayerSpec {
  readonly seat: number;
  readonly alive?: boolean;
  readonly role?: RoleId;
  readonly team?: Team;
  /** 覆盖登记结果的阵营，用来验证厨师读的是 registration.identity 而不是真相。 */
  readonly alignment?: Alignment;
}
interface Harness {
  readonly ctx: NightContext;
  readonly learned: readonly GameInformation[];
}
function makeHarness(players: readonly PlayerSpec[]): Harness {
  const learned: GameInformation[] = [];
  const bySeat = new Map(players.map((player) => [player.seat, player]));
  const journal = fixtureJournal({ seat: 1, role: 'chef', mode: 'actual' });
  const ctx = {
    ...journal,
    ability: fixtureAbility('chef'),
    self: fixturePlayer({
      status: {
        alive: true, drunk: false, poisoned: false
      },
      seat: 1,
      alive: true,
      role: 'chef',
      team: 'townsfolk',
      alignment: 'good',
    }),
    players: players.map(player => fixturePlayer(player)),
    registration: fixtureRegistration(async (target: PlayerRef) => {
        const spec = bySeat.get(target.seat);
        if (!spec)
          throw new Error(`no player at seat ${target.seat}`);
        const team = spec.team ?? 'townsfolk';
        return {
          seat: spec.seat,
          role: spec.role ?? 'washerwoman',
          team,
          alignment: spec.alignment ??
            (team === 'minion' || team === 'demon' ? 'evil' : 'good'),
        };
    }),
    inform: async (info: GameInformation) => {
      await journal.inform(info);
      learned.push(info);
    },
  } as unknown as NightContext;
  return {
    ctx, learned
  };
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
      {
        seat: 1
      },
      {
        seat: 2
      },
      {
        seat: 3
      },
    ]);
    await chef.hooks.onFirstNight!(ctx);
    expect(learned).toEqual([{
        type: 'evilNeighborPairs', count: 0
      }]);
  });
  it('连续邪恶与座位环回绕各算一对', async () => {
    const { ctx, learned } = makeHarness([
      {
        seat: 1, team: 'minion'
      },
      {
        seat: 2, team: 'minion'
      },
      {
        seat: 3
      },
      {
        seat: 4, team: 'demon'
      },
    ]);
    await chef.hooks.onFirstNight!(ctx);
    // (1,2) 与 (4,1) 相邻且都邪恶；(2,3)、(3,4) 不是。
    expect(learned).toEqual([{
        type: 'evilNeighborPairs', count: 2
      }]);
  });
  it('按登记阵营计数，而不是按真实队伍', async () => {
    const { ctx, learned } = makeHarness([
      {
        seat: 1, team: 'townsfolk', alignment: 'evil'
      },
      {
        seat: 2, team: 'townsfolk', alignment: 'good'
      },
      {
        seat: 3, team: 'minion', alignment: 'good'
      },
      {
        seat: 4, team: 'townsfolk', alignment: 'evil'
      },
    ]);
    await chef.hooks.onFirstNight!(ctx);
    // 登记结果：[邪恶, 善良, 善良, 邪恶] → 只有 (4,1) 一对。
    expect(learned).toEqual([{
        type: 'evilNeighborPairs', count: 1
      }]);
  });
});
