import { fixtureJournal } from './effect-fixture.js';
import { describe, expect, it, vi } from 'vitest';
import { createGameEngine, emptyInteractionRegistry, type ChooseRoleQuestion, type DeathEvent, type DeathIntent, type GameId, type GameInformation, type NightContext, type PlayerRef, type PluginContext, type PublicClaimEvent, type RandomSource, type RegisterPlayerQuestion, type RoleId, type StartGameRequest, type StorytellerQuestion, type Team, } from '@ticktale/core';
import { createStubDecisionGateway } from '@ticktale/core/testing';
import { createInteractionContext } from '../../core/src/interactions/context.js';
import { fixtureAbility, fixturePlayer, memorySnapshot, memoryUpdate } from './effect-fixture.js';
import { createCharacterRegistry, mayor, officialCharacters, recluse, scarletWoman, slayer, spy, virgin, } from '../src/index.js';
const ref = (seat: number, alive = true): PlayerRef => ({
  seat, alive
});
function base(role: string, overrides: {
  seat?: number;
  alive?: boolean;
  team?: string;
  alignment?: 'good' | 'evil';
  players?: readonly PlayerRef[];
  state?: Record<string, unknown>;
} = {}): PluginContext {
  const memory = overrides.state ?? {};
  return {
    self: {
      seat: overrides.seat ?? 1,
      alive: overrides.alive ?? true,
      role,
      team: overrides.team ?? 'townsfolk',
      alignment: overrides.alignment ?? 'good',
      status: {
        alive: overrides.alive ?? true, drunk: false, poisoned: false
      },
    },
    players: (overrides.players ?? [ref(1), ref(2), ref(3)]).map(player => fixturePlayer({
      ...player, role: 'soldier'
    })),
    get state() {
      return memorySnapshot(memory);
    },
    update: memoryUpdate(memory),
    ...fixtureJournal({ seat: overrides.seat ?? 1, role, mode: 'actual', alignment: overrides.alignment ?? 'good', alive: overrides.alive ?? true }),
    ability: fixtureAbility(role),
    scriptRoles: [],
    storyteller: storytellerReturning({ confirmed: true }),
  } as unknown as PluginContext;
}
function storytellerReturning(answer: unknown): PluginContext['storyteller'] {
  return {
    decide: async () => answer
  } as unknown as PluginContext['storyteller'];
}
const executionOutcome = {
  actuallyDied: [],
  preventedBy: [],
  chainTriggered: [],
} as never;
describe('贞洁者', () => {
  it('首次被镇民提名时，把提名者交给宿主立即处决且能力用掉', async () => {
    const state: Record<string, unknown> = {};
    const ctx = {
      ...base('virgin', {
        state
      }),
      registration: {
        identity: async () => ({
          seat: 2,
          role: 'soldier',
          team: 'townsfolk',
          alignment: 'good',
        }),
      },
    } as unknown as PluginContext;
    const event = {
      nominator: ref(2), nominee: ref(1)
    };
    const response = await virgin.hooks.onNomination!(ctx, event);
    expect(response).toEqual({
      immediateExecution: ref(2)
    });
    expect(state.usesRemaining).toEqual({
      virgin: 0
    });
  });
  it('首次提名者不是镇民时不处决，但能力同样用掉', async () => {
    const state: Record<string, unknown> = {};
    const ctx = {
      ...base('virgin', {
        state
      }),
      registration: {
        identity: async () => ({
          seat: 2,
          role: 'spy',
          team: 'minion',
          alignment: 'evil',
        }),
      },
    } as unknown as PluginContext;
    const response = await virgin.hooks.onNomination!(ctx, {
      nominator: ref(2),
      nominee: ref(1),
    });
    expect(response).toBeUndefined();
    expect(state.usesRemaining).toEqual({
      virgin: 0
    });
  });
  it('只响应自己被提名，第二次提名不再触发', async () => {
    const state: Record<string, unknown> = {
      usesRemaining: {
        virgin: 0
      }
    };
    const ctx = {
      ...base('virgin', {
        state
      }),
      registration: {
        identity: async () => ({
          seat: 2,
          role: 'soldier',
          team: 'townsfolk',
          alignment: 'good',
        }),
      },
    } as unknown as PluginContext;
    expect(await virgin.hooks.onNomination!(ctx, {
      nominator: ref(2), nominee: ref(1)
    })).toBeUndefined();
    expect(await virgin.hooks.onNomination!(ctx, {
      nominator: ref(2), nominee: ref(3)
    })).toBeUndefined();
  });
});
describe('猎手', () => {
  function claimContext(state: Record<string, unknown>, team: 'demon' | 'minion', kills: PlayerRef[]): PluginContext {
    return {
      ...base('slayer', {
        state
      }),
      registration: {
        identity: async () => ({
          seat: 2,
          role: team === 'demon' ? 'imp' : 'poisoner',
          team,
          alignment: 'evil',
        }),
      },
      kill: async (target: PlayerRef) => {
        kills.push(target);
        return executionOutcome;
      },
    } as unknown as PluginContext;
  }
  const shot = (seat: number): PublicClaimEvent => ({
    player: ref(1),
    claim: { type: 'slayer', target: seat, intentId: 'shot-1' },
  });
  it('公开猜测恶魔时开枪，不附加处决标签', async () => {
    const state: Record<string, unknown> = {};
    const kills: {
      target: PlayerRef;
      tags: readonly string[];
    }[] = [];
    const ctx = {
      ...claimContext(state, 'demon', []),
      kill: async (target: PlayerRef, options?: {
        tags?: readonly string[];
      }) => {
        kills.push({
          target, tags: options?.tags ?? []
        });
        return executionOutcome;
      },
    } as unknown as PluginContext;
    await slayer.hooks.onPublicClaim!(ctx, shot(2));
    expect(kills).toEqual([{
        target: ref(2), tags: []
      }]);
    expect(state.usesRemaining).toEqual({
      slayer: 0
    });
  });
  it('打错人也会用掉这一枪', async () => {
    const state: Record<string, unknown> = {};
    const kills: PlayerRef[] = [];
    const ctx = claimContext(state, 'minion', kills);
    await slayer.hooks.onPublicClaim!(ctx, shot(2));
    expect(kills).toEqual([]);
    expect(state.usesRemaining).toEqual({
      slayer: 0
    });
  });
  it('忽略别人的猜测与已经用掉的枪', async () => {
    const state: Record<string, unknown> = {
      usesRemaining: {
        slayer: 0
      }
    };
    const kills: PlayerRef[] = [];
    const ctx = claimContext(state, 'demon', kills);
    await slayer.hooks.onPublicClaim!(ctx, shot(2));
    await slayer.hooks.onPublicClaim!({
      ...ctx,
      self: {
        ...ctx.self, seat: 2
      },
    } as unknown as PluginContext, shot(3));
    expect(kills).toEqual([]);
  });
});
describe('镇长', () => {
  const winEvent = {
    trigger: 'dusk' as const, current: null
  };
  it('黄昏时恰好三人存活且当天没有处决，本阵营获胜', async () => {
    const ctx = base('mayor', {
      players: [ref(1), ref(2), ref(3), ref(4, false)],
    });
    expect(await mayor.hooks.winClaim!(ctx, winEvent)).toEqual({
      winner: 'good',
      reason: 'mayor-three-alive',
    });
  });
  it('只有满足获胜条件才发起审核，确认前不返回胜利判定', async () => {
    let approve!: () => void;
    const decide = vi.fn(() => new Promise<{ confirmed: true }>(resolve => { approve = () => resolve({ confirmed: true }); }));
    const ctx = { ...base('mayor'), storyteller: { decide } } as unknown as PluginContext;
    let settled = false;
    const result = mayor.hooks.winClaim!(ctx, winEvent);
    void Promise.resolve(result).then(() => { settled = true; });
    expect(decide).toHaveBeenCalledWith(expect.objectContaining({ form: { type: 'confirmation' }, reference: expect.objectContaining({ action: 'mayor-victory', winner: 'good' }) }));
    await Promise.resolve();
    expect(settled).toBe(false);
    approve();
    await expect(result).resolves.toEqual({ winner: 'good', reason: 'mayor-three-alive' });
    const inactive = base('mayor', { players: [ref(1), ref(2), ref(3), ref(4)] });
    const quiet = vi.spyOn(inactive.storyteller, 'decide');
    expect(await mayor.hooks.winClaim!(inactive, winEvent)).toBeNull();
    expect(quiet).not.toHaveBeenCalled();
  });
  it('旅行者不占人头：三名非旅行者存活即可获胜', async () => {
    const ctx = {
      ...base('mayor', {
        players: [ref(1), ref(2), ref(3), ref(4)]
      }),
      players: [1, 2, 3, 4].map(seat => fixturePlayer({
        seat,
        role: seat === 4 ? 'thief' : 'soldier',
        team: seat === 4 ? 'traveler' : 'townsfolk',
        alignment: 'good' as const,
      })),
    } as unknown as PluginContext;
    expect(await mayor.hooks.winClaim!(ctx, winEvent)).toEqual({
      winner: 'good',
      reason: 'mayor-three-alive',
    });
  });
  it('当天有处决、非黄昏或镇长已死时不表态', async () => {
    const executed = base('mayor', {
      players: [ref(1), ref(2), ref(3)],
      state: {
        mayor: {
          executedToday: true
        }
      },
    });
    const atDeath = base('mayor', {
      players: [ref(1), ref(2), ref(3)]
    });
    const dead = base('mayor', {
      alive: false,
      players: [ref(1, false), ref(2), ref(3), ref(4)],
    });
    const quiet = [executed, atDeath, dead].map(ctx => vi.spyOn(ctx.storyteller, 'decide'));
    expect(await mayor.hooks.winClaim!(executed, winEvent)).toBeNull();
    expect(await mayor.hooks.winClaim!(atDeath, {
      trigger: 'death', current: null
    })).toBeNull();
    expect(await mayor.hooks.winClaim!(dead, winEvent)).toBeNull();
    for (const decide of quiet) expect(decide).not.toHaveBeenCalled();
  });
  it('夜间将死时让说书人挑替死者，死亡仍归因于原来源', async () => {
    const kills: {
      target: PlayerRef;
      options: unknown;
    }[] = [];
    const ctx = {
      ...base('mayor', {
        players: [ref(1), ref(2), ref(3)]
      }),
      storyteller: storytellerReturning([ref(3)]),
      kill: async (target: PlayerRef, options: unknown) => {
        kills.push({
          target, options
        });
        return executionOutcome;
      },
    } as unknown as PluginContext;
    const intent = {
      target: ref(1),
      source: 'test',
      sourceSeat: 6,
      tags: ['demon-ability'],
    } as unknown as DeathIntent;
    expect(await mayor.hooks.onWillDeath!(ctx, intent, 'night')).toBe(true);
    expect(kills).toEqual([
      {
        target: ref(3),
        options: {
          tags: ['demon-ability'], sourceSeat: 6
        },
      },
    ]);
  });
  it('夜间除 pierce 外的其他死亡也代死', async () => {
    const kills: {
      target: PlayerRef;
      options: unknown;
    }[] = [];
    const ctx = {
      ...base('mayor', {
        players: [ref(1), ref(2), ref(3)]
      }),
      storyteller: storytellerReturning([ref(3)]),
      kill: async (target: PlayerRef, options: unknown) => {
        kills.push({
          target, options
        });
        return executionOutcome;
      },
    } as unknown as PluginContext;
    const untagged = {
      target: ref(1),
      source: 'test',
      sourceSeat: 2,
      tags: [],
    } as unknown as DeathIntent;
    expect(await mayor.hooks.onWillDeath!(ctx, untagged, 'night')).toBe(true);
    expect(kills).toEqual([
      {
        target: ref(3), options: {
          tags: [], sourceSeat: 2
        }
      },
    ]);
  });
  it('处决与白天能力死亡不代死，没人可选时也不代死', async () => {
    const ctx = {
      ...base('mayor', {
        players: [ref(1), ref(2), ref(3)]
      }),
      storyteller: storytellerReturning([]),
      kill: async () => executionOutcome,
    } as unknown as PluginContext;
    const execution = {
      target: ref(1),
      source: 'test',
      sourceSeat: null,
      tags: ['execution'],
    } as unknown as DeathIntent;
    const daytimeAbility = {
      target: ref(1),
      source: 'test',
      sourceSeat: 2,
      tags: [],
    } as unknown as DeathIntent;
    expect(await mayor.hooks.onWillDeath!(ctx, execution, 'day')).toBe(false);
    expect(await mayor.hooks.onWillDeath!(ctx, daytimeAbility, 'day')).toBe(false);
    expect(await mayor.hooks.onWillDeath!(ctx, {
      ...execution,
      tags: ['demon-ability'],
    } as DeathIntent, 'night')).toBe(false);
  });
  it('黎明与能力失效时清掉当天的处决记录', async () => {
    const atDawn = base('mayor', {
      state: {
        mayor: {
          executedToday: true
        }
      }
    });
    await mayor.hooks.onDawn!(atDawn, {});
    expect(atDawn.state.mayor).toBeUndefined();
    const lost = base('mayor', {
      state: {
        mayor: {
          executedToday: true
        }
      }
    });
    await mayor.hooks.onAbilityLost!(lost, {
      reason: 'roleChange'
    });
    expect(lost.state.mayor).toBeUndefined();
  });
});
describe('陌客与间谍的登记', () => {
  function registrationEvent(reading: 'role' | 'alignment', truth: {
    role: RoleId;
    team: Team;
    alignment: 'good' | 'evil';
  }): Parameters<NonNullable<typeof recluse.hooks.onIdentityRegistration>>[1] {
    return {
      askerSeat: 2,
      reading,
      truth: {
        seat: 1, ...truth
      },
    };
  }
  function roleIds(team: Team): readonly RoleId[] {
    return officialCharacters
      .filter((plugin) => plugin.team === team)
      .map((plugin) => plugin.id);
  }
  function registrationContext(role: string, team: string, alignment: 'good' | 'evil', storyteller: PluginContext['storyteller']): PluginContext {
    return {
      ...base(role, {
        team, alignment
      }),
      storyteller,
      scriptRoles: (['townsfolk', 'outsider', 'minion', 'demon'] as const).flatMap(team => roleIds(team).map(id => ({
        id, team
      }))),
    } as unknown as PluginContext;
  }
  function answers(...values: unknown[]): {
    storyteller: PluginContext['storyteller'];
    questions: StorytellerQuestion[];
  } {
    const remaining = [...values];
    const questions: StorytellerQuestion[] = [];
    return {
      questions,
      storyteller: {
        decide: async (question: StorytellerQuestion) => {
          questions.push(question);
          if (remaining.length === 0)
            throw new Error('unexpected decision');
          return remaining.shift();
        },
      } as unknown as PluginContext['storyteller'],
    };
  }
  it('陌客被查角色：说书人点一名恶魔，只在角色/队伍上改写', async () => {
    const { storyteller, questions } = answers({
      role: 'imp', team: 'demon'
    });
    const ctx = registrationContext('recluse', 'outsider', 'good', storyteller);
    const seen = await recluse.hooks.onIdentityRegistration!(ctx, registrationEvent('role', {
      role: 'recluse', team: 'outsider', alignment: 'good'
    }));
    expect(seen).toEqual({
      seat: 1,
      role: 'imp',
      team: 'demon',
      alignment: 'good',
    });
    const question = questions[0] as RegisterPlayerQuestion;
    expect(question.type).toBe('registerPlayer');
    expect(question.allowed).toContainEqual({
      role: 'recluse',
      team: 'outsider',
    });
    expect(question.allowed).toContainEqual({
      role: 'poisoner', team: 'minion'
    });
    expect(question.allowed).toContainEqual({
      role: 'imp', team: 'demon'
    });
    // 角色查询不裁定阵营：菜单里不出现 alignment 维度。
    expect(question.allowed.every((option) => option.alignment === undefined)).toBe(true);
    expect(questions).toHaveLength(1);
  });
  it('陌客被查角色：说书人保留陌客时原样返回', async () => {
    const { storyteller, questions } = answers({
      role: 'recluse',
      team: 'outsider',
    });
    const ctx = registrationContext('recluse', 'outsider', 'good', storyteller);
    const seen = await recluse.hooks.onIdentityRegistration!(ctx, registrationEvent('role', {
      role: 'recluse', team: 'outsider', alignment: 'good'
    }));
    expect(seen).toEqual({
      seat: 1,
      role: 'recluse',
      team: 'outsider',
      alignment: 'good',
    });
    expect(questions).toHaveLength(1);
  });
  it('陌客被查角色：只答队伍时，只在该队伍里追问具体角色', async () => {
    const { storyteller, questions } = answers({
      team: 'minion'
    }, {
      id: 'poisoner', name: '投毒者', team: 'minion'
    });
    const ctx = registrationContext('recluse', 'outsider', 'good', storyteller);
    const seen = await recluse.hooks.onIdentityRegistration!(ctx, registrationEvent('role', {
      role: 'recluse', team: 'outsider', alignment: 'good'
    }));
    expect(seen).toEqual({
      seat: 1,
      role: 'poisoner',
      team: 'minion',
      alignment: 'good',
    });
    const followUp = questions[1] as ChooseRoleQuestion;
    expect(followUp.type).toBe('chooseRole');
    expect(followUp.candidates.every((role) => role.team === 'minion')).toBe(true);
  });
  it('陌客被查阵营：说书人只决定善良/邪恶，角色与队伍不变', async () => {
    const { storyteller, questions } = answers({
      alignment: 'evil'
    });
    const ctx = registrationContext('recluse', 'outsider', 'good', storyteller);
    const seen = await recluse.hooks.onIdentityRegistration!(ctx, registrationEvent('alignment', {
      role: 'recluse',
      team: 'outsider',
      alignment: 'good',
    }));
    expect(seen).toEqual({
      seat: 1,
      role: 'recluse',
      team: 'outsider',
      alignment: 'evil',
    });
    expect(questions).toHaveLength(1);
    const question = questions[0] as RegisterPlayerQuestion;
    expect(question.allowed).toContainEqual({
      role: 'recluse',
      team: 'outsider',
      alignment: 'evil',
    });
    // 阵营查询不裁定角色：菜单里没有爪牙/恶魔候选。
    expect(question.allowed.every((option) => option.role === 'recluse')).toBe(true);
  });
  it('陌客被查阵营：说书人保留善良时原样返回', async () => {
    const { storyteller } = answers({
      role: 'recluse',
      team: 'outsider',
      alignment: 'good',
    });
    const ctx = registrationContext('recluse', 'outsider', 'good', storyteller);
    const seen = await recluse.hooks.onIdentityRegistration!(ctx, registrationEvent('alignment', {
      role: 'recluse',
      team: 'outsider',
      alignment: 'good',
    }));
    expect(seen).toEqual({
      seat: 1,
      role: 'recluse',
      team: 'outsider',
      alignment: 'good',
    });
  });

  it.each([true, false])('间谍被查角色（存活=%s）：说书人点一名镇民，只在角色/队伍上改写', async (alive) => {
    const { storyteller, questions } = answers({
      role: 'chef',
      team: 'townsfolk',
    });
    const original = registrationContext('spy', 'minion', 'evil', storyteller);
    const ctx = { ...original, self: { ...original.self, alive, status: { ...original.self.status, alive } } };

    const seen = await spy.hooks.onIdentityRegistration!(
      ctx,
      registrationEvent('role', { role: 'spy', team: 'minion', alignment: 'evil' }),
    );

    expect(seen).toEqual({
      seat: 1,
      role: 'chef',
      team: 'townsfolk',
      alignment: 'evil',
    });
    const question = questions[0] as RegisterPlayerQuestion;
    expect(question.allowed).toContainEqual({
      role: 'chef', team: 'townsfolk'
    });
    expect(question.allowed).toContainEqual({
      role: 'butler', team: 'outsider'
    });
    expect(question.allowed.every((option) => option.alignment === undefined)).toBe(true);
  });
  it('间谍被查角色：只答队伍时，只在该队伍里追问具体角色', async () => {
    const { storyteller, questions } = answers({
      team: 'outsider'
    }, {
      id: 'butler', name: '管家', team: 'outsider'
    });
    const ctx = registrationContext('spy', 'minion', 'evil', storyteller);
    const seen = await spy.hooks.onIdentityRegistration!(ctx, registrationEvent('role', {
      role: 'spy', team: 'minion', alignment: 'evil'
    }));
    expect(seen).toEqual({
      seat: 1,
      role: 'butler',
      team: 'outsider',
      alignment: 'evil',
    });
    const followUp = questions[1] as ChooseRoleQuestion;
    expect(followUp.type).toBe('chooseRole');
    expect(followUp.candidates.every((role) => role.team === 'outsider')).toBe(true);
  });
  it('间谍被查阵营：说书人只决定善良/邪恶，角色与队伍不变', async () => {
    const { storyteller, questions } = answers({
      alignment: 'good'
    });
    const ctx = registrationContext('spy', 'minion', 'evil', storyteller);
    const seen = await spy.hooks.onIdentityRegistration!(ctx, registrationEvent('alignment', {
      role: 'spy', team: 'minion', alignment: 'evil'
    }));
    expect(seen).toEqual({
      seat: 1,
      role: 'spy',
      team: 'minion',
      alignment: 'good',
    });
    expect(questions).toHaveLength(1);
    const question = questions[0] as RegisterPlayerQuestion;
    expect(question.allowed).toContainEqual({
      role: 'spy',
      team: 'minion',
      alignment: 'good',
    });
    expect(question.allowed.every((option) => option.role === 'spy')).toBe(true);
  });
});
describe('间谍的魔典', () => {
  it('asks for an authorized display instead of retaining secret learn information', async () => {
    const learned: GameInformation[] = [];
    const questions: unknown[] = [];
    const ctx = {
      ...base('spy', { team: 'minion', alignment: 'evil' }),
      storyteller: { decide: async (question: unknown) => { questions.push(question); return { confirmed: true }; } },
      inform: async (info: GameInformation) => { learned.push(info); },
    } as unknown as NightContext;
    expect(spy.hooks.onFirstNight).toBe(spy.hooks.onNight);
    await spy.hooks.onNight!(ctx);
    expect(learned).toEqual([]);
    expect(questions).toEqual([expect.objectContaining({type:'freeform',form:expect.objectContaining({type:'grimoire',editable:false,players:expect.any(Array)})})]);
  });
});
describe('红唇女郎', () => {
  const death = (seat: number): DeathEvent => ({
    player: ref(seat, false),
    tags: ['pierce'],
    sourceSeat: null,
    phase: 'night',
  });
  function successionContext(players: readonly PlayerRef[], deadRole: {
    role: RoleId;
    team: string;
  }, changes: {
    seat: number;
    role: RoleId;
  }[], selfAlive = true): PluginContext {
    const ctx = {
      ...base('scarlet-woman', {
        seat: 5,
        alive: selfAlive,
        team: 'minion',
        alignment: 'evil',
        players,
      }),
      players: players.map(player => fixturePlayer({
        ...player,
        role: player.seat === 6 ? deadRole.role : player.seat === 5 ? 'scarlet-woman' : 'soldier',
        team: player.seat === 6 ? deadRole.team as Team : player.seat === 5 ? 'minion' : 'townsfolk',
      })),
      changeRole: async (target: PlayerRef, role: RoleId) => {
        changes.push({
          seat: target.seat, role
        });
      },
    } as unknown as PluginContext;
    return { ...ctx, interactions: createInteractionContext(ctx, emptyInteractionRegistry) };
  }
  it('恶魔死前有五人存活（死后四人）时变成该恶魔', async () => {
    const changes: {
      seat: number;
      role: RoleId;
    }[] = [];
    const players = [ref(1), ref(2), ref(3), ref(5), ref(6, false)];
    const ctx = successionContext(players, {
      role: 'imp', team: 'demon'
    }, changes);
    await scarletWoman.hooks.onOtherDeath!(ctx, death(6));
    expect(changes).toEqual([{
        seat: 5, role: 'imp'
      }]);
    expect(scarletWoman.order).toBe(138);
    expect(scarletWoman.hooks.onNight).toBeUndefined();
  });
  it('旅行者不占人头：三名非旅行者加一名旅行者不满足门槛', async () => {
    const changes: {
      seat: number;
      role: RoleId;
    }[] = [];
    const players = [ref(1), ref(2), ref(5), ref(8), ref(6, false)];
    const ctx = {
      ...successionContext(players, {
        role: 'imp', team: 'demon'
      }, changes),
      players: players.map(player => fixturePlayer({
        ...player,
        role: player.seat === 6 ? 'imp' : player.seat === 8 ? 'thief' : 'soldier',
        team: player.seat === 6 ? 'demon' : player.seat === 8 ? 'traveler' : 'townsfolk',
        alignment: 'good' as const,
      })),
    } as unknown as PluginContext;
    await scarletWoman.hooks.onOtherDeath!(ctx, death(6));
    expect(changes).toEqual([]);
  });
  it('死亡后存活不足四人、死者不是恶魔或自己已死时不接班', async () => {
    const changes: {
      seat: number;
      role: RoleId;
    }[] = [];
    const threeAlive = [ref(1), ref(2), ref(5), ref(6, false)];
    const fourAlive = [ref(1), ref(2), ref(3), ref(5), ref(6, false)];
    await scarletWoman.hooks.onOtherDeath!(successionContext(threeAlive, {
      role: 'imp', team: 'demon'
    }, changes), death(6));
    await scarletWoman.hooks.onOtherDeath!(successionContext(fourAlive, {
      role: 'poisoner', team: 'minion'
    }, changes), death(6));
    await scarletWoman.hooks.onOtherDeath!(successionContext(fourAlive, {
      role: 'imp', team: 'demon'
    }, changes, false), death(6));
    expect(changes).toEqual([]);
  });
});
describe('红唇女郎经引擎接班', () => {
  const random: RandomSource = {
    next: () => 0,
    int: (minInclusive) => minInclusive,
    pick: (items) => items[0]!,
    shuffle: (items) => items,
  };
  function request(): StartGameRequest {
    return {
      gameId: 'scarlet-succession' as GameId,
      script: {
        roles: ['soldier', 'virgin', 'slayer', 'saint', 'chef', 'empath', 'fortuneteller', 'scarlet-woman', 'imp'],
        minPlayers: 6,
        maxPlayers: 6,
      },
      seats: [
        {
          seat: 1, role: 'soldier'
        },
        {
          seat: 2, role: 'virgin'
        },
        {
          seat: 3, role: 'slayer'
        },
        {
          seat: 4, role: 'saint'
        },
        {
          seat: 5, role: 'scarlet-woman'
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
  it('恶魔死后红唇女郎变成恶魔，游戏继续', async () => {
    const engine = createGameEngine({
      registry: createCharacterRegistry([...officialCharacters]),
      gateway: createStubDecisionGateway([
        true,
        true,
        ['chef', 'empath', 'fortuneteller'],
      ], { autoConfirm: true }),
      random,
    });
    await engine.start(request());
    const result = await engine.dispatch({
      type: 'storytellerKill',
      actor: {
        kind: 'storyteller'
      },
      target: 6,
    });
    const successor = engine.state.players.find((player) => player.seat === 5);
    expect(successor?.role).toBe('imp');
    expect(result.ended).toBe(false);
  });
  it('小恶魔自杀且红唇女郎技能有效时，直接由红唇女郎接任', async () => {
    const engine = createGameEngine({
      registry: createCharacterRegistry([...officialCharacters]),
      // 首夜互认与伪装之后只剩小恶魔自杀一刀：若再向说书人提问，脚本已空。
      gateway: createStubDecisionGateway([
        true,
        true,
        ['chef', 'empath', 'fortuneteller'],
        [6],
      ], { autoConfirm: true }),
      random,
    });
    await engine.start(request());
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
    const night = await engine.dispatch({
      type: 'enterNight',
      actor: {
        kind: 'storyteller'
      },
    });
    const players = engine.state.players;
    expect(players.find((player) => player.seat === 6)?.alive).toBe(false);
    expect(players.find((player) => player.seat === 5)?.role).toBe('imp');
    expect(players.filter((player) => player.alive && player.role === 'imp')).toHaveLength(1);
    expect(night.ended).toBe(false);
  });
});
