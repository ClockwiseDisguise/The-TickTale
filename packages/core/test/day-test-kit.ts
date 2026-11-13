import {createTestHost} from './production-test-host.js';
import type {PluginContext} from '../src/plugin/plugin-context.js';
import type { DeathResolver } from '../src/death/death-resolver.js';
import { createDayBus } from '../src/day/day-bus.js';
import type { DayBus } from '../src/day/day-bus.js';
import type { GameState } from '../src/domain/game-state.js';
import type { Player } from '../src/domain/player.js';
import type { CharacterPlugin } from '../src/plugin/character-plugin.js';
import type { PluginState } from '../src/plugin/plugin-state.js';
import type { CharacterRegistry } from '../src/plugin/plugin-registry.js';
import { createDecisionGateway } from '../src/ports/decision-gateway.js';
import type { DecisionGateway, PendingDecision } from '../src/ports/decision-gateway.js';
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
  providedGateway?: DecisionGateway,
): DayTestKit {
  const registry = makeRegistry(plugins);
  const opened: PendingDecision[] = [];
  const gateway = providedGateway ?? createDecisionGateway({onOpened: decision => opened.push(decision)});
  const host = createTestHost(state, registry, gateway);
  const buildContext = host.factory.buildContext;
  return {
    state, registry, gateway, opened, buildContext,
    deathResolver: host.deathResolver,
    pluginStates: host.pluginStates,
    bus: createDayBus(state, {registry, buildContext}),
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
