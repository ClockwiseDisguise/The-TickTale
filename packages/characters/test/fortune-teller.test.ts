import { fixtureRegistration, fixtureInformationPlanAnswer } from './effect-fixture.js';
import { confirmationFixtureAnswer } from '@ticktale/core/testing';
import { fixtureJournal } from './effect-fixture.js';
import { fixturePlayer } from './effect-fixture.js';
import { memorySnapshot, memoryUpdate } from './effect-fixture.js';
import { describe, expect, it } from 'vitest';
import { createGameEngine, type Alignment, type GameId, type GameInformation, type NightContext, type PlayerRef, type RandomSource, type RoleId, type StartGameRequest, type Team, } from '@ticktale/core';
import { createStubDecisionGateway } from '@ticktale/core/testing';
import { createCharacterRegistry, fortuneTeller, officialCharacters, } from '../src/index.js';
interface PlayerSpec {
  readonly seat: number;
  readonly role: RoleId;
  readonly team: Team;
  readonly alive?: boolean;
  /** 覆盖登记结果，用来验证占卜师读 registration.identity 的队伍。 */
  readonly registeredTeam?: Team;
  readonly registeredAlignment?: Alignment;
}
interface Harness {
  readonly ctx: NightContext;
  readonly state: Record<string, unknown>;
  readonly decided: readonly {
    readonly type: string;
    readonly candidates?: readonly PlayerRef[];
  }[];
  readonly chosen: readonly PlayerRef[][];
  readonly learned: readonly GameInformation[];
  readonly journal: import('@ticktale/core').GameJournal;
}
function makeHarness(options: {
  readonly selfRole?: RoleId;
  readonly players: readonly PlayerSpec[];
  readonly decideAnswers?: readonly (readonly number[])[];
  readonly chooseAnswers?: readonly (readonly number[])[];
}): Harness {
  const selfRole = options.selfRole ?? 'fortuneteller';
  const decideAnswers = [...(options.decideAnswers ?? [])];
  const chooseAnswers = [...(options.chooseAnswers ?? [])];
  const state: Record<string, unknown> = {};
  const decided: {
    type: string;
    candidates?: readonly PlayerRef[];
  }[] = [];
  const chosen: PlayerRef[][] = [];
  const learned: GameInformation[] = [];
  const bySeat = new Map(options.players.map((player) => [player.seat, player]));
  const ref = (seat: number): PlayerRef => {
    const spec = bySeat.get(seat);
    if (!spec)
      throw new Error(`no player at seat ${seat}`);
    return {
      seat, alive: spec.alive ?? true
    };
  };
  const journal = fixtureJournal({ seat: 2, role: 'fortuneteller', mode: selfRole === 'drunk' ? 'simulated' : 'actual', sourceRole: selfRole });
  const ctx = {
    ...journal,
    ability: journal.ability,
    self: fixturePlayer({
      status: {
        alive: true, drunk: false, poisoned: false
      },
      seat: 2,
      alive: true,
      role: selfRole,
      team: 'townsfolk',
      alignment: 'good',
    }),
    players: options.players.map(player => fixturePlayer(player)),
    get state() {
      return memorySnapshot(state);
    },
    update: memoryUpdate(state),
    registration: fixtureRegistration(async (target: PlayerRef) => {
        const spec = bySeat.get(target.seat);
        if (!spec)
          throw new Error(`no player at seat ${target.seat}`);
        const team = spec.registeredTeam ?? spec.team;
        return {
          seat: spec.seat,
          role: spec.role,
          team,
          alignment: spec.registeredAlignment ?? (team === 'minion' || team === 'demon' ? 'evil' : 'good'),
        };
    }),
    storyteller: {
      decide: async (question: {
        readonly form?: { readonly value?: object };
        readonly type: string;
        readonly candidates?: readonly PlayerRef[];
      }) => {
        const fixture = confirmationFixtureAnswer(question); if (fixture) return fixture.answer;
        if (question.type === 'freeform') {
          const typed = question as import('@ticktale/core').StorytellerQuestion;
          if (selfRole === 'drunk' && typed.type === 'freeform' && typed.form?.type === 'informationPlan') {
            const option = typed.form.plan.options.find(option => 'yes' in option.message && !option.message.yes)!;
            return { planId: typed.form.plan.id, revision: typed.form.plan.revision, optionId: option.id };
          }
          return fixtureInformationPlanAnswer(typed) ?? { ...question.form?.value, yes: false };
        }
        decided.push(question);
        const seats = decideAnswers.shift();
        if (!seats)
          throw new Error('no scripted storyteller answer left');
        return seats.map(ref);
      },
    },
    choose: {
      players: async () => {
        const seats = chooseAnswers.shift();
        if (!seats)
          throw new Error('no scripted player answer left');
        chosen.push(seats.map(ref));
        return seats.map(ref);
      },
    },
    inform: async (info: GameInformation) => {
      await journal.inform(info);
      learned.push(info);
    },
  } as unknown as NightContext;
  return {
    ctx, state, decided, chosen, learned, journal: journal.journal
  };
}
const players: readonly PlayerSpec[] = [
  {
    seat: 1, role: 'empath', team: 'townsfolk'
  },
  {
    seat: 2, role: 'fortuneteller', team: 'townsfolk'
  },
  {
    seat: 3, role: 'librarian', team: 'townsfolk'
  },
  {
    seat: 4, role: 'spy', team: 'minion', registeredTeam: 'demon'
  },
  {
    seat: 5, role: 'imp', team: 'demon'
  },
];
describe('占卜师', () => {
  it('首夜与其他夜晚共用占卜行动', () => {
    expect(fortuneTeller.team).toBe('townsfolk');
    expect(fortuneTeller.firstNightOrder).toBe(250);
    expect(fortuneTeller.order).toBe(250);
    expect(fortuneTeller.hooks.onFirstNight).toBe(fortuneTeller.hooks.onNight);
  });
  it('发牌不选干扰项，首次占卜前只从真实善良玩家中选一次', async () => {
    const harness = makeHarness({
      players, decideAnswers: [[1]], chooseAnswers: [[2, 3], [2, 3]]
    });
    await fortuneTeller.hooks.onSetup?.(harness.ctx);
    expect(harness.decided).toHaveLength(0);
    await fortuneTeller.hooks.onFirstNight!(harness.ctx);
    await fortuneTeller.hooks.onNight!(harness.ctx);
    expect(harness.decided).toHaveLength(1);
    expect(harness.decided[0]?.type).toBe('choosePlayer');
    expect(harness.decided[0]?.candidates?.map((player) => player.seat)).toEqual([
      1, 2, 3,
    ]);
    expect(harness.state.fortuneTeller).toEqual({
      redHerringSeat: 1
    });
    expect(harness.journal.entries.filter(e => e.event.type === 'setup.applied').map(e => e.event)).toEqual([{
        type: 'setup.applied', abilityKey: 'divination', role: 'fortuneteller', rule: 'redHerring', targetSeat: 1
      }]);
    expect(harness.journal.entries.filter(entry => entry.audience.kind === 'truth').every(entry => entry.actorSeat === 2)).toBe(true);
  });
  it('每夜选两名玩家，按干扰项与登记后的恶魔作答', async () => {
    const harness = makeHarness({
      players,
      decideAnswers: [[1]],
      chooseAnswers: [
        [2, 3],
        [3, 5],
        [1, 3],
        [4, 3],
      ],
    });
    await fortuneTeller.hooks.onFirstNight!(harness.ctx);
    await fortuneTeller.hooks.onNight!(harness.ctx);
    await fortuneTeller.hooks.onNight!(harness.ctx);
    await fortuneTeller.hooks.onNight!(harness.ctx);
    expect(harness.chosen).toHaveLength(4);
    expect(harness.learned).toEqual([
      {
        type: 'demonAmongTwo', players: [infoRef(2), infoRef(3)], yes: false
      },
      {
        type: 'demonAmongTwo', players: [infoRef(3), infoRef(5)], yes: true
      },
      // 座位 1 是干扰项：即使没有真恶魔，占卜师也会看到“是”。
      {
        type: 'demonAmongTwo', players: [infoRef(1), infoRef(3)], yes: true
      },
      // 间谍被登记成恶魔，占卜师看到的是“是”。
      {
        type: 'demonAmongTwo', players: [infoRef(4), infoRef(3)], yes: true
      },
    ]);
  });
  it('酒鬼补插的假占卜师行动不会创建干扰项', async () => {
    const harness = makeHarness({
      selfRole: 'drunk',
      players,
      chooseAnswers: [[3, 5]],
    });
    await fortuneTeller.hooks.onFirstNight!(harness.ctx);
    expect(harness.decided).toEqual([]);
    expect(harness.state.fortuneTeller).toBeUndefined();
    expect(harness.journal.entries.find(entry => entry.event.type === 'action.started')).toMatchObject({
      actorSeat: 2,
      event: { role: 'fortuneteller', sourceRole: 'drunk', mode: 'simulated' },
    });
    expect(harness.journal.entries.find(entry => entry.event.type === 'information.received')).toMatchObject({
      audience: { kind: 'seat', seat: 2 },
      event: { recipientSeat: 2, displayRole: 'fortuneteller' },
    });
    expect(harness.learned).toEqual([
      { type: 'demonAmongTwo', players: [infoRef(3), infoRef(5)], yes: false },
    ]);
  });
});
function infoRef(seat: number): {
  seat: number;
} {
  return {
    seat
  };
}
const random: RandomSource = {
  next: () => 0,
  int: (minInclusive) => minInclusive,
  pick: (items) => items[0]!,
  shuffle: (items) => items,
};
function startRequest(): StartGameRequest {
  return {
    gameId: 'empath-fortune-teller' as GameId,
    script: {
      roles: officialCharacters.map((plugin) => plugin.id),
      minPlayers: 5,
      maxPlayers: 5,
    },
    seats: [
      {
        seat: 1, role: 'empath'
      },
      {
        seat: 2, role: 'fortuneteller'
      },
      {
        seat: 3, role: 'washerwoman'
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
describe('共情者与占卜师经引擎跑通首夜', () => {
  it('首夜其他角色先行动，干扰项选择紧贴占卜师选人之前', async () => {
    const engine = createGameEngine({
      registry: createCharacterRegistry([...officialCharacters]),
      gateway: createStubDecisionGateway([
        true, true, // 爪牙、恶魔互认
        ['chef', 'librarian', 'investigator'], // 小恶魔首夜伪装
        [5], // 投毒者毒小恶魔
        {
          type: 'twoPlayersOneRole', players: [infoRef(1), infoRef(5)], role: 'empath'
        },
        { type: 'evilNeighborCount', count: 1 },
        [1], // 占卜师行动前选干扰项
        [1, 5], // 占卜师选座位 1 与 5
        { type: 'demonAmongTwo', players: [infoRef(1), infoRef(5)], yes: true },
      ], { autoConfirm: true }),
      random,
    });
    await engine.start(startRequest());
    const learns = new Map(engine.state.journal.entries
      .filter((entry) => entry.event.type === 'information.received' && entry.event.actualMessage.type !== 'identity' && entry.audience.kind === 'seat')
      .map((entry) => {
      if (entry.audience.kind !== 'seat')
        throw new Error('unreachable');
      return [entry.audience.seat, (entry.event.type === 'information.received' ? entry.event.actualMessage : entry.event) as GameInformation] as const;
    }));
    expect(learns.get(1)).toEqual({
      type: 'evilNeighborCount', count: 1
    });
    expect(learns.get(2)).toEqual({
      type: 'demonAmongTwo',
      players: [infoRef(1), infoRef(5)],
      yes: true,
    });
    expect(learns.get(3)).toEqual({
      type: 'twoPlayersOneRole',
      players: [infoRef(1), infoRef(5)],
      role: 'empath',
    });
  });
});
