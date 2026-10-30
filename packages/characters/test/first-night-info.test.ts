import { describe, expect, it } from 'vitest';
import type {
  LearnQuery,
  NightContext,
  PlayerRef,
  RandomSource,
  RoleId,
  Team,
} from '@ticktale/core';
import { createStubStoryteller } from '@ticktale/core/testing';
import type { StubStoryteller } from '@ticktale/core/testing';
import { investigator, librarian, washerwoman } from '../src/index.js';

interface PlayerSpec {
  readonly seat: number;
  readonly role: RoleId;
  readonly team: Team;
  readonly alive?: boolean;
  readonly perceivedRole?: RoleId;
  readonly perceivedTeam?: Team;
}

interface Harness {
  readonly ctx: NightContext;
  readonly learned: readonly LearnQuery[];
  readonly storyteller: StubStoryteller;
}

function alignmentOf(team: Team): 'good' | 'evil' {
  return team === 'minion' || team === 'demon' ? 'evil' : 'good';
}

function makeHarness(options: {
  readonly selfSeat: number;
  readonly players: readonly PlayerSpec[];
  readonly answers: readonly unknown[];
  readonly targetFirst?: boolean;
}): Harness {
  const learned: LearnQuery[] = [];
  const ref = (player: PlayerSpec): PlayerRef => ({
    seat: player.seat,
    alive: player.alive ?? true,
  });
  const self = options.players.find((player) => player.seat === options.selfSeat);
  if (!self) throw new Error('self seat missing from players');
  const storyteller = createStubStoryteller({ answers: options.answers });
  const random: RandomSource = {
    next: () => (options.targetFirst === false ? 0.9 : 0.1),
    int: (minInclusive) => minInclusive,
    pick: (items) => items[0]!,
    shuffle: (items) => items,
  };

  const ctx = {
    self: {
      ...ref(self),
      role: self.role,
      team: self.team,
      alignment: alignmentOf(self.team),
    },
    players: options.players.map(ref),
    query: {
      candidates: async (
        filter: {
          readonly team?: Team;
          readonly role?: RoleId;
          readonly exclude?: readonly number[];
        } = {},
      ) =>
        options.players
          .filter((player) => (player.alive ?? true) && !(filter.exclude ?? []).includes(player.seat))
          .filter(
            (player) =>
              filter.team === undefined ||
              (player.perceivedTeam ?? player.team) === filter.team,
          )
          .filter(
            (player) =>
              filter.role === undefined ||
              (player.perceivedRole ?? player.role) === filter.role,
          )
          .map(ref),
      perceive: async (player: PlayerRef) => {
        const target = options.players.find((candidate) => candidate.seat === player.seat);
        if (!target) throw new Error(`no player at seat ${player.seat}`);
        const team = target.perceivedTeam ?? target.team;
        return {
          ...ref(target),
          role: target.perceivedRole ?? target.role,
          team,
          alignment: alignmentOf(team),
        };
      },
    },
    storyteller,
    random,
    learn: async (info: LearnQuery) => {
      learned.push(info);
    },
  } as unknown as NightContext;

  return { ctx, learned, storyteller };
}

function choosePlayerQuestions(storyteller: StubStoryteller) {
  return storyteller.decided.map((question) => {
    expect(question.type).toBe('choosePlayer');
    if (question.type !== 'choosePlayer') throw new Error('not a choosePlayer question');
    return question;
  });
}

const basePlayers: readonly PlayerSpec[] = [
  { seat: 1, role: 'washerwoman', team: 'townsfolk' },
  { seat: 2, role: 'librarian', team: 'townsfolk' },
  { seat: 3, role: 'investigator', team: 'townsfolk' },
  { seat: 4, role: 'poisoner', team: 'minion' },
  { seat: 5, role: 'imp', team: 'demon' },
];

describe('首夜两名玩家一个角色', () => {
  it('洗衣妇从登记为镇民的人里选命中与陪衬，角色取登记结果', async () => {
    const { ctx, learned, storyteller } = makeHarness({
      selfSeat: 1,
      players: basePlayers,
      answers: [
        [{ seat: 2, alive: true }],
        [{ seat: 4, alive: true }],
      ],
    });

    await washerwoman.hooks.onFirstNight!(ctx);

    expect(learned).toEqual([
      {
        type: 'twoPlayersOneRole',
        players: [
          { seat: 2, alive: true },
          { seat: 4, alive: true },
        ],
        role: 'librarian',
      },
    ]);
    const [targetQuestion, decoyQuestion] = choosePlayerQuestions(storyteller);
    if (!targetQuestion || !decoyQuestion) throw new Error('expected two questions');
    expect(targetQuestion.candidates.map((player) => player.seat)).toEqual([2, 3]);
    expect(decoyQuestion.candidates.map((player) => player.seat)).toEqual([3, 4, 5]);
    expect(targetQuestion.count).toEqual({ min: 1, max: 1 });
  });

  it('两名玩家的位置随机化，角色持有者不会总在第一位', async () => {
    const { ctx, learned } = makeHarness({
      selfSeat: 1,
      players: basePlayers,
      answers: [
        [{ seat: 2, alive: true }],
        [{ seat: 4, alive: true }],
      ],
      targetFirst: false,
    });

    await washerwoman.hooks.onFirstNight!(ctx);

    expect(learned).toEqual([
      {
        type: 'twoPlayersOneRole',
        players: [
          { seat: 4, alive: true },
          { seat: 2, alive: true },
        ],
        role: 'librarian',
      },
    ]);
  });

  it('没有登记为镇民的其他玩家时直接得知没有镇民，不询问说书人', async () => {
    const { ctx, learned, storyteller } = makeHarness({
      selfSeat: 1,
      players: [
        { seat: 1, role: 'washerwoman', team: 'townsfolk' },
        { seat: 2, role: 'poisoner', team: 'minion' },
        { seat: 3, role: 'imp', team: 'demon' },
      ],
      answers: [],
    });

    await washerwoman.hooks.onFirstNight!(ctx);

    expect(learned).toEqual([{ type: 'noTownsfolk' }]);
    expect(storyteller.decided).toHaveLength(0);
  });

  it('学习的角色来自登记层，不是真实角色', async () => {
    const { ctx, learned } = makeHarness({
      selfSeat: 1,
      players: [
        { seat: 1, role: 'washerwoman', team: 'townsfolk' },
        {
          seat: 2,
          role: 'spy',
          team: 'minion',
          perceivedRole: 'librarian',
          perceivedTeam: 'townsfolk',
        },
        { seat: 3, role: 'imp', team: 'demon' },
      ],
      answers: [
        [{ seat: 2, alive: true }],
        [{ seat: 3, alive: true }],
      ],
    });

    await washerwoman.hooks.onFirstNight!(ctx);

    expect(learned).toEqual([
      expect.objectContaining({ type: 'twoPlayersOneRole', role: 'librarian' }),
    ]);
  });
});

describe('图书管理员与调查员', () => {
  const outsiderPlayers: readonly PlayerSpec[] = [
    { seat: 1, role: 'washerwoman', team: 'townsfolk' },
    { seat: 2, role: 'librarian', team: 'townsfolk' },
    { seat: 3, role: 'drunk', team: 'outsider' },
    { seat: 4, role: 'poisoner', team: 'minion' },
    { seat: 5, role: 'imp', team: 'demon' },
  ];

  it('图书管理员指出外来者，没有外来者时报告 absence', async () => {
    const withOutsider = makeHarness({
      selfSeat: 2,
      players: outsiderPlayers,
      answers: [
        [{ seat: 3, alive: true }],
        [{ seat: 5, alive: true }],
      ],
    });
    await librarian.hooks.onFirstNight!(withOutsider.ctx);
    expect(withOutsider.learned).toEqual([
      expect.objectContaining({ type: 'twoPlayersOneRole', role: 'drunk' }),
    ]);

    const withoutOutsider = makeHarness({
      selfSeat: 2,
      players: basePlayers,
      answers: [],
    });
    await librarian.hooks.onFirstNight!(withoutOutsider.ctx);
    expect(withoutOutsider.learned).toEqual([{ type: 'noOutsiders' }]);
  });

  it('调查员指出爪牙，没有爪牙时报告 absence', async () => {
    const withMinion = makeHarness({
      selfSeat: 3,
      players: basePlayers,
      answers: [
        [{ seat: 4, alive: true }],
        [{ seat: 1, alive: true }],
      ],
    });
    await investigator.hooks.onFirstNight!(withMinion.ctx);
    expect(withMinion.learned).toEqual([
      expect.objectContaining({ type: 'twoPlayersOneRole', role: 'poisoner' }),
    ]);

    const withoutMinion = makeHarness({
      selfSeat: 3,
      players: outsiderPlayers.filter((player) => player.team !== 'minion'),
      answers: [],
    });
    await investigator.hooks.onFirstNight!(withoutMinion.ctx);
    expect(withoutMinion.learned).toEqual([{ type: 'noMinions' }]);
  });
});
