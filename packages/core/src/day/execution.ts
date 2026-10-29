import type { AbilityRef } from '../death/death-intent.js';
import type { DeathOutcome } from '../death/death-outcome.js';
import type { DeathResolver } from '../death/death-resolver.js';
import { findPlayer } from '../domain/game-state.js';
import type { GameState } from '../domain/game-state.js';
import { appendLogEntry } from '../log/game-log.js';
import type { DayBus } from './day-bus.js';

/** 待处决座位在状态里找不到人时抛出。 */
export class ExecutionError extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'ExecutionError';
  }
}

export interface ExecutionDeps {
  readonly bus: DayBus;
  /** 处决走死亡结算管道，阻止与仲裁照走五阶段（Architecture.md §5）。 */
  readonly deathResolver: DeathResolver;
}

/** 一次处决结算的结果。 */
export interface ExecutionSettlement {
  /** 被处决的座位；处决 ≠ 必然死亡，这个座位可能活下来。 */
  readonly seat: number;
  /** 被处决者最终是否真的死了（不含连锁带走的其他人）。 */
  readonly died: boolean;
  /** 死亡管道的完整结果，含阻止者与连锁。 */
  readonly outcome: DeathOutcome;
}

/**
 * 夜里下单的能力来源标签。处决是引擎直接下刀，`sourceSeat` 为 null ——
 * 死亡不归因到任何玩家（Architecture.md §6）。
 */
const EXECUTION_SOURCE = 'day:execution' as AbilityRef;

/**
 * 结算今天挂着的待处决项（Architecture.md §5 / DemandDesign/05 §6）。
 *
 * 通过计票的提名只记一个座位；真正处决在这里发生：向死亡结算管道提交
 * `kill(target, { tags: ['execution'] })`，和平主义者一类阻止由管道的
 * 五阶段照常处理 —— 所以"处决 ≠ 必然死亡"。死亡管道先跑完，再 emit
 * `execution`（圣徒等角色的 `onDeath` / `onExecution` 此时都能读到已提交
 * 的死亡），最后为每一个真正死掉的人补一条公开的 `deathAnnounced` 条目。
 *
 * 没有待处决项时返回 null，不 emit、不落条目 —— "今日无人被处决"的公告
 * 归宿主命令层（它才知道白天要结束了）。
 */
export async function settleExecution(
  state: GameState,
  deps: ExecutionDeps,
): Promise<ExecutionSettlement | null> {
  const seat = state.dayState.pendingExecution;
  if (seat === null) {
    return null;
  }

  const target = findPlayer(state, seat);
  if (!target) {
    throw new ExecutionError(`no player occupies seat ${seat}`);
  }

  const outcome = await deps.deathResolver.submit({
    target: { seat: target.seat, alive: target.alive },
    source: EXECUTION_SOURCE,
    sourceSeat: null,
    tags: ['execution'],
  });

  state.dayState.pendingExecution = null;

  const after = findPlayer(state, seat);
  if (!after) {
    throw new ExecutionError(`no player occupies seat ${seat}`);
  }
  await deps.bus.emit({
    type: 'execution',
    player: { seat: after.seat, alive: after.alive },
  });

  for (const death of outcome.actuallyDied) {
    appendLogEntry(state, {
      source: { actor: 'engine' },
      visibility: { scope: 'public' },
      type: 'deathAnnounced',
      data: { seat: death.seat },
    });
  }

  return {
    seat,
    died: outcome.actuallyDied.some((death) => death.seat === seat),
    outcome,
  };
}
