import { fixtureJournal } from './effect-fixture.js';
import { fixtureAbility, fixturePlayer } from './effect-fixture.js';
import { describe, expect, it } from 'vitest';
import { createGameEngine, type DeathIntent, type GameId, type Player, type PluginContext, type RandomSource, type StartGameRequest, } from '@ticktale/core';
import { createStubDecisionGateway } from '@ticktale/core/testing';
import { createCharacterRegistry, officialCharacters, soldier, } from '../src/index.js';
const broadcaster = {
  kind: 'storyteller'
} as const;
const random: RandomSource = {
  next: () => 0,
  int: (minInclusive) => minInclusive,
  pick: (items) => items[0]!,
  shuffle: (items) => items,
};
/** 士兵本人坐在 3 号位；`self` 与 `state` 是判词唯一会读的字段。 */
function context(selfSeat: number): PluginContext {
  return {
    ...fixtureJournal({ seat: selfSeat, role: 'soldier', mode: 'actual' }),
    ability: fixtureAbility('soldier'),
    self: fixturePlayer({
      status: {
        alive: true, drunk: false, poisoned: false
      },
      seat: selfSeat,
      alive: true,
      role: 'soldier',
      team: 'townsfolk',
      alignment: 'good',
    }),
    state: {},
  } as unknown as PluginContext;
}
function intent(targetSeat: number, tags: DeathIntent['tags']): DeathIntent {
  return {
    target: {
      seat: targetSeat, alive: true
    },
    source: 'test-ability' as DeathIntent['source'],
    sourceSeat: null,
    tags,
  };
}
function immunity() {
  return soldier.hooks.passive!.deathImmunity!;
}
/** 5 人局：士兵（座位 3）+ 两名信息镇民 + 投毒者 + 小恶魔。 */
function request(): StartGameRequest {
  return {
    gameId: 'soldier' as GameId,
    script: {
      roles: ['washerwoman', 'librarian', 'soldier', 'chef', 'empath', 'fortuneteller', 'poisoner', 'imp'],
      minPlayers: 5,
      maxPlayers: 5,
    },
    seats: [
      {
        seat: 1, role: 'washerwoman'
      },
      {
        seat: 2, role: 'librarian'
      },
      {
        seat: 3, role: 'soldier'
      },
      {
        seat: 4, role: 'poisoner'
      },
      {
        seat: 5, role: 'imp'
      },
    ],
    options: {
      spectatorVisibility: 'public'
    },
  };
}
/**
* 首夜：确认爪牙、恶魔互认后，小恶魔挑伪装；投毒者毒士兵（夜里失效、次日黄昏解除，不影响
* 第二夜的免疫）；洗衣妇与图书管理员拿到信息。
* 第二夜：投毒者毒图书管理员，小恶魔夜杀士兵。
*/
const answers: readonly unknown[] = [
  true, // 确认向爪牙展示互认信息
  true, // 确认向恶魔展示互认信息
  ['chef', 'empath', 'fortuneteller'],
  [3],
  {
    type: 'twoPlayersOneRole',
    players: [{
        seat: 2
      }, {
        seat: 3
      }],
    role: 'librarian',
  },
  {
    type: 'noOutsiders'
  },
  [2],
  [3],
];
function seatOf(players: readonly Player[], seat: number): Player {
  const player = players.find((candidate) => candidate.seat === seat);
  if (!player)
    throw new Error(`no player at seat ${seat}`);
  return player;
}
async function enterSecondNight(engine: ReturnType<typeof createGameEngine>): Promise<void> {
  await engine.dispatch({
    type: 'enterDay', actor: broadcaster
  });
  await engine.dispatch({
    type: 'endDay', actor: broadcaster
  });
  await engine.dispatch({
    type: 'enterNight', actor: broadcaster
  });
}
describe('士兵', () => {
  it('没有夜间行动槽位', () => {
    expect(soldier.team).toBe('townsfolk');
    expect(soldier.firstNightOrder).toBeUndefined();
    expect(soldier.order).toBeUndefined();
  });
  it('只挡自己身上的恶魔能力，不挡处决与别的来源', () => {
    expect(immunity()(context(3), intent(3, ['demon-ability']), 'night')).toBe(true);
    // 恶魔杀了别人，士兵不替人挡。
    expect(immunity()(context(3), intent(2, ['demon-ability']), 'night')).toBe(false);
    // 处决与说书人下刀不是恶魔能力。
    expect(immunity()(context(3), intent(3, ['execution']), 'day')).toBe(false);
    expect(immunity()(context(3), intent(3, ['pierce']), 'night')).toBe(false);
  });
  it('恶魔夜杀由死亡管道拦下；处决照常杀死士兵', async () => {
    const engine = createGameEngine({
      registry: createCharacterRegistry([...officialCharacters]),
      gateway: createStubDecisionGateway([...answers, ...Array(5).fill('inFavor')], { autoConfirm: true }),
      random,
    });
    await engine.start(request());
    const state = engine.state;
    await enterSecondNight(engine);
    expect(seatOf(state.players, 3).alive).toBe(true);
    expect(state.journal.entries.filter((entry) => entry.event.type === 'life.changed')).toEqual([]);
    await engine.dispatch({
      type: 'enterDay', actor: broadcaster
    });
    const tally = await engine.dispatch({
      type: 'nominate',
      actor: {
        kind: 'player', seat: 1
      },
      nominee: 3,
    });
    expect(tally.nomination).toMatchObject({
      nominee: 3, result: 'passed'
    });
    const end = await engine.dispatch({
      type: 'endDay', actor: broadcaster
    });
    expect(end.checkpoints.map((checkpoint) => checkpoint.trigger)).toContain('execution');
    expect(seatOf(state.players, 3).alive).toBe(false);
    expect(state.journal.entries.find((entry) => entry.event.type === 'death.resolved' && entry.event.outcome === 'killed' && entry.event.seat === 3)
      ?.event).toMatchObject({
      tags: ['execution'], sourceSeat: null
    });
    expect(state.verdict).toBeNull();
  });
});
