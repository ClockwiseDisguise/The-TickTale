import type { GameState } from '../src/domain/game-state.js';
import type { GameId } from '../src/domain/ids.js';
import { UNLIMITED_VOTES } from '../src/domain/player.js';
import type { Player } from '../src/domain/player.js';
import type { Phase } from '../src/domain/phase.js';
import type { NightContext } from '../src/night/night-context.js';
import type { NightContextBuilder, NightContextRequest } from '../src/night/night-pipeline.js';
import type { CharacterPlugin } from '../src/plugin/character-plugin.js';
import type { ChooseContext } from '../src/plugin/plugin-context.js';
import type { CharacterRegistry } from '../src/plugin/plugin-registry.js';
import type { QueryContext } from '../src/perception/query-context.js';
import type { RandomSource } from '../src/ports/random-source.js';
import type { Storyteller } from '../src/ports/storyteller.js';
import { createRevivalActions } from '../src/revival/revival-actions.js';

/**
 * 夜晚调度器和管线测试共用的夹具。
 * 这不算测试文件，因为 vitest 只管 `*.test.ts`。
 */

export function testPlayer(seat: number, overrides: Partial<Player> = {}): Player {
  return {
    seat,
    role: 'washerwoman',
    alignment: 'good',
    alive: true,
    votes: UNLIMITED_VOTES,
    status: { layers: [] },
    ...overrides,
  };
}

export function testState(
  phase: Phase,
  dayNumber: number,
  players: Player[] = [],
): GameState {
  return {
    gameId: 'game-1' as GameId,
    players,
    setup: { spectatorVisibility: 'public' },
    phase,
    dayNumber,
    status: 'running',
    verdict: null,
    dayState: { nominations: [], pendingExecution: null, executedToday: false, dayEnded: false },
    log: { entries: [], sealed: false },
  };
}

/** 注册表桩；夜晚运行时其实只用到 `get`。 */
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
  /** 构建器收到的每一个 `NightContextRequest`，按执行顺序记着。 */
  readonly requests: NightContextRequest[];
  /** 做出夜晚运行时交给动作的那个最小 `NightContext`。 */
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
    const revival = createRevivalActions(state, {
      onRevived: (seat) => night.awaken({ seat, alive: true }),
    });
    const context: NightContext = {
      self: { seat: owner.seat, alive: owner.alive, role, team: 'townsfolk', alignment: 'good' },
      players: state.players.map((player) => ({ seat: player.seat, alive: player.alive })),
      query: {} as QueryContext,
      storyteller: {} as Storyteller,
      random: {} as RandomSource,
      choose: {} as ChooseContext,
      state: {},
      setup: { choices: {} },
      night,
      tell: async () => {},
      learn: async () => {},
      log: async () => {},
      kill: async () => {
        throw new Error('kill is not wired in the night test kit');
      },
      revive: revival.revive,
      changeRole: async () => {},
      applyMalady: async () => {
        throw new Error('applyMalady is not wired in the night test kit');
      },
      releaseMalady: async () => {},
      purify: async () => {},
      nightNumber,
    };
    return context;
  };

  return { state, registry, requests, buildContext };
}
