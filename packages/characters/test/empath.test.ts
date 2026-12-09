import { describe, expect, it } from 'vitest';
import { empath, livingNeighbors } from '../src/index.js';
import { townsfolkHarness, type FixturePlayerSpec } from './townsfolk-fixture.js';

function makeHarness(selfSeat: number, players: readonly FixturePlayerSpec[]) {
  return townsfolkHarness({ seat: selfSeat, role: 'empath', players });
}

describe('共情者', () => {
  it('只数左右最近的存活邻居，跳过死者并绕过座位环', async () => {
    const { ctx, learned } = makeHarness(1, [
      {
        seat: 1
      },
      {
        seat: 2, alive: false, team: 'minion'
      },
      {
        seat: 3, team: 'minion'
      },
      {
        seat: 4
      },
      {
        seat: 5
      },
    ]);
    await empath.hooks.onFirstNight!(ctx);
    expect(learned).toEqual([{
        type: 'evilNeighborCount', count: 1
      }]);
  });
  it('按登记结果数邪恶，而不是按真实阵营', async () => {
    const { ctx, learned } = makeHarness(1, [
      {
        seat: 1
      },
      {
        seat: 2, alignment: 'evil'
      },
      {
        seat: 3, team: 'minion', alignment: 'good'
      },
      {
        seat: 4
      },
    ]);
    await empath.hooks.onNight!(ctx);
    expect(learned).toEqual([{
        type: 'evilNeighborCount', count: 1
      }]);
  });
  it('场上只剩两名存活时两侧是同一名玩家，邪恶邻居计两次', async () => {
    const { ctx, learned } = makeHarness(1, [
      {
        seat: 1
      },
      {
        seat: 2, team: 'demon'
      },
      {
        seat: 3, alive: false
      },
    ]);
    expect(livingNeighbors(ctx.players, 1).map((player) => player.seat)).toEqual([2, 2]);
    await empath.hooks.onFirstNight!(ctx);
    expect(learned).toEqual([{
        type: 'evilNeighborCount', count: 2
      }]);
  });
  it('只剩自己存活时得知 0', async () => {
    const { ctx, learned } = makeHarness(1, [
      {
        seat: 1
      },
      {
        seat: 2, alive: false
      },
      {
        seat: 3, alive: false
      },
    ]);
    await empath.hooks.onFirstNight!(ctx);
    expect(learned).toEqual([{
        type: 'evilNeighborCount', count: 0
      }]);
  });
});
