import { fixtureRegistration } from './effect-fixture.js';
import { fixtureJournal } from './effect-fixture.js';
import { fixtureAbility, fixturePlayer } from './effect-fixture.js';
import { describe, expect, it } from 'vitest';
import type { Alignment, GameInformation, NightContext, PlayerRef, RoleId, Team, } from '@ticktale/core';
import { empath, livingNeighbors } from '../src/index.js';
interface PlayerSpec {
  readonly seat: number;
  readonly alive?: boolean;
  readonly role?: RoleId;
  readonly team?: Team;
  /** 覆盖登记结果的阵营，用来验证共情者读的是 registration.identity 而不是真相。 */
  readonly alignment?: Alignment;
}
interface Harness {
  readonly ctx: NightContext;
  readonly learned: readonly GameInformation[];
}
function makeHarness(selfSeat: number, players: readonly PlayerSpec[]): Harness {
  const learned: GameInformation[] = [];
  const bySeat = new Map(players.map((player) => [player.seat, player]));
  const journal = fixtureJournal({ seat: selfSeat, role: 'empath', mode: 'actual' });
  const ctx = {
    ...journal,
    ability: fixtureAbility('empath'),
    self: fixturePlayer({
      status: {
        alive: true, drunk: false, poisoned: false
      },
      seat: selfSeat,
      alive: true,
      role: 'empath',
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
describe('共情者', () => {
  it('首夜与其他夜晚都占 248，两处行动相同', () => {
    expect(empath.team).toBe('townsfolk');
    expect(empath.firstNightOrder).toBe(248);
    expect(empath.order).toBe(248);
    expect(empath.hooks.onFirstNight).toBe(empath.hooks.onNight);
  });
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
