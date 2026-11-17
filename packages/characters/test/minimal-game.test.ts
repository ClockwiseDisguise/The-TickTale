import { statusOf } from '@ticktale/core';
import { describe, expect, it } from 'vitest';
import { createGameEngine, type GameId, type GameInformation, type Player, type RandomSource, type StartGameRequest, } from '@ticktale/core';
import { createStubDecisionGateway } from '@ticktale/core/testing';
import { createCharacterRegistry, officialCharacters, } from '../src/index.js';
const broadcaster = {
  kind: 'storyteller'
} as const;
const random: RandomSource = {
  next: () => 0,
  int: (minInclusive) => minInclusive,
  pick: (items) => items[0]!,
  shuffle: (items) => items,
};
/**
* 5 人最小局：洗衣妇 / 图书管理员 / 调查员 / 投毒者 / 小恶魔。
* 首夜先确认邪恶互认并选择恶魔伪装（14），投毒者随后（58），三件套再行动（126/128/130）。
*/
function startRequest(): StartGameRequest {
  return {
    gameId: 'minimal-game' as GameId,
    script: {
      roles: ['washerwoman', 'librarian', 'investigator', 'chef', 'empath', 'fortuneteller', 'poisoner', 'imp'],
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
        seat: 3, role: 'investigator'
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
/** 首夜被投毒者下毒的洗衣妇应该看到这条假信息，而不是她本来该拿到的两人一角色。 */
const fakeInfo: GameInformation = {
  type: 'twoPlayersOneRole',
  players: [
    {
      seat: 2
    },
    {
      seat: 3
    },
  ],
  role: 'investigator',
};
/**
* 首夜决策：说书人确认爪牙、恶魔互认后选恶魔伪装；投毒者选 1；洗衣妇中毒，整体信息表单
* 裁定为 `fakeInfo`；图书管理员获知没有外来者；调查员获知座位 4 / 1 中有投毒者。
*/
const firstNightAnswers: readonly unknown[] = [
  true, // 确认向爪牙展示互认信息
  true, // 确认向恶魔展示互认信息
  ['chef', 'empath', 'fortuneteller'],
  [1],
  fakeInfo,
  {
    type: 'noOutsiders'
  },
  {
    type: 'twoPlayersOneRole',
    players: [{
        seat: 4
      }, {
        seat: 1
      }],
    role: 'poisoner',
  },
];
function seatOf(players: readonly Player[], seat: number): Player {
  const player = players.find((candidate) => candidate.seat === seat);
  if (!player)
    throw new Error(`no player at seat ${seat}`);
  return player;
}
describe('最小可跑测试局', () => {
  it('中毒→假信息→入夜解毒→夜杀→处决恶魔的完整一轮', async () => {
    const registry = createCharacterRegistry([...officialCharacters]);
    const gateway = createStubDecisionGateway([
      ...firstNightAnswers,
      [3], // 第二夜投毒者改毒调查员
      [1], // 第二夜小恶魔杀洗衣妇
      'inFavor',
      'inFavor',
      'inFavor',
      'inFavor',
      'inFavor', // 死者的票在引擎里仍会计入（UNLIMITED_VOTES 哨兵）
    ], { autoConfirm: true });
    const engine = createGameEngine({ registry, gateway, random });

    await engine.start(startRequest());
    const state = engine.state;
    const learned = new Map(state.journal.entries
      .filter((entry) => entry.event.type === 'information.received' && entry.event.actualMessage.type !== 'identity' && entry.audience.kind === 'seat')
      .map((entry) => {
      if (entry.audience.kind !== 'seat')
        throw new Error('unreachable');
      return [entry.audience.seat, (entry.event.type === 'information.received' ? entry.event.actualMessage : entry.event) as GameInformation] as const;
    }));
    expect(learned.size).toBe(5);
    expect(learned.get(1)).toEqual(fakeInfo);
    expect(learned.get(2)).toEqual({
      type: 'noOutsiders'
    });
    expect(learned.get(3)).toEqual({
      type: 'twoPlayersOneRole',
      players: [
        {
          seat: 4
        },
        {
          seat: 1
        },
      ],
      role: 'poisoner',
    });
    expect(statusOf(seatOf(state.players, 1)).poisoned).toBe(true);
    await engine.dispatch({
      type: 'enterDay', actor: broadcaster
    });
    expect(state.phase).toBe('day');
    expect(statusOf(seatOf(state.players, 1)).poisoned).toBe(true);
    // 第一天不处决，由说书人收尾白天后开夜：毒在 dusk 解除，随后第二夜开跑。
    await engine.dispatch({
      type: 'endDay', actor: broadcaster
    });
    await engine.dispatch({
      type: 'enterNight', actor: broadcaster
    });
    expect(state.phase).toBe('night');
    expect(statusOf(seatOf(state.players, 1)).poisoned).toBe(false);
    expect(statusOf(seatOf(state.players, 3)).poisoned).toBe(true);
    expect(seatOf(state.players, 1).alive).toBe(false);
    const nightDeath = state.journal.entries.find((entry) => entry.event.type === 'death.resolved' && entry.event.seat === 1);
    expect(nightDeath?.event).toMatchObject({
      seat: 1,
      tags: ['demon-ability'],
      sourceSeat: 5,
    });
    expect(state.journal.entries.some((entry) => entry.event.type === 'life.announced' &&
      entry.audience.kind === 'public' &&
      entry.event.seat === 1)).toBe(false);
    const dawn = await engine.dispatch({
      type: 'enterDay', actor: broadcaster
    });
    expect(dawn.ended).toBe(false);
    expect(state.journal.entries.some((entry) => entry.event.type === 'life.announced' &&
      entry.audience.kind === 'public' &&
      entry.event.seat === 1)).toBe(true);
    const tally = await engine.dispatch({
      type: 'nominate',
      actor: {
        kind: 'player', seat: 2
      },
      nominee: 5,
    });
    expect(tally.nomination).toMatchObject({
      nominator: 2,
      nominee: 5,
      votes: 5,
      threshold: 2,
      result: 'passed',
      tied: false,
    });
    const end = await engine.dispatch({
      type: 'endDay', actor: broadcaster
    });
    expect(end.ended).toBe(true);
    expect(end.checkpoints.map((checkpoint) => checkpoint.trigger)).toEqual([
      'execution',
    ]);
    expect(state.status).toBe('ended');
    expect(state.verdict).toEqual({
      winner: 'good', reason: 'all-demons-dead'
    });
    expect(seatOf(state.players, 5).alive).toBe(false);
  });
  it('恶魔中毒时照常选人，但击杀静默失效', async () => {
    const registry = createCharacterRegistry([...officialCharacters]);
    const engine = createGameEngine({
      registry,
      gateway: createStubDecisionGateway([
        ...firstNightAnswers,
        [5], // 第二夜投毒者毒小恶魔
        [2], // 小恶魔照常选择图书管理员
      ], { autoConfirm: true }),
      random,
    });
    await engine.start(startRequest());
    const state = engine.state;
    await engine.dispatch({
      type: 'enterDay', actor: broadcaster
    });
    await engine.dispatch({
      type: 'endDay', actor: broadcaster
    });
    await engine.dispatch({
      type: 'enterNight', actor: broadcaster
    });
    expect(statusOf(seatOf(state.players, 5)).poisoned).toBe(true);
    expect(seatOf(state.players, 2).alive).toBe(true);
    expect(state.journal.entries.filter((entry) => entry.event.type === 'life.changed')).toEqual([]);
    expect(engine.state.phase).toBe('night');
  });
  it('小恶魔自杀后由说书人挑一名爪牙接任，善良不会因恶魔全灭获胜', async () => {
    const registry = createCharacterRegistry([...officialCharacters]);
    const engine = createGameEngine({
      registry,
      gateway: createStubDecisionGateway([
        ...firstNightAnswers,
        [2], // 第二夜投毒者毒图书管理员
        [5], // 第二夜小恶魔自杀
        [4], // 说书人选择投毒者接任
      ], { autoConfirm: true }),
      random,
    });
    await engine.start(startRequest());
    const state = engine.state;
    await engine.dispatch({
      type: 'enterDay', actor: broadcaster
    });
    await engine.dispatch({
      type: 'endDay', actor: broadcaster
    });
    const night = await engine.dispatch({
      type: 'enterNight', actor: broadcaster
    });
    expect(night.ended).toBe(false);
    expect(seatOf(state.players, 5).alive).toBe(false);
    expect(seatOf(state.players, 4).role).toBe('imp');
    expect(seatOf(state.players, 4).alive).toBe(true);
    // 投毒者换角色走 onAbilityLost，当晚下的毒在下毒者失能时一并解除。
    expect(statusOf(seatOf(state.players, 2)).poisoned).toBe(false);
    // 接任发生在同一夜的死亡结算里，新小恶魔不再重复行动。
    expect(state.journal.entries.filter((entry) => entry.event.type === 'life.changed')).toHaveLength(1);
    const dawn = await engine.dispatch({
      type: 'enterDay', actor: broadcaster
    });
    expect(dawn.ended).toBe(false);
    expect(state.verdict).toBeNull();
  });
});
