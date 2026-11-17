import { fixtureJournal } from './effect-fixture.js';
import { fixtureAbility, fixturePlayer } from './effect-fixture.js';
import { memorySnapshot, memoryUpdate } from './effect-fixture.js';
import { describe, expect, it } from 'vitest';
import { createGameEngine, type DeathEvent, type GameId, type Player, type PluginContext, type RandomSource, type StartGameRequest, } from '@ticktale/core';
import { createStubDecisionGateway } from '@ticktale/core/testing';
import { createCharacterRegistry, officialCharacters, saint, } from '../src/index.js';
const broadcaster = {
  kind: 'storyteller'
} as const;
const random: RandomSource = {
  next: () => 0,
  int: (minInclusive) => minInclusive,
  pick: (items) => items[0]!,
  shuffle: (items) => items,
};
function context(state: Record<string, unknown>, alignment: 'good' | 'evil' = 'good'): PluginContext {
  return {
    ...fixtureJournal({ seat: 4, role: 'saint', mode: 'actual', alignment, alive: false }),
    ability: fixtureAbility('saint'),
    self: fixturePlayer({
      status: {
        alive: true, drunk: false, poisoned: false
      },
      seat: 4,
      alive: false,
      role: 'saint',
      team: 'outsider',
      alignment,
    }),
    get state() {
      return memorySnapshot(state);
    },
    update: memoryUpdate(state),
  } as unknown as PluginContext;
}
function deathEvent(tags: DeathEvent['tags']): DeathEvent {
  return {
    player: {
      seat: 4, alive: false
    },
    tags,
    sourceSeat: null,
    phase: 'day',
  };
}
async function stateAfterDeath(tags: DeathEvent['tags']): Promise<Record<string, unknown>> {
  const state: Record<string, unknown> = {};
  await saint.hooks.onDeath!(context(state), deathEvent(tags));
  return state;
}
/** 6 人局：士兵作无技能镇民占位，圣徒（座位 4）+ 投毒者 + 小恶魔。 */
function request(): StartGameRequest {
  return {
    gameId: 'saint' as GameId,
    script: {
      roles: ['washerwoman', 'librarian', 'soldier', 'saint', 'chef', 'empath', 'fortuneteller', 'poisoner', 'imp'],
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
        seat: 3, role: 'soldier'
      },
      {
        seat: 4, role: 'saint'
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
const firstNightAnswers: readonly unknown[] = [
  true, // 确认向爪牙展示互认信息
  true, // 确认向恶魔展示互认信息
  ['chef', 'empath', 'fortuneteller'],
  [3], // 投毒者毒士兵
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
    type: 'twoPlayersOneRole',
    players: [{
        seat: 4
      }, {
        seat: 1
      }],
    role: 'saint',
  },
];
function seatOf(players: readonly Player[], seat: number): Player {
  const player = players.find((candidate) => candidate.seat === seat);
  if (!player)
    throw new Error(`no player at seat ${seat}`);
  return player;
}
describe('圣徒', () => {
  it('没有夜间行动槽位', () => {
    expect(saint.team).toBe('outsider');
    expect(saint.firstNightOrder).toBeUndefined();
    expect(saint.order).toBeUndefined();
  });
  it('只有带处决标签的死亡才落旗', async () => {
    expect(await stateAfterDeath(['execution'])).toMatchObject({
      saintExecuted: true,
    });
    expect(await stateAfterDeath(['demon-ability'])).toEqual({});
    expect(await stateAfterDeath(['pierce'])).toEqual({});
  });
  it('落旗后在处决检查点判本方落败，其他检查点不介入', async () => {
    const armed = await stateAfterDeath(['execution']);
    const verdict = saint.hooks.winCondition!;
    expect(verdict(context(armed), {
      trigger: 'execution',
      current: null,
    })).toEqual({
      winner: 'evil', reason: 'saint-executed'
    });
    expect(verdict(context(armed), {
      trigger: 'death',
      current: null,
    })).toBeNull();
    expect(verdict(context({}), {
      trigger: 'execution',
      current: null,
    })).toBeNull();
  });
  it('邪恶阵营的圣徒被处决时反过来判善良获胜', async () => {
    const armed = await stateAfterDeath(['execution']);
    expect(saint.hooks.winCondition!(context(armed, 'evil'), {
      trigger: 'execution',
      current: null,
    })).toEqual({
      winner: 'good', reason: 'saint-executed'
    });
  });
  it('死亡保留旗子，换角色才清掉', async () => {
    const dead = await stateAfterDeath(['execution']);
    await saint.hooks.onAbilityLost!(context(dead), {
      reason: 'death'
    });
    expect(dead.saintExecuted).toBe(true);
    const changed = await stateAfterDeath(['execution']);
    await saint.hooks.onAbilityLost!(context(changed), {
      reason: 'roleChange'
    });
    expect(changed.saintExecuted).toBeUndefined();
  });
  it('被处决时经引擎直接判邪恶获胜', async () => {
    const engine = createGameEngine({
      registry: createCharacterRegistry([...officialCharacters]),
      gateway: createStubDecisionGateway([
        ...firstNightAnswers,
        ...Array(6).fill('inFavor'),
      ], { autoConfirm: true }),
      random,
    });
    await engine.start(request());
    const state = engine.state;
    await engine.dispatch({
      type: 'enterDay', actor: broadcaster
    });
    const tally = await engine.dispatch({
      type: 'nominate',
      actor: {
        kind: 'player', seat: 1
      },
      nominee: 4,
    });
    expect(tally.nomination).toMatchObject({
      nominee: 4, result: 'passed'
    });
    const end = await engine.dispatch({
      type: 'endDay', actor: broadcaster
    });
    expect(end.ended).toBe(true);
    expect(state.status).toBe('ended');
    expect(state.verdict).toEqual({
      winner: 'evil', reason: 'saint-executed'
    });
    expect(seatOf(state.players, 4).alive).toBe(false);
  });
  it('夜里被杀不落旗：第二天处决别人不会误判圣徒落败', async () => {
    const engine = createGameEngine({
      registry: createCharacterRegistry([...officialCharacters]),
      gateway: createStubDecisionGateway([
        ...firstNightAnswers,
        [3], // 第二夜投毒者毒士兵
        [4], // 第二夜小恶魔杀圣徒
        ...Array(6).fill('inFavor'),
      ], { autoConfirm: true }),
      random,
    });
    await engine.start(request());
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
    expect(seatOf(state.players, 4).alive).toBe(false);
    const dawn = await engine.dispatch({
      type: 'enterDay', actor: broadcaster
    });
    expect(dawn.ended).toBe(false);
    expect(state.status).toBe('running');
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
    expect(end.ended).toBe(false);
    expect(state.verdict).toBeNull();
    expect(seatOf(state.players, 3).alive).toBe(false);
  });
});
