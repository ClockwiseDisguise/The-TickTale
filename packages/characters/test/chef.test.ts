import { describe, expect, it } from 'vitest';
import { chef } from '../src/index.js';
import { townsfolkHarness, type FixturePlayerSpec } from './townsfolk-fixture.js';

function makeHarness(players: readonly FixturePlayerSpec[]) {
  return townsfolkHarness({ seat: 1, role: 'chef', players });
}

describe('厨师', () => {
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
