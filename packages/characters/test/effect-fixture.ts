import { createEffectRuntime, abilityIdentityFor, statusOf, type GameState, type Player, type PluginState, type RoleId, type AbilityInstanceId, type DeepReadonly, type PluginAbility, type PluginPlayer } from '@ticktale/core';
/** Real effect bookkeeping for isolated hook tests; notification behavior is covered through context factories. */
export function effectFixture(seats: readonly {
  seat: number;
  alive: boolean;
}[], self: {
  seat: number;
  role: RoleId;
  alignment: 'good' | 'evil';
}, memory: PluginState) {
  const players: Player[] = seats.map(player => ({
    ...player, role: player.seat === self.seat ? self.role : 'fixture', alignment: player.seat === self.seat ? self.alignment : 'good', votes: 99999, status: {
      effects: []
    }
  }));
  const state: GameState = {
    gameId: 'hook-effects' as GameState['gameId'], players, setup: {
      spectatorVisibility: 'public'
    }, phase: 'night', dayNumber: 0, status: 'running', verdict: null, dayState: {
      nominations: [], pendingExecution: null, executedToday: false, dayEnded: false
    }, log: {
      entries: [], sealed: false
    }
  };
  const runtime = createEffectRuntime(state, async () => {
  });
  const identity = abilityIdentityFor(players.find(player => player.seat === self.seat)!, self.role);
  return {
    players, runtime, ability: { instanceId: identity.instanceId, role: identity.role, mode: 'actual' } satisfies PluginAbility, effects: {
      get: runtime.get
    }, update: (edit: Parameters<typeof runtime.update>[2]) => runtime.update(identity, memory, edit), status: (seat: number) => statusOf(players.find(player => player.seat === seat)!)
  };
}

/** Match the production detached, recursively frozen plugin-memory contract. */
export function memorySnapshot<T>(memory: T): DeepReadonly<T> {
  const visited = new WeakSet<object>();
  const freeze = (value: unknown): void => {
    if (value && typeof value === 'object' && !visited.has(value)) {
      visited.add(value); Object.values(value).forEach(freeze); Object.freeze(value);
    }
  };
  const snapshot = structuredClone(memory);
  freeze(snapshot);
  return snapshot as DeepReadonly<T>;
}

export function memoryUpdate(memory: PluginState) {
  return effectFixture([{ seat: 1, alive: true }], { seat: 1, role: 'fixture', alignment: 'good' }, memory).update;
}

export function fixtureAbility(role: RoleId, mode: PluginAbility['mode'] = 'actual'): PluginAbility {
  return { instanceId: 'fixture-ability' as AbilityInstanceId, role, mode };
}

export function fixturePlayer(spec: Pick<PluginPlayer, 'seat'> & Partial<PluginPlayer>): PluginPlayer {
  const alive = spec.alive ?? true;
  const team = spec.team ?? 'townsfolk';
  return memorySnapshot({
    seat: spec.seat, alive, role: spec.role ?? 'fixture', team,
    alignment: spec.alignment ?? (team === 'minion' || team === 'demon' ? 'evil' : 'good'),
    status: { drunk: false, poisoned: false, ...spec.status, alive },
  });
}
