import { fixtureJournal } from './effect-fixture.js';
import { fixtureAbility, fixturePlayer } from './effect-fixture.js';
import { fixtureRegistration } from './effect-fixture.js';
import { memorySnapshot, memoryUpdate } from './effect-fixture.js';
import { describe, expect, it } from 'vitest';
import type { DeathEvent, GameInformation, NightContext, PlayerRef, RoleId, Team, } from '@ticktale/core';
import { undertaker } from '../src/index.js';
interface PlayerSpec {
  readonly seat: number;
  readonly alive?: boolean;
  readonly role?: RoleId;
  readonly team?: Team;
}
interface Harness {
  readonly ctx: NightContext;
  readonly state: Record<string, unknown>;
  readonly learned: readonly GameInformation[];
}
function makeHarness(selfSeat: number, players: readonly PlayerSpec[]): Harness {
  const learned: GameInformation[] = [];
  const state: Record<string, unknown> = {};
  const bySeat = new Map(players.map((player) => [player.seat, player]));
  const journal = fixtureJournal({ seat: selfSeat, role: 'undertaker', mode: 'actual' });
  const ctx = {
    ...journal,
    clock: {phase:'night',dayNumber:1,nightNumber:2},
    history: {deaths:[],claims:[],nominations:[],votes:[],executions:[],resolutions:[]},
    ability: fixtureAbility('undertaker'),
    self: fixturePlayer({
      status: {
        alive: true, drunk: false, poisoned: false
      },
      seat: selfSeat,
      alive: true,
      role: 'undertaker',
      team: 'townsfolk',
      alignment: 'good',
    }),
    players: players.map(player => fixturePlayer(player)),
    scriptRoles: players.map(player => ({ id: player.role ?? 'washerwoman', team: player.team ?? 'townsfolk' })),
    get state() {
      return memorySnapshot(state);
    },
    update: memoryUpdate(state),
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
  } as unknown as NightContext;
  return {
    ctx, state, learned
  };
}
function deathEvent(seat: number, tags: DeathEvent['tags'], phase: DeathEvent['phase'] = 'day'): DeathEvent {
  return {
    player: {
      seat, alive: false
    },
    tags,
    sourceSeat: null,
    phase,
  };
}
describe('送葬者', () => {
  it('只在其他夜晚占 254，死亡记录走 onOtherDeath', () => {
    expect(undertaker.team).toBe('townsfolk');
    expect(undertaker.order).toBe(254);
    expect(undertaker.firstNightOrder).toBeUndefined();
    expect(undertaker.hooks.onNight).toBeTypeOf('function');
    expect(undertaker.hooks.onOtherDeath).toBeTypeOf('function');
  });
  it('记录死于处决的玩家，夜里报出他的登记角色后清掉记录', async () => {
    const harness = makeHarness(1, [
      {
        seat: 1
      },
      {
        seat: 2, alive: false, role: 'poisoner', team: 'minion'
      },
      {
        seat: 3
      },
    ]);
    await undertaker.hooks.onOtherDeath!(harness.ctx, deathEvent(2, ['execution']));
    expect(harness.state.undertaker).toEqual({
      seat: 2
    });
    await undertaker.hooks.onNight!(harness.ctx);
    expect(harness.learned).toEqual([
      {
        type: 'executedRole',
        player: {
          seat: 2
        },
        role: 'poisoner',
      },
    ]);
    expect(harness.state.undertaker).toBeUndefined();
  });
  it('夜杀、连锁死亡与说书人下刀都不记录', async () => {
    const harness = makeHarness(1, [{
        seat: 1
      }, {
        seat: 2, alive: false
      }]);
    await undertaker.hooks.onOtherDeath!(harness.ctx, deathEvent(2, ['demon-ability'], 'night'));
    await undertaker.hooks.onOtherDeath!(harness.ctx, deathEvent(2, ['pierce']));
    expect(harness.state.undertaker).toBeUndefined();
  });
  it('今天没人死于处决时告知没有处决', async () => {
    const harness = makeHarness(1, [{
        seat: 1
      }, {
        seat: 2
      }]);
    await undertaker.hooks.onNight!(harness.ctx);
    expect(harness.learned).toEqual([{
        type: 'noExecutionToday'
      }]);
  });
  it('黎明与能力失效都会清掉尚未消费的记录', async () => {
    const harness = makeHarness(1, [{
        seat: 1
      }, {
        seat: 2, alive: false
      }]);
    await harness.ctx.update(draft => {
      draft.state.undertaker = {
        seat: 2
      };
    });
    await undertaker.hooks.onDawn!(harness.ctx, {});
    expect(harness.state.undertaker).toBeUndefined();
    await harness.ctx.update(draft => {
      draft.state.undertaker = {
        seat: 2
      };
    });
    await undertaker.hooks.onAbilityLost!(harness.ctx, {
      reason: 'death'
    });
    expect(harness.state.undertaker).toBeUndefined();
    await harness.ctx.update(draft => {
      draft.state.undertaker = {
        seat: 2
      };
    });
    await undertaker.hooks.onAbilityLost!(harness.ctx, {
      reason: 'roleChange'
    });
    expect(harness.state.undertaker).toBeUndefined();
  });
});
