import { fixtureJournal } from './effect-fixture.js';
import { fixtureAbility, fixturePlayer } from './effect-fixture.js';
import { memorySnapshot, memoryUpdate } from './effect-fixture.js';
import { describe, expect, it } from 'vitest';
import type { DeathIntent, NightContext, PlayerRef, PluginContext, } from '@ticktale/core';
import { monk } from '../src/index.js';
interface Harness {
  readonly ctx: NightContext;
  readonly state: Record<string, unknown>;
  readonly chosen: PlayerRef[];
  readonly candidateSeats: readonly number[][];
}
function makeHarness(selfSeat: number, seats: readonly number[], targetSeat: number): Harness {
  const state: Record<string, unknown> = {};
  const chosen: PlayerRef[] = [];
  const candidateSeats: number[][] = [];
  const players = seats.map((seat) => ({
    seat, alive: true
  }));
  const ctx = {
    ...fixtureJournal({ seat: selfSeat, role: 'monk', mode: 'actual' }),
    ability: fixtureAbility('monk'),
    self: fixturePlayer({
      status: {
        alive: true, drunk: false, poisoned: false
      },
      seat: selfSeat,
      alive: true,
      role: 'monk',
      team: 'townsfolk',
      alignment: 'good',
    }),
    players: players.map(player => fixturePlayer(player)),
    get state() {
      return memorySnapshot(state);
    },
    update: memoryUpdate(state),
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
  } as unknown as NightContext;
  return {
    ctx, state, chosen, candidateSeats
  };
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
function shield() {
  return monk.hooks.passive!.deathImmunity!;
}
function context(state: Record<string, unknown>): PluginContext {
  return {
    ...fixtureJournal({ seat: 1, role: 'monk', mode: 'actual' }),
    ability: fixtureAbility('monk'),
    self: fixturePlayer({
      status: {
        alive: true, drunk: false, poisoned: false
      },
      seat: 1,
      alive: true,
      role: 'monk',
      team: 'townsfolk',
      alignment: 'good',
    }),
    get state() {
      return memorySnapshot(state);
    },
    update: memoryUpdate(state),
  } as unknown as PluginContext;
}
describe('僧侣', () => {
  it('在其他夜晚占 88，夜钩、被动免疫与清理钩子齐备', () => {
    expect(monk.team).toBe('townsfolk');
    expect(monk.order).toBe(88);
    expect(monk.firstNightOrder).toBeUndefined();
    expect(monk.hooks.onNight).toBeTypeOf('function');
    expect(monk.hooks.onDawn).toBeTypeOf('function');
    expect(monk.hooks.onAbilityLost).toBeTypeOf('function');
    expect(monk.hooks.passive!.deathImmunity).toBeTypeOf('function');
  });
  it('选人时排除自己并记录目标', async () => {
    const harness = makeHarness(1, [1, 2, 3], 3);
    await monk.hooks.onNight!(harness.ctx);
    expect(harness.candidateSeats).toEqual([[2, 3]]);
    expect(harness.chosen).toEqual([{
        seat: 3, alive: true
      }]);
    expect(harness.state.monk).toEqual({
      target: {
        seat: 3, alive: true
      },
    });
  });
  it('只挡目标身上的恶魔能力', () => {
    const state: Record<string, unknown> = {
      monk: {
        target: {
          seat: 3, alive: true
        }
      }
    };
    expect(shield()(context(state), intent(3, ['demon-ability']), 'night')).toBe(true);
    // 不同的目标、非恶魔能力、以及尚未来得及选人都不挡。
    expect(shield()(context(state), intent(2, ['demon-ability']), 'night')).toBe(false);
    expect(shield()(context(state), intent(3, ['execution']), 'day')).toBe(false);
    expect(shield()(context(state), intent(3, ['pierce']), 'night')).toBe(false);
    expect(shield()(context({}), intent(3, ['demon-ability']), 'night')).toBe(false);
  });
  it('黎明与能力失效都会清掉保护', async () => {
    const harness = makeHarness(1, [1, 2], 2);
    await monk.hooks.onNight!(harness.ctx);
    await monk.hooks.onDawn!(harness.ctx, {});
    expect(harness.state.monk).toBeUndefined();
    await monk.hooks.onNight!(harness.ctx);
    await monk.hooks.onAbilityLost!(harness.ctx, {
      reason: 'death'
    });
    expect(harness.state.monk).toBeUndefined();
    await monk.hooks.onNight!(harness.ctx);
    await monk.hooks.onAbilityLost!(harness.ctx, {
      reason: 'roleChange'
    });
    expect(harness.state.monk).toBeUndefined();
  });
});
