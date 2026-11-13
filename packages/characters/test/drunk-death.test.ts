import { learnInformation } from '../src/ability/ability.js';
import { statusOf } from '@ticktale/core';
import { describe, expect, it, vi } from 'vitest';
import { createGameEngine, type CharacterPlugin, type GameId, type GameInformation, type PluginContext, type RandomSource, type StartGameRequest, } from '@ticktale/core';
import { createStubDecisionGateway } from '@ticktale/core/testing';
import { createCharacterRegistry, officialCharacters, } from '../src/index.js';
/**
* 给共情者补上死亡事件钩子，模拟"夜晚死亡被唤醒"的镇民。
*
* 伪装池引用的是同一个模块对象，所以酒鬼查找伪装角色时会拿到这份扩展版；
* 真实共情者本身没有死亡钩子，这里只是测试用的探针。
*/
vi.mock('../src/townsfolk/empath.js', async (importOriginal) => {
  const actual = await importOriginal<typeof import('../src/townsfolk/empath.js')>();
  return {
    ...actual,
    empath: {
      ...actual.empath,
      hooks: {
        ...actual.empath.hooks,
        // 夜间行动换成空壳，只留下死亡钩子做探针：否则酒鬼每夜还会以
        // 共情者身份被唤醒一次，多消耗网关应答、多写一条 learn。
        onFirstNight: async () => {
        },
        onNight: async () => {
        },
        onDeath: async (ctx: PluginContext) => {
          await learnInformation(ctx, {
            type: 'evilNeighborCount', count: 99
          });
        },
        onOtherDeath: async (ctx: PluginContext) => {
          await learnInformation(ctx, {
            type: 'evilNeighborCount', count: 98
          });
        },
      },
    },
  };
});
const broadcaster = {
  kind: 'storyteller'
} as const;
const random: RandomSource = {
  next: () => 0,
  int: (minInclusive) => minInclusive,
  pick: (items) => items[0]!,
  shuffle: (items) => items,
};
/** 额外放一名无技能镇民进剧本，让共情者成为「不在场」的伪装候选。 */
const soldier: CharacterPlugin = {
  id: 'test-soldier',
  team: 'townsfolk',
  hooks: {},
};
/** 6 人局：酒鬼（座位 4）伪装成不在场的共情者。 */
function request(): StartGameRequest {
  return {
    gameId: 'drunk-death' as GameId,
    script: {
      roles: [...officialCharacters.map((plugin) => plugin.id), soldier.id],
      minPlayers: 6,
      maxPlayers: 6,
    },
    seats: [
      {
        seat: 1, role: 'washerwoman'
      },
      {
        seat: 2, role: 'librarian'
      },
      {
        seat: 3, role: soldier.id
      },
      {
        seat: 4, role: 'drunk'
      },
      {
        seat: 5, role: 'poisoner'
      },
      {
        seat: 6, role: 'imp'
      },
    ],
    options: {
      spectatorVisibility: 'public'
    },
    setupChoices: new Map([[4, {
          disguise: 'empath'
        }]]),
  };
}
/**
* 首夜：确认爪牙、恶魔互认后，小恶魔选三个伪装；投毒者毒 3；洗衣妇与图书管理员各提交一次
* 二人一角色表单（2 + 3 为图书管理员，4 + 1 为酒鬼）。
*/
const firstNightAnswers: readonly unknown[] = [
  true, // 确认向爪牙展示互认信息
  true, // 确认向恶魔展示互认信息
  ['chef', 'empath', 'fortuneteller'],
  [3],
  {
    type: 'twoPlayersOneRole', players: [{
        seat: 2
      }, {
        seat: 3
      }], role: 'librarian'
  },
  {
    type: 'twoPlayersOneRole', players: [{
        seat: 4
      }, {
        seat: 1
      }], role: 'drunk'
  },
];
function learnsAt(engine: ReturnType<typeof createGameEngine>, seat: number): unknown[] {
  return engine.state.journal.entries
    .filter((entry) => entry.event.type === 'information.received' && entry.event.actualMessage.type !== 'identity' &&
    entry.audience.kind === 'seat' &&
    entry.audience.seat === seat)
    .map((entry) => (entry.event.type === 'information.received' ? entry.event.actualMessage : entry.event));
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
function engineWith(answers: readonly unknown[]): ReturnType<typeof createGameEngine> {
  return createGameEngine({
    registry: createCharacterRegistry([...officialCharacters, soldier]),
    gateway: createStubDecisionGateway([...firstNightAnswers, ...answers], { autoConfirm: true }),
    random,
  });
}
describe('酒鬼的死亡事件委托', () => {
  it('夜晚死亡时按伪装角色被唤醒，但拿到的是假信息', async () => {
    const fake: GameInformation = {
      type: 'evilNeighborCount', count: 0
    };
    const engine = engineWith([
      [2], // 第二夜投毒者毒 2
      [4], // 第二夜小恶魔杀酒鬼
      fake, // 酒鬼的假共情者：死亡唤醒后的信息被替换
    ]);
    await engine.start(request());
    await enterSecondNight(engine);
    // 伪装角色的 onDeath 确实跑了（99 是它想说出的真相），
    // 伪装插件显式选择说书人的假数字。
    expect(learnsAt(engine, 4)).toEqual([fake]);
    const drunkSeat = engine.state.players.find((player) => player.seat === 4)!;
    expect(drunkSeat.role).toBe('drunk');
    // 酒鬼永远醉：死亡不解除醉酒，复活后伪装行动才会继续被换成假话。
    expect(statusOf(drunkSeat).drunk).toBe(true);
  });
  it('其他玩家夜晚死亡时同样委托 onOtherDeath，信息仍是假的', async () => {
    const fake: GameInformation = {
      type: 'evilNeighborCount', count: 1
    };
    const engine = engineWith([
      [2], // 第二夜投毒者毒 2
      [1], // 第二夜小恶魔杀洗衣妇
      fake, // 酒鬼的假共情者：旁观死亡时的信息被替换
    ]);
    await engine.start(request());
    await enterSecondNight(engine);
    expect(learnsAt(engine, 4)).toEqual([fake]);
    const drunkSeat = engine.state.players.find((player) => player.seat === 4)!;
    expect(drunkSeat.alive).toBe(true);
    expect(statusOf(drunkSeat).drunk).toBe(true);
  });
});
