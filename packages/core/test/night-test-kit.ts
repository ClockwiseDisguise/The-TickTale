import type { GameState } from '../src/domain/game-state.js';
import type { GameId } from '../src/domain/ids.js';
import type { Player } from '../src/domain/player.js';
import type { Phase } from '../src/domain/phase.js';
import type { NightContext } from '../src/night/night-context.js';
import type { NightContextBuilder, NightContextRequest } from '../src/night/night-pipeline.js';
import type { CharacterPlugin } from '../src/plugin/character-plugin.js';
import type { ChooseContext } from '../src/plugin/plugin-context.js';
import type { CharacterRegistry } from '../src/plugin/plugin-registry.js';
import type { QueryContext } from '../src/perception/query-context.js';
import type { RandomSource } from '../src/ports/random-source.js';
import type { StorytellerDecider } from '../src/storyteller/decision-point.js';

/**
 * Shared fixtures for the core runtime tests (night scheduler / pipeline,
 * death resolver). Not a test file — vitest only collects `*.test.ts`.
 */

export function testPlayer(seat: number, overrides: Partial<Player> = {}): Player {
  return {
    seat,
    role: 'washerwoman',
    alignment: 'good',
    alive: true,
    status: { layers: [] },
    ...overrides,
  };
}

export function testState(
  phase: Phase,
  dayNumber: number,
  players: Player[] = [],
): GameState {
  return { gameId: 'game-1' as GameId, players, phase, dayNumber };
}

/** Registry stub; the night runtime only reads `get`. */
export function makeRegistry(plugins: readonly CharacterPlugin[]): CharacterRegistry {
  const byId = new Map<string, CharacterPlugin>(plugins.map((p) => [p.id, p]));

  const actionValue = (plugin: CharacterPlugin, firstNight: boolean): number | undefined =>
    firstNight ? plugin.firstNightOrder : plugin.order;

  return {
    register: (plugin) => {
      byId.set(plugin.id, plugin);
    },
    get: (id) => byId.get(id),
    has: (id) => byId.has(id),
    all: () => [...byId.values()],
    byTeam: (team) => [...byId.values()].filter((plugin) => plugin.team === team),
    byActionValue: (firstNight) =>
      [...byId.values()]
        .filter((plugin) => actionValue(plugin, firstNight) !== undefined)
        .sort((a, b) => actionValue(a, firstNight)! - actionValue(b, firstNight)!),
  };
}

export interface NightTestHarness {
  readonly state: GameState;
  readonly registry: CharacterRegistry;
  /** Every `NightContextRequest` the builder received, in execution order. */
  readonly requests: NightContextRequest[];
  /** Builds the minimal `NightContext` the night runtime hands to actions. */
  readonly buildContext: NightContextBuilder;
}

export function nightHarness(
  state: GameState,
  plugins: readonly CharacterPlugin[],
): NightTestHarness {
  const registry = makeRegistry(plugins);
  const requests: NightContextRequest[] = [];

  const buildContext: NightContextBuilder = (request) => {
    requests.push(request);
    const { owner, role, nightNumber, night } = request;
    const context: NightContext = {
      self: { seat: owner.seat, alive: owner.alive, role, team: 'townsfolk', alignment: 'good' },
      players: state.players.map((player) => ({ seat: player.seat, alive: player.alive })),
      query: {} as QueryContext,
      storyteller: {} as StorytellerDecider,
      random: {} as RandomSource,
      choose: {} as ChooseContext,
      state: {},
      night,
      learn: async () => {},
      kill: async () => {
        throw new Error('kill is not wired in the night test kit');
      },
      protect: async () => {},
      nightNumber,
    };
    return context;
  };

  return { state, registry, requests, buildContext };
}
