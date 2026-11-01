import type { AbilityRef } from '../src/death/death-intent.js';
import type { DeathResolver } from '../src/death/death-resolver.js';
import { createDeathResolver } from '../src/death/death-resolver.js';
import { createDayBus } from '../src/day/day-bus.js';
import type { DayBus } from '../src/day/day-bus.js';
import type { GameState } from '../src/domain/game-state.js';
import type { Player } from '../src/domain/player.js';
import type { NightControl } from '../src/night/night-control.js';
import type { QueryContext } from '../src/perception/query-context.js';
import type { CharacterPlugin } from '../src/plugin/character-plugin.js';
import type { ChooseContext, PluginContext } from '../src/plugin/plugin-context.js';
import type { PluginState } from '../src/plugin/plugin-state.js';
import type { CharacterRegistry } from '../src/plugin/plugin-registry.js';
import { createDecisionGateway } from '../src/ports/decision-gateway.js';
import type { DecisionGateway, PendingDecision } from '../src/ports/decision-gateway.js';
import type { RandomSource } from '../src/ports/random-source.js';
import type { Storyteller } from '../src/ports/storyteller.js';
import { makeRegistry } from './night-test-kit.js';

/**
 * 白天模块（提名 / 投票 / 处决 / 公开声明）共用的夹具。
 *
 * 上下文构建器产出最小 `PluginContext`，`kill` 接到真的死亡结算管道 ——
 * 处决测试要看的就是"处决走五阶段"这件事。插件状态按座位一份，和引擎
 * 接线（Architecture.md §9）保持一致。
 */
export interface DayTestKit {
  readonly state: GameState;
  readonly registry: CharacterRegistry;
  readonly gateway: DecisionGateway;
  readonly deathResolver: DeathResolver;
  readonly bus: DayBus;
  /** 决策点按开立顺序的快照。 */
  readonly opened: PendingDecision[];
  /** 每个座位一份的插件私有状态。 */
  readonly pluginStates: ReadonlyMap<number, PluginState>;
  buildContext(player: Player): PluginContext;
}

export function makeDayKit(
  state: GameState,
  plugins: readonly CharacterPlugin[],
): DayTestKit {
  const registry = makeRegistry(plugins);
  const opened: PendingDecision[] = [];
  const gateway = createDecisionGateway({ onOpened: (decision) => opened.push(decision) });
  const pluginStates = new Map<number, PluginState>(
    state.players.map((player) => [player.seat, {}]),
  );

  // 死亡管道与 `ctx.kill` 互相引用，先占位再接线。
  let deathResolver: DeathResolver;

  const buildContext = (player: Player): PluginContext => {
    const current = state.players.find((present) => present.seat === player.seat);
    if (!current) {
      throw new Error(`no player occupies seat ${player.seat}`);
    }
    const pluginState = pluginStates.get(player.seat);
    if (!pluginState) {
      throw new Error(`no plugin state for seat ${player.seat}`);
    }

    return {
      self: {
        seat: current.seat,
        alive: current.alive,
        role: player.role,
        team: registry.get(player.role)?.team ?? 'townsfolk',
        alignment: current.alignment,
      },
      players: state.players.map((present) => ({
        seat: present.seat,
        alive: present.alive,
      })),
      query: {} as QueryContext,
      storyteller: {} as Storyteller,
      random: {} as RandomSource,
      choose: {} as ChooseContext,
      night: {} as NightControl,
      state: pluginState,
      setup: { choices: {} },
      tell: async () => {},
      learn: async () => {},
      log: async () => {},
      kill: async (target, options) =>
        deathResolver.submit({
          target,
          source: `test:${player.seat}` as AbilityRef,
          sourceSeat: options?.sourceSeat ?? player.seat,
          tags: options?.tags ?? [],
        }),
      revive: async () => {},
      changeRole: async () => {},
      applyMalady: async () => {
        throw new Error('applyMalady is not wired in the day test kit');
      },
      releaseMalady: async () => {},
      purify: async () => {},
    };
  };

  deathResolver = createDeathResolver(state, { registry, buildContext });

  return {
    state,
    registry,
    gateway,
    deathResolver,
    bus: createDayBus(state, { registry, buildContext }),
    opened,
    pluginStates,
    buildContext,
  };
}

/**
 * 等异步流程把投票决策点开出来。`nominate` 先 await 提名事件，投票决策点
 * 在下一个微任务里才开立；测试没有真时钟，用工位让出等它。
 */
export async function waitForDecisions(
  gateway: DecisionGateway,
  count: number,
): Promise<readonly PendingDecision[]> {
  for (let i = 0; i < 100; i += 1) {
    const pending = gateway.pending();
    if (pending.length >= count) {
      return pending;
    }
    await Promise.resolve();
  }
  throw new Error(`expected ${count} open decisions, got ${gateway.pending().length}`);
}
