import { fixtureJournal } from './effect-fixture.js';
import { fixturePlayer } from './effect-fixture.js';
import { describe, expect, it } from 'vitest';
import type { GameInformation, NightContext, PlayerRef, RandomSource, RoleId, Team, } from '@ticktale/core';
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
  readonly learned: readonly GameInformation[];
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
  const learned: GameInformation[] = [];
  const ref = (player: PlayerSpec): PlayerRef => ({
    seat: player.seat,
    alive: player.alive ?? true,
  });
  const self = options.players.find((player) => player.seat === options.selfSeat);
  if (!self)
    throw new Error('self seat missing from players');
  const storyteller = createStubStoryteller({
    answers: options.answers
  });
  const random: RandomSource = {
    next: () => (options.targetFirst === false ? 0.9 : 0.1),
    int: (minInclusive) => minInclusive,
    pick: (items) => items[0]!,
    shuffle: (items) => items,
  };
  const journal = fixtureJournal({ seat: self.seat, role: self.role, mode: 'actual', alignment: alignmentOf(self.team), alive: self.alive ?? true });
  const ctx = {
    ...journal,
    ability: journal.ability,
    self: fixturePlayer({
      status: {
        alive: true, drunk: false, poisoned: false
      },
      ...ref(self),
      role: self.role,
      team: self.team,
      alignment: alignmentOf(self.team),
    }),
    players: options.players.map(player => fixturePlayer(player)),
    registration: {
      candidates: async (filter: {
        readonly team?: Team;
        readonly role?: RoleId;
        readonly exclude?: readonly number[];
      } = {}) => options.players
        .filter((player) => (player.alive ?? true) && !(filter.exclude ?? []).includes(player.seat))
        .filter((player) => filter.team === undefined ||
        (player.perceivedTeam ?? player.team) === filter.team)
        .filter((player) => filter.role === undefined ||
        (player.perceivedRole ?? player.role) === filter.role)
        .map(ref),
      identity: async (player: PlayerRef) => {
        const target = options.players.find((candidate) => candidate.seat === player.seat);
        if (!target)
          throw new Error(`no player at seat ${player.seat}`);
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
    inform: async (info: GameInformation) => {
      await journal.inform(info);
      learned.push(info);
    },
  } as unknown as NightContext;
  return {
    ctx, learned, storyteller
  };
}
function informationQuestion(storyteller: StubStoryteller) {
  expect(storyteller.decided).toHaveLength(1);
  const question = storyteller.decided[0]!;
  if (question.type !== 'freeform' || question.form?.type !== 'pairInformation')
    throw new Error('expected pair information');
  return question;
}
const pair = (first: number, second: number, role: string): GameInformation => ({
  type: 'twoPlayersOneRole', players: [{
      seat: first
    }, {
      seat: second
    }], role,
});
const basePlayers: readonly PlayerSpec[] = [
  {
    seat: 1, role: 'washerwoman', team: 'townsfolk'
  },
  {
    seat: 2, role: 'librarian', team: 'townsfolk'
  },
  {
    seat: 3, role: 'investigator', team: 'townsfolk'
  },
  {
    seat: 4, role: 'poisoner', team: 'minion'
  },
  {
    seat: 5, role: 'imp', team: 'demon'
  },
];
describe('首夜两名玩家一个角色', () => {
  it('一次决策提供全部允许的玩家和登记角色组合，并拒绝非法组合', async () => {
    const { ctx, learned, storyteller } = makeHarness({
      selfSeat: 1, players: basePlayers, answers: [pair(2, 4, 'librarian')]
    });
    await washerwoman.hooks.onFirstNight!(ctx);
    expect(learned).toEqual([pair(2, 4, 'librarian')]);
    const question = informationQuestion(storyteller);
    expect(question.form).toEqual({
      type: 'pairInformation', allowNone: false, noneType: 'noTownsfolk', pairs: [
        {
          first: 1, second: 2, roles: ['washerwoman', 'librarian']
        },
        {
          first: 1, second: 3, roles: ['washerwoman', 'investigator']
        },
        {
          first: 1, second: 4, roles: ['washerwoman']
        },
        {
          first: 1, second: 5, roles: ['washerwoman']
        },
        {
          first: 2, second: 3, roles: ['librarian', 'investigator']
        },
        {
          first: 2, second: 4, roles: ['librarian']
        },
        {
          first: 2, second: 5, roles: ['librarian']
        },
        {
          first: 3, second: 4, roles: ['investigator']
        },
        {
          first: 3, second: 5, roles: ['investigator']
        },
      ]
    });
    expect(question.schema.parse(pair(1, 4, 'washerwoman'))).toEqual(pair(1, 4, 'washerwoman'));
    expect(question.schema.parse(pair(1, 2, 'librarian'))).toEqual(pair(1, 2, 'librarian'));
    expect(() => question.schema.parse(pair(1, 4, 'librarian'))).toThrow();
    expect(() => question.schema.parse(pair(4, 5, 'librarian'))).toThrow();
    expect(() => question.schema.parse(pair(2, 4, 'investigator'))).toThrow();
    expect(() => question.schema.parse(pair(2, 2, 'librarian'))).toThrow();
    expect(() => question.schema.parse({
      type: 'noTownsfolk'
    })).toThrow();
    expect(question.schema.parse(pair(4, 2, 'librarian'))).toEqual(pair(4, 2, 'librarian'));
    expect(() => question.schema.parse({
      ...pair(2, 4, 'librarian'), players: [{
          seat: 2, alive: false
        }, {
          seat: 4, alive: false
        }]
    })).toThrow();
  });
  it('没有登记为镇民的其他玩家时，改为展示本人与任意一名玩家（洗衣妇官方特例）', async () => {
    const { ctx, learned, storyteller } = makeHarness({
      selfSeat: 1, players: [basePlayers[0]!, basePlayers[3]!, basePlayers[4]!], answers: [pair(1, 4, 'washerwoman')]
    });
    await washerwoman.hooks.onFirstNight!(ctx);
    expect(learned).toEqual([pair(1, 4, 'washerwoman')]);
    const question = informationQuestion(storyteller);
    expect(question.form).toEqual({
      type: 'pairInformation', allowNone: false, noneType: 'noTownsfolk', pairs: [
        {
          first: 1, second: 4, roles: ['washerwoman']
        },
        {
          first: 1, second: 5, roles: ['washerwoman']
        },
      ]
    });
    expect(() => question.schema.parse(pair(4, 5, 'washerwoman'))).toThrow();
    expect(question.schema.parse(pair(4, 1, 'washerwoman'))).toEqual(pair(4, 1, 'washerwoman'));
  });
  it('学习的角色来自登记层，不是真实角色', async () => {
    const { ctx, learned } = makeHarness({
      selfSeat: 1, players: [basePlayers[0]!, {
          seat: 2, role: 'spy', team: 'minion', perceivedRole: 'librarian', perceivedTeam: 'townsfolk'
        }, basePlayers[4]!], answers: [pair(2, 5, 'librarian')]
    });
    await washerwoman.hooks.onFirstNight!(ctx);
    expect(learned).toEqual([pair(2, 5, 'librarian')]);
  });
});
describe('图书管理员与调查员', () => {
  it('图书管理员可报告外来者或无人，调查员报告爪牙', async () => {
    const outsiders: readonly PlayerSpec[] = [...basePlayers.slice(0, 2), {
        seat: 3, role: 'drunk', team: 'outsider'
      }, ...basePlayers.slice(3)];
    const present = makeHarness({
      selfSeat: 2, players: outsiders, answers: [pair(3, 5, 'drunk')]
    });
    await librarian.hooks.onFirstNight!(present.ctx);
    expect(present.learned).toEqual([pair(3, 5, 'drunk')]);
    expect(informationQuestion(present.storyteller).form).toEqual({
      type: 'pairInformation', allowNone: false, noneType: 'noOutsiders', pairs: [
        {
          first: 1, second: 3, roles: ['drunk']
        },
        {
          first: 2, second: 3, roles: ['drunk']
        },
        {
          first: 3, second: 4, roles: ['drunk']
        },
        {
          first: 3, second: 5, roles: ['drunk']
        },
      ]
    });
    const absent = makeHarness({
      selfSeat: 2, players: basePlayers, answers: [{
          type: 'noOutsiders'
        }]
    });
    await librarian.hooks.onFirstNight!(absent.ctx);
    expect(absent.learned).toEqual([{
        type: 'noOutsiders'
      }]);
    expect(informationQuestion(absent.storyteller).form).toEqual({
      type: 'pairInformation', pairs: [], allowNone: true, noneType: 'noOutsiders'
    });
    const minions = makeHarness({
      selfSeat: 3, players: basePlayers, answers: [pair(4, 1, 'poisoner')]
    });
    await investigator.hooks.onFirstNight!(minions.ctx);
    expect(minions.learned).toEqual([pair(4, 1, 'poisoner')]);
  });
});

it('Investigator with no registered minion offers an explicit no-minions answer with no pairs', async()=>{
 const absent=makeHarness({selfSeat:3,players:basePlayers.filter(player=>player.team!=='minion'),answers:[{type:'noMinions'}]});
 await investigator.hooks.onFirstNight!(absent.ctx);
 expect(informationQuestion(absent.storyteller).form).toEqual({type:'pairInformation',pairs:[],allowNone:true,noneType:'noMinions'});
 expect(absent.learned).toEqual([{type:'noMinions'}]);
});
