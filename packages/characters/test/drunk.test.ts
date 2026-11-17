import { fixtureJournal } from './effect-fixture.js';
import { fixturePlayer } from './effect-fixture.js';
import { memorySnapshot } from './effect-fixture.js';
import { effectFixture } from './effect-fixture.js';
import { statusOf } from '@ticktale/core';
import { describe, expect, it } from 'vitest';
import { createGameEngine, type CharacterPlugin, type GameId, type GameInformation, type NightAction, type NightContext, type NightScheduleView, type PlayerKnownIdentity, type RandomSource, type Role, type RoleId, type StartGameRequest, type Team, } from '@ticktale/core';
import { createStubDecisionGateway } from '@ticktale/core/testing';
import { createCharacterRegistry, drunk, drunkDisguiseCandidates, empath, investigator, librarian, officialCharacters, } from '../src/index.js';
const teamOf = (role: RoleId): Team => officialCharacters.find((plugin) => plugin.id === role)?.team ?? 'townsfolk';
interface Harness {
  readonly ctx: NightContext;
  readonly state: Record<string, unknown>;
  readonly decided: readonly {
    readonly type: string;
    readonly candidates?: readonly Role[];
  }[];
  readonly inserted: readonly {
    readonly action: NightAction;
    readonly order: number;
  }[];
  readonly journal: import('@ticktale/core').GameJournal;
  readonly effects: ReturnType<typeof effectFixture>;
}
/** 说书人只会被问 chooseRole；答案固定为 `disguise`。 */
function makeHarness(options: {
  readonly roles: readonly (readonly [
    number,
    RoleId
  ])[];
  readonly selfSeat: number;
  readonly disguise: RoleId;
  readonly scriptRoles?: readonly RoleId[];
  readonly choices?: Readonly<Record<string, RoleId>>;
}): Harness {
  const roles = new Map(options.roles);
  const state: Record<string, unknown> = {};
  const decided: {
    type: string;
    candidates?: readonly Role[];
  }[] = [];
  const inserted: {
    action: NightAction;
    order: number;
  }[] = [];
  const seats = options.roles.map(([seat]) => seat);
  const selfRole = roles.get(options.selfSeat) ?? 'drunk';
  const effects = effectFixture(seats.map(seat => ({
    seat, alive: true
  })), {
    seat: options.selfSeat, role: selfRole, alignment: 'good'
  }, state);
  const journal = fixtureJournal({ seat: options.selfSeat, role: selfRole, mode: 'actual' });
  const ctx = {
    ...journal,
    effects: effects.effects,
    ability: effects.ability,
    get self() {
      return fixturePlayer({
        status: effects.status(options.selfSeat),
        seat: options.selfSeat,
        alive: true,
        role: selfRole,
        team: 'outsider',
        alignment: 'good',
      });
    },
    players: seats.map((seat) => {
      const role = roles.get(seat)!;
      const team = teamOf(role);
      return fixturePlayer({
        seat, alive: true, role, team
      });
    }),
    scriptRoles: (options.scriptRoles ?? officialCharacters.map((plugin) => plugin.id))
      .map((id) => ({
        id, team: teamOf(id)
      })),
    get state() {
      return memorySnapshot(state);
    },
    update: effects.update,
    setup: {
      choices: options.choices ?? {}
    },
    storyteller: {
      decide: async (question: {
        readonly type: string;
        readonly candidates?: readonly Role[];
      }) => {
        decided.push(question);
        if (question.type !== 'chooseRole' || !question.candidates) {
          throw new Error(`unexpected storyteller question ${question.type}`);
        }
        const picked = question.candidates.find((role) => role.id === options.disguise);
        if (!picked) {
          throw new Error(`disguise ${options.disguise} is not among ${question.candidates
            .map((role) => role.id)
            .join('/')}`);
        }
        return picked;
      },
    },
    night: {
      insert: (action: NightAction, settings: {
        readonly order: number;
      }) => {
        inserted.push({
          action, order: settings.order
        });
      },
    },
  } as unknown as NightContext;
  return {
    ctx, state, decided, inserted, journal: journal.journal, effects
  };
}
/** 排期钩子只需要视图，不需要完整上下文。 */
function scheduleView(harness: Harness, nightNumber: number): NightScheduleView {
  return {
    self: harness.ctx.self,
    players: harness.ctx.players,
    state: harness.ctx.state,
    ability: harness.ctx.ability,
    nightNumber,
  };
}
describe('酒鬼', () => {
  it('排期只读取冻结记忆，重复求值保持同一行动槽位', async () => {
    const h = makeHarness({
      selfSeat: 1, roles: [[1, 'drunk'], [2, 'imp']], disguise: 'empath'
    });
    await drunk.hooks.onSetup!(h.ctx);
    const before = structuredClone(h.state);
    const view = scheduleView(h, 2);
    expect(Object.isFrozen(view.state.drunk)).toBe(true);
    const first = drunk.hooks.onNightSchedule!(view)!;
    const second = drunk.hooks.onNightSchedule!(view)!;
    expect(first.map(plan => plan.order)).toEqual([empath.order]);
    expect(second.map(plan => plan.order)).toEqual([empath.order]);
    expect(h.state).toEqual(before);
  });
  it('只占首夜槽位 0，没有常规夜晚行动，靠排期钩子每夜补插', () => {
    expect(drunk.team).toBe('outsider');
    expect(drunk.firstNightOrder).toBe(0);
    expect(drunk.order).toBeUndefined();
    expect(drunk.hooks.onNight).toBeUndefined();
    expect(drunk.hooks.onNightSchedule).toBeTypeOf('function');
  });
  it('发牌时优先挑不在场的镇民并送达伪装身份', async () => {
    const harness = makeHarness({
      selfSeat: 1,
      roles: [
        [1, 'drunk'],
        [2, 'washerwoman'],
        [3, 'librarian'],
        [4, 'poisoner'],
        [5, 'imp'],
      ],
      disguise: 'investigator',
    });
    const known = await drunk.hooks.onSetup!(harness.ctx);
    expect(known).toEqual({
      role: 'investigator', alignment: 'good'
    });
    expect(harness.decided).toHaveLength(1);
    expect(harness.decided[0]?.type).toBe('chooseRole');
    expect(harness.decided[0]?.candidates?.map((role) => role.id)).toEqual([
      'investigator',
      'empath',
      'fortuneteller',
      'soldier',
      'chef',
      'undertaker',
      'monk',
      'ravenkeeper',
      'virgin',
      'slayer',
      'mayor',
      'clockmaker',
      'grandmother',
      'oracle',
    ]);
    expect(harness.state.drunk).toMatchObject({
      disguise: 'investigator'
    });
    expect(harness.journal.entries.filter(e => e.event.type === 'setup.applied').map(e => e.event)).toEqual([{
        type: 'setup.applied', abilityKey: 'setup', role: 'drunk', rule: 'disguise', selectedRole: 'investigator'
      }]);
    // 发牌阶段不施加醉酒、不补插行动：玩家还没开始行动。
    expect(harness.effects.status(1).drunk).toBe(false);
    expect(harness.inserted).toEqual([]);
  });
  it('有预选伪装时直接采用，不再询问说书人', async () => {
    const harness = makeHarness({
      selfSeat: 1,
      roles: [
        [1, 'drunk'],
        [2, 'washerwoman'],
        [3, 'librarian'],
        [4, 'poisoner'],
        [5, 'imp'],
      ],
      disguise: 'investigator',
      choices: {
        disguise: 'investigator'
      },
    });
    const known = await drunk.hooks.onSetup!(harness.ctx);
    expect(known).toEqual({
      role: 'investigator', alignment: 'good'
    });
    expect(harness.decided).toEqual([]);
    expect(harness.state.drunk).toMatchObject({
      disguise: 'investigator'
    });
    expect(harness.journal.entries.filter(e => e.event.type === 'setup.applied').map(e => e.event)).toEqual([{
        type: 'setup.applied', abilityKey: 'setup', role: 'drunk', rule: 'disguise', selectedRole: 'investigator'
      }]);
  });
  it('预选不在当前候选内时拒绝发牌', async () => {
    const harness = makeHarness({
      selfSeat: 1,
      roles: [[1, 'drunk'], [2, 'washerwoman']],
      disguise: 'investigator',
      choices: {
        disguise: 'poisoner'
      },
    });
    await expect(drunk.hooks.onSetup!(harness.ctx)).rejects.toThrow('不在当前候选镇民之中');
    expect(harness.decided).toEqual([]);
    expect(harness.state.drunk).toBeUndefined();
  });
  it('候选只取剧本内的已实现镇民', () => {
    const scriptRoles = ['drunk', 'washerwoman', 'empath', 'imp'] as RoleId[];
    expect(drunkDisguiseCandidates({
      seats: [{ seat: 1, role: 'drunk' }],
      scriptRoles,
    })).toEqual(['washerwoman', 'empath']);
    expect(drunkDisguiseCandidates({
      seats: [{ seat: 1, role: 'drunk' }, { seat: 2, role: 'washerwoman' }],
      scriptRoles,
    })).toEqual(['empath']);
    // 剧本内镇民都在场时也只退回剧本内的镇民，不会跑出剧本。
    expect(drunkDisguiseCandidates({
      seats: [
        { seat: 1, role: 'drunk' },
        { seat: 2, role: 'washerwoman' },
        { seat: 3, role: 'empath' },
      ],
      scriptRoles,
    })).toEqual(['washerwoman', 'empath']);
  });
  it('说书人只在剧本内的镇民中选伪装', async () => {
    const harness = makeHarness({
      selfSeat: 1,
      roles: [[1, 'drunk'], [2, 'washerwoman'], [3, 'imp']],
      disguise: 'empath',
      scriptRoles: ['drunk', 'washerwoman', 'empath', 'imp'],
    });
    const known = await drunk.hooks.onSetup!(harness.ctx);
    expect(known).toEqual({
      role: 'empath', alignment: 'good'
    });
    expect(harness.decided[0]?.candidates?.map((role) => role.id)).toEqual(['empath']);
    expect(harness.state.drunk).toMatchObject({
      disguise: 'empath'
    });
  });
  it('剧本外的预选伪装会被拒绝', async () => {
    const harness = makeHarness({
      selfSeat: 1,
      roles: [[1, 'drunk'], [2, 'washerwoman'], [3, 'imp']],
      disguise: 'investigator',
      scriptRoles: ['drunk', 'washerwoman', 'imp'],
      choices: {
        disguise: 'investigator'
      },
    });
    await expect(drunk.hooks.onSetup!(harness.ctx)).rejects.toThrow('不在当前候选镇民之中');
    expect(harness.decided).toEqual([]);
    expect(harness.state.drunk).toBeUndefined();
  });
  it('候选规则与声明一致：优先不在场镇民，全在场时退回全部', () => {
    expect(drunkDisguiseCandidates({
      seats: [{
          seat: 1, role: 'drunk'
        }, {
          seat: 2, role: 'washerwoman'
        }],
      scriptRoles: officialCharacters.map((plugin) => plugin.id),
    })).toEqual([
      'librarian',
      'investigator',
      'empath',
      'fortuneteller',
      'soldier',
      'chef',
      'undertaker',
      'monk',
      'ravenkeeper',
      'virgin',
      'slayer',
      'mayor',
      'clockmaker',
      'grandmother',
      'oracle',
    ]);
    const allInPlay = [
      'washerwoman',
      'librarian',
      'investigator',
      'empath',
      'fortuneteller',
      'soldier',
      'chef',
      'undertaker',
      'monk',
      'ravenkeeper',
      'virgin',
      'slayer',
      'mayor',
      'clockmaker',
      'grandmother',
      'oracle',
    ].map((role, index) => ({
      seat: index + 2, role: role as RoleId
    }));
    expect(drunkDisguiseCandidates({
      seats: allInPlay,
      scriptRoles: officialCharacters.map((plugin) => plugin.id),
    })).toEqual([
      'washerwoman',
      'librarian',
      'investigator',
      'empath',
      'fortuneteller',
      'soldier',
      'chef',
      'undertaker',
      'monk',
      'ravenkeeper',
      'virgin',
      'slayer',
      'mayor',
      'clockmaker',
      'grandmother',
      'oracle',
    ]);
  });
  it('首夜给自己施加醉酒，并按伪装角色的首夜行动值补插行动', async () => {
    const harness = makeHarness({
      selfSeat: 1,
      roles: [
        [1, 'drunk'],
        [2, 'washerwoman'],
        [3, 'librarian'],
        [4, 'poisoner'],
        [5, 'imp'],
      ],
      disguise: 'investigator',
    });
    await drunk.hooks.onSetup!(harness.ctx);
    await drunk.hooks.onFirstNight!(harness.ctx);
    expect(harness.effects.status(1).drunk).toBe(true);
    const effectId = (harness.state.drunk as {
      effectId: import('@ticktale/core').EffectId;
    }).effectId;
    expect(harness.ctx.effects.get(effectId)?.source.role).toBe('drunk');
    // 补插由排期钩子完成，动作以酒鬼自己的身份运行（运行时 `ctx.night` 不动）。
    expect(drunk.hooks.onNightSchedule!(scheduleView(harness, 1))).toEqual([
      {
        action: expect.any(Function), order: investigator.firstNightOrder
      },
    ]);
    expect(harness.inserted).toEqual([]);
    expect(harness.state.drunk).toMatchObject({
      disguise: 'investigator',
      effectId,
    });
  });
  it('第二夜起按伪装角色的常规行动值补插行动', async () => {
    const harness = makeHarness({
      selfSeat: 1,
      roles: [
        [1, 'drunk'],
        [2, 'washerwoman'],
        [3, 'librarian'],
        [4, 'poisoner'],
        [5, 'imp'],
      ],
      disguise: 'empath',
    });
    await drunk.hooks.onSetup!(harness.ctx);
    await drunk.hooks.onFirstNight!(harness.ctx);
    expect(drunk.hooks.onNightSchedule!(scheduleView(harness, 1))).toEqual([
      {
        action: expect.any(Function), order: empath.firstNightOrder
      },
    ]);
    expect(drunk.hooks.onNightSchedule!(scheduleView(harness, 2))).toEqual([
      {
        action: expect.any(Function), order: empath.order
      },
    ]);
    // 两夜各插一次，醉层不会因为排期再叠一层。
    expect(harness.effects.status(1).drunk).toBe(true);
  });
  it('已实现的镇民全部在场时退回在场镇民，保证伪装仍可运行', async () => {
    const harness = makeHarness({
      selfSeat: 1,
      roles: [
        [1, 'drunk'],
        [2, 'washerwoman'],
        [3, 'librarian'],
        [4, 'investigator'],
        [5, 'empath'],
        [6, 'fortuneteller'],
        [7, 'poisoner'],
        [8, 'imp'],
        [9, 'soldier'],
        [10, 'chef'],
        [11, 'undertaker'],
        [12, 'monk'],
        [13, 'ravenkeeper'],
        [14, 'virgin'],
        [15, 'slayer'],
        [16, 'mayor'],
        [17, 'clockmaker'],
        [18, 'grandmother'],
        [19, 'oracle'],
      ],
      disguise: 'librarian',
    });
    await drunk.hooks.onSetup!(harness.ctx);
    await drunk.hooks.onFirstNight!(harness.ctx);
    expect(harness.decided).toHaveLength(1);
    expect(harness.decided[0]?.candidates?.map((role) => role.id)).toEqual([
      'washerwoman',
      'librarian',
      'investigator',
      'empath',
      'fortuneteller',
      'soldier',
      'chef',
      'undertaker',
      'monk',
      'ravenkeeper',
      'virgin',
      'slayer',
      'mayor',
      'clockmaker',
      'grandmother',
      'oracle',
    ]);
    expect(harness.state.drunk).toMatchObject({
      disguise: 'librarian'
    });
    expect(drunk.hooks.onNightSchedule!(scheduleView(harness, 1))).toEqual([
      {
        action: expect.any(Function), order: librarian.firstNightOrder
      },
    ]);
  });
  it('伪装共情者时按 248 补插共情者的首夜行动', async () => {
    const harness = makeHarness({
      selfSeat: 1,
      roles: [
        [1, 'drunk'],
        [2, 'washerwoman'],
        [3, 'librarian'],
        [4, 'investigator'],
        [5, 'poisoner'],
        [6, 'imp'],
      ],
      disguise: 'empath',
    });
    await drunk.hooks.onSetup!(harness.ctx);
    await drunk.hooks.onFirstNight!(harness.ctx);
    expect(drunk.hooks.onNightSchedule!(scheduleView(harness, 1))).toEqual([
      {
        action: expect.any(Function), order: empath.firstNightOrder
      },
    ]);
    expect(empath.firstNightOrder).toBe(248);
  });
  it('重复触发不叠加第二层醉酒，死亡不摘层、换角色才摘', async () => {
    const harness = makeHarness({
      selfSeat: 1,
      roles: [
        [1, 'drunk'],
        [2, 'washerwoman'],
        [3, 'librarian'],
        [4, 'poisoner'],
        [5, 'imp'],
      ],
      disguise: 'investigator',
    });
    await drunk.hooks.onSetup!(harness.ctx);
    await drunk.hooks.onSetup!(harness.ctx);
    await drunk.hooks.onFirstNight!(harness.ctx);
    await drunk.hooks.onFirstNight!(harness.ctx);
    expect(harness.decided).toHaveLength(1);
    expect(harness.effects.status(1).drunk).toBe(true);
    // 排期是纯函数，重复求值不会改动记忆。
    expect(drunk.hooks.onNightSchedule!(scheduleView(harness, 1))).toHaveLength(1);
    expect(drunk.hooks.onNightSchedule!(scheduleView(harness, 1))).toHaveLength(1);
    await drunk.hooks.onAbilityLost!(harness.ctx, {
      reason: 'death'
    });
    // 酒鬼永远醉：死亡不解除，复活后伪装行动才继续吃假信息。
    expect(harness.effects.status(1).drunk).toBe(true);
    expect(harness.effects.status(1).drunk).toBe(true);
    await drunk.hooks.onAbilityLost!(harness.ctx, {
      reason: 'roleChange'
    });
    expect(harness.effects.status(1).drunk).toBe(false);
    expect(harness.state.drunk).toMatchObject({
      disguise: 'investigator'
    });
  });
  it('没有发牌记录时首夜与排期都拒绝运行', async () => {
    const harness = makeHarness({
      selfSeat: 1,
      roles: [[1, 'drunk']],
      disguise: 'investigator',
    });
    await expect(drunk.hooks.onFirstNight!(harness.ctx)).rejects.toThrow('酒鬼在发牌阶段没有选定伪装');
    expect(() => drunk.hooks.onNightSchedule!(scheduleView(harness, 1))).toThrow('酒鬼在发牌阶段没有选定伪装');
    expect(harness.effects.status(1).drunk).toBe(false);
    expect(harness.inserted).toEqual([]);
  });
  it('没有伪装记录时清理是空操作', async () => {
    const harness = makeHarness({
      selfSeat: 1,
      roles: [[1, 'drunk']],
      disguise: 'investigator',
    });
    await drunk.hooks.onAbilityLost!(harness.ctx, {
      reason: 'roleChange'
    });
    expect(harness.effects.status(1).drunk).toBe(false);
  });
});
const random: RandomSource = {
  next: () => 0,
  int: (minInclusive) => minInclusive,
  pick: (items) => items[0]!,
  shuffle: (items) => items,
};
/** 额外放一名无技能镇民进剧本，让调查员成为「不在场」的伪装候选。 */
const soldier: CharacterPlugin = {
  id: 'test-soldier',
  team: 'townsfolk',
  hooks: {},
};
/** 换角探针：首夜在伪装槽位（130）之前把酒鬼（座位 4）换成士兵。 */
const roleChanger: CharacterPlugin = {
  id: 'test-role-changer',
  team: 'townsfolk',
  firstNightOrder: 100,
  hooks: {
    onFirstNight: async (ctx) => {
      await ctx.changeRole({
        seat: 4, alive: true
      }, soldier.id);
    },
  },
};
/** 复活探针：第二夜在共情者槽位（248）之前把酒鬼救回来。 */
const reviver: CharacterPlugin = {
  id: 'test-reviver',
  team: 'townsfolk',
  order: 200,
  hooks: {
    onNight: async (ctx) => {
      await ctx.revive({
        seat: 4, alive: false
      });
    },
  },
};
function drunkGameRequest(): StartGameRequest {
  return {
    gameId: 'drunk-game' as GameId,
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
  };
}
/** 酒鬼（座位 4）伪装成不在场的调查员后，其应看到的假信息。 */
const fakeInfo: GameInformation = {
  type: 'twoPlayersOneRole',
  players: [
    {
      seat: 1
    },
    {
      seat: 2
    },
  ],
  role: 'poisoner',
};
/**
* 决策顺序：发牌时酒鬼选伪装调查员；首夜确认爪牙、恶魔互认后选择恶魔伪装，再由投毒者毒座位 3；
* 洗衣妇和图书管理员分别通过整体表单选定两人一角色；酒鬼的假调查员拿到 fakeInfo。
*/
const firstNightAnswers: readonly unknown[] = [
  'investigator',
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
  fakeInfo,
];
describe('酒鬼接入夜晚管线', () => {
  it('发牌时送达伪装身份，首夜按伪装角色行动且真实角色不变', async () => {
    let dealt: ReadonlyMap<number, PlayerKnownIdentity> | undefined;
    const registry = createCharacterRegistry([...officialCharacters, soldier]);
    const engine = createGameEngine({
      registry,
      gateway: createStubDecisionGateway([...firstNightAnswers], { autoConfirm: true }),
      random,
      onDealt: (identities) => {
        dealt = identities;
      },
    });
    await engine.start(drunkGameRequest());
    const state = engine.state;
    // 发牌交付认知身份：酒鬼看到调查员，其他座位看到真实角色。
    expect(dealt?.get(4)).toEqual({
      role: 'investigator', alignment: 'good'
    });
    expect(dealt?.get(1)).toEqual({
      role: 'washerwoman', alignment: 'good'
    });
    expect(dealt?.get(5)).toEqual({
      role: 'poisoner', alignment: 'evil'
    });
    // 权威记录里酒鬼仍然是酒鬼。
    expect(state.players.find((player) => player.seat === 4)!.role).toBe('drunk');
    const learns = new Map(state.journal.entries
      .filter((entry) => entry.event.type === 'information.received' && entry.event.actualMessage.type !== 'identity' && entry.audience.kind === 'seat')
      .map((entry) => {
      if (entry.audience.kind !== 'seat')
        throw new Error('unreachable');
      return [entry.audience.seat, (entry.event.type === 'information.received' ? entry.event.actualMessage : entry.event) as GameInformation] as const;
    }));
    // 真实洗衣妇与图书管理员拿到真信息。
    expect(learns.get(1)).toEqual({
      type: 'twoPlayersOneRole',
      players: [
        {
          seat: 2
        },
        {
          seat: 3
        },
      ],
      role: 'librarian',
    });
    expect(learns.get(2)).toEqual({
      type: 'twoPlayersOneRole',
      players: [
        {
          seat: 4
        },
        {
          seat: 1
        },
      ],
      role: 'drunk',
    });
    // 酒鬼的假调查员拿到了说书人编的假信息，而不是「座位 5 是投毒者」。
    expect(learns.get(4)).toEqual(fakeInfo);
    const drunkSeat = state.players.find((player) => player.seat === 4)!;
    expect(statusOf(drunkSeat).drunk).toBe(true);
    const disguise = state.journal.entries.find((entry) => entry.event.type === 'setup.applied' && entry.event.rule === 'disguise');
    expect(disguise).toMatchObject({
      audience: {
        kind: 'truth'
      }, actorSeat: 4, event: {
        type: 'setup.applied', rule: 'disguise', selectedRole: 'investigator'
      },
    });
  });
  it('使用开局提交的伪装，不再开说书人 chooseRole 决策', async () => {
    let dealt: ReadonlyMap<number, PlayerKnownIdentity> | undefined;
    const engine = createGameEngine({
      registry: createCharacterRegistry([...officialCharacters, soldier]),
      gateway: createStubDecisionGateway([...firstNightAnswers.slice(1)], { autoConfirm: true }),
      random,
      onDealt: (identities) => {
        dealt = identities;
      },
    });
    await engine.start({
      ...drunkGameRequest(),
      setupChoices: new Map([[4, {
            disguise: 'investigator'
          }]]),
    });
    expect(dealt?.get(4)).toEqual({
      role: 'investigator', alignment: 'good'
    });
    expect(engine.state.setup.setupChoices?.get(4)).toEqual({
      disguise: 'investigator'
    });
    expect(engine.state.journal.entries.find((entry) => entry.event.type === 'setup.applied' && entry.event.rule === 'disguise')).toMatchObject({
      event: {
        type: 'setup.applied', rule: 'disguise', selectedRole: 'investigator'
      }
    });
  });
  it('换角当夜，已插入的伪装行动随即作废，不再以真能力执行', async () => {
    const engine = createGameEngine({
      registry: createCharacterRegistry([...officialCharacters, soldier, roleChanger]),
      gateway: createStubDecisionGateway([
        'investigator', // 发牌：酒鬼伪装成不在场的调查员
        true, // 确认向爪牙展示互认信息
        true, // 确认向恶魔展示互认信息
        ['chef', 'empath', 'fortuneteller'], // 首夜小恶魔选三个伪装
        [6], // 首夜投毒者毒座位 6，避开换角探针
        {
          type: 'twoPlayersOneRole', players: [{
              seat: 2
            }, {
              seat: 3
            }], role: 'librarian'
        }, // 洗衣妇
        {
          type: 'noOutsiders'
        },
      ], { autoConfirm: true }),
      random,
    });
    const request = drunkGameRequest();
    await engine.start({
      ...request,
      script: {
        ...request.script,
        roles: [...officialCharacters.map((plugin) => plugin.id), soldier.id, roleChanger.id],
      },
      seats: request.seats.map((seat) => seat.seat === 3 ? {
        seat: 3, role: roleChanger.id
      } : seat),
    });
    const state = engine.state;
    const drunkSeat = state.players.find((player) => player.seat === 4)!;
    // 换角先摘掉醉酒层，伪装行动（调查员 130）随后从表里作废：
    // 酒鬼既没有执行那段行动，也没有拿到任何信息。
    expect(drunkSeat.role).toBe(soldier.id);
    expect(statusOf(drunkSeat).drunk).toBe(false);
    expect(state.journal.entries.filter((entry) => entry.event.type === 'information.received' && entry.event.actualMessage.type !== 'identity' &&
      entry.audience.kind === 'seat' &&
      entry.audience.seat === 4)).toEqual([]);
  });
  it('第二夜仍以伪装角色被唤醒，拿到的依旧是假信息', async () => {
    const fakeNightOne: GameInformation = {
      type: 'evilNeighborCount', count: 1
    };
    const fakeNightTwo: GameInformation = {
      type: 'evilNeighborCount', count: 2
    };
    const engine = createGameEngine({
      registry: createCharacterRegistry([...officialCharacters, soldier]),
      gateway: createStubDecisionGateway([
        'empath', // 发牌：酒鬼伪装成不在场的共情者
        true, // 确认向爪牙展示互认信息
        true, // 确认向恶魔展示互认信息
        ['chef', 'empath', 'fortuneteller'], // 首夜小恶魔选三个伪装
        [3], // 首夜投毒者毒座位 3
        {
          type: 'twoPlayersOneRole', players: [{
              seat: 2
            }, {
              seat: 3
            }], role: 'librarian'
        }, // 洗衣妇
        {
          type: 'twoPlayersOneRole', players: [{
              seat: 4
            }, {
              seat: 1
            }], role: 'drunk'
        }, // 图书管理员
        fakeNightOne, // 酒鬼的假共情者（首夜）
        [3], // 第二夜投毒者毒座位 3
        [1], // 第二夜小恶魔杀座位 1
        fakeNightTwo, // 酒鬼的假共情者（第二夜）
      ], { autoConfirm: true }),
      random,
    });
    await engine.start(drunkGameRequest());
    const state = engine.state;
    await engine.dispatch({
      type: 'enterDay', actor: {
        kind: 'storyteller'
      }
    });
    await engine.dispatch({
      type: 'endDay', actor: {
        kind: 'storyteller'
      }
    });
    await engine.dispatch({
      type: 'enterNight', actor: {
        kind: 'storyteller'
      }
    });
    const drunkLearns = state.journal.entries
      .filter((entry) => entry.event.type === 'information.received' && entry.event.actualMessage.type !== 'identity' &&
      entry.audience.kind === 'seat' &&
      entry.audience.seat === 4)
      .map((entry) => (entry.event.type === 'information.received' ? entry.event.actualMessage : entry.event));
    expect(drunkLearns).toEqual([fakeNightOne, fakeNightTwo]);
    const drunkSeat = state.players.find((player) => player.seat === 4)!;
    expect(drunkSeat.role).toBe('drunk');
    expect(statusOf(drunkSeat).drunk).toBe(true);
  });
  it('夜晚死亡后复活，酒鬼仍按伪装身份被唤醒并吃假信息', async () => {
    const fakeNightOne: GameInformation = {
      type: 'evilNeighborCount', count: 1
    };
    const fakeNightTwo: GameInformation = {
      type: 'evilNeighborCount', count: 2
    };
    const engine = createGameEngine({
      registry: createCharacterRegistry([...officialCharacters, reviver]),
      gateway: createStubDecisionGateway([
        'empath', // 发牌：酒鬼伪装成不在场的共情者
        true, // 确认向爪牙展示互认信息
        true, // 确认向恶魔展示互认信息
        ['chef', 'empath', 'fortuneteller'], // 首夜小恶魔选三个伪装
        [3], // 首夜投毒者毒座位 3
        {
          type: 'twoPlayersOneRole', players: [{
              seat: 2
            }, {
              seat: 3
            }], role: 'librarian'
        }, // 洗衣妇
        {
          type: 'twoPlayersOneRole', players: [{
              seat: 4
            }, {
              seat: 1
            }], role: 'drunk'
        }, // 图书管理员
        fakeNightOne, // 酒鬼的假共情者（首夜）
        [2], // 第二夜投毒者毒座位 2，避开复活者
        [4], // 第二夜小恶魔杀酒鬼
        fakeNightTwo, // 复活后酒鬼的假共情者（第二夜）
      ], { autoConfirm: true }),
      random,
    });
    const request = drunkGameRequest();
    await engine.start({
      ...request,
      script: {
        ...request.script,
        roles: [...officialCharacters.map((plugin) => plugin.id), reviver.id],
      },
      seats: request.seats.map((seat) => seat.seat === 3 ? {
        seat: 3, role: reviver.id
      } : seat),
    });
    const state = engine.state;
    await engine.dispatch({
      type: 'enterDay', actor: {
        kind: 'storyteller'
      }
    });
    await engine.dispatch({
      type: 'endDay', actor: {
        kind: 'storyteller'
      }
    });
    await engine.dispatch({
      type: 'enterNight', actor: {
        kind: 'storyteller'
      }
    });
    expect(state.journal.entries
      .filter((entry) => entry.event.type === 'information.received' && entry.event.actualMessage.type !== 'identity' &&
      entry.audience.kind === 'seat' &&
      entry.audience.seat === 4)
      .map((entry) => (entry.event.type === 'information.received' ? entry.event.actualMessage : entry.event))).toEqual([fakeNightOne, fakeNightTwo]);
    const drunkSeat = state.players.find((player) => player.seat === 4)!;
    expect(drunkSeat.alive).toBe(true);
    expect(drunkSeat.role).toBe('drunk');
    // 死亡保留身份醉酒，复活后的伪装插件继续显式给假信息。
    expect(statusOf(drunkSeat).drunk).toBe(true);
  });
  it('非法 setupChoices 在发牌前被开局校验拒绝', async () => {
    const engine = createGameEngine({
      registry: createCharacterRegistry([...officialCharacters, soldier]),
      gateway: createStubDecisionGateway([], { autoConfirm: true }),
      random,
    });
    await expect(engine.start({
      ...drunkGameRequest(),
      setupChoices: new Map([[4, {
            disguise: 'poisoner'
          }]]),
    })).rejects.toThrow();
  });
});
