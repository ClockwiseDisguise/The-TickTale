import { fixtureJournal } from './effect-fixture.js';
import { fixtureAbility, fixturePlayer } from './effect-fixture.js';
import { fixtureRegistration } from './effect-fixture.js';
import { describe, expect, it } from 'vitest';
import type { DeathEvent, GameInformation, PlayerRef, PluginContext, RoleId, Team, } from '@ticktale/core';
import { ravenkeeper } from '../src/index.js';
interface PlayerSpec {
  readonly seat: number;
  readonly alive?: boolean;
  readonly role?: RoleId;
  readonly team?: Team;
}
interface Harness {
  readonly ctx: PluginContext;
  readonly learned: readonly GameInformation[];
  readonly chosen: PlayerRef[];
  readonly candidateSeats: readonly number[][];
}
function makeHarness(selfSeat: number, players: readonly PlayerSpec[], targetSeat: number): Harness {
  const learned: GameInformation[] = [];
  const chosen: PlayerRef[] = [];
  const candidateSeats: number[][] = [];
  const bySeat = new Map(players.map((player) => [player.seat, player]));
  const journal = fixtureJournal({ seat: selfSeat, role: 'ravenkeeper', mode: 'actual', alive: false });
  const ctx = {
    ...journal,
    ability: fixtureAbility('ravenkeeper'),
    self: fixturePlayer({
      status: {
        alive: true, drunk: false, poisoned: false
      },
      seat: selfSeat,
      alive: false,
      role: 'ravenkeeper',
      team: 'townsfolk',
      alignment: 'good',
    }),
    players: players.map(player => fixturePlayer(player)),
    scriptRoles: players.map(player => ({ id: player.role ?? 'washerwoman', team: player.team ?? 'townsfolk' })),
    state: {},
    choose: {
      player: async (question: {
        candidates: readonly PlayerRef[];
      }) => {
        candidateSeats.push(question.candidates.map((candidate) => candidate.seat));
        const target = question.candidates.find((candidate) => candidate.seat === targetSeat);
        if (!target)
          throw new Error(`no candidate at seat ${targetSeat}`);
        chosen.push(target);
        return target;
      },
    },
    registration: fixtureRegistration(async (target: PlayerRef) => {
        const spec = bySeat.get(target.seat);
        if (!spec)
          throw new Error(`no player at seat ${target.seat}`);
        const team = spec.team ?? 'townsfolk';
        return {
          seat: spec.seat,
          role: spec.role ?? 'washerwoman',
          team,
          alignment: team === 'minion' || team === 'demon' ? 'evil' : 'good',
        };
      }),
    inform: async (info: GameInformation) => {
      await journal.inform(info);
      learned.push(info);
    },
  } as unknown as PluginContext;
  return {
    ctx, learned, chosen, candidateSeats
  };
}
function deathEvent(seat: number, phase: DeathEvent['phase']): DeathEvent {
  return {
    player: {
      seat, alive: false
    },
    tags: phase === 'night' ? ['demon-ability'] : ['execution'],
    sourceSeat: null,
    phase,
  };
}
describe('守鸦人', () => {
  it('只在其他夜晚占 230，能力挂在 onDeath 上', () => {
    expect(ravenkeeper.team).toBe('townsfolk');
    expect(ravenkeeper.order).toBe(230);
    expect(ravenkeeper.firstNightOrder).toBeUndefined();
    expect(ravenkeeper.hooks.onNight).toBeUndefined();
    expect(ravenkeeper.hooks.onDeath).toBeTypeOf('function');
  });
  it('夜里死亡时唤醒来选人，报出该玩家的登记角色', async () => {
    const harness = makeHarness(1, [
      {
        seat: 1, alive: false
      },
      {
        seat: 2, alive: false
      },
      {
        seat: 3, role: 'imp', team: 'demon'
      },
    ], 3);
    await ravenkeeper.hooks.onDeath!(harness.ctx, deathEvent(1, 'night'));
    // 候选是全场玩家：既包括自己与死者，也包括恶魔。
    expect(harness.candidateSeats).toEqual([[1, 2, 3]]);
    expect(harness.chosen).toEqual([{
        seat: 3, alive: true
      }]);
    expect(harness.learned).toEqual([
      {
        type: 'playerRole', player: {
          seat: 3
        }, role: 'imp'
      },
    ]);
  });
  it('白天死亡不触发', async () => {
    const harness = makeHarness(1, [{
        seat: 1, alive: false
      }, {
        seat: 2
      }], 2);
    await ravenkeeper.hooks.onDeath!(harness.ctx, deathEvent(1, 'day'));
    expect(harness.candidateSeats).toEqual([]);
    expect(harness.learned).toEqual([]);
  });
});
