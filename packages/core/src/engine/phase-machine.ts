import type { DayState, GameState } from '../domain/game-state.js';
import type { Phase } from '../domain/phase.js';

/**
 * 说书人命令能推动的两种昼夜迁移（Architecture.md §9-2）。
 *
 * 到达白天只能从夜晚来，到达夜晚只能从白天来；同向重复迁移是错误，
 * 不是幂等操作 —— 白天序号只在这里加一。
 */
export type PhaseTransition = 'enterDay' | 'enterNight';

/** 一次迁移完成后的昼夜位置。 */
export interface PhaseSnapshot {
  readonly phase: Phase;
  readonly dayNumber: number;
}

/** 迁移不合法或阶段不变量被破坏时抛出；房间层当命令错误报出去。 */
export class PhaseTransitionError extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'PhaseTransitionError';
  }
}

/**
 * 校验 `phase` 与 `dayNumber` 拼出的是一个真实存在的位置。
 *
 * 游戏从第 0 天夜晚开局，所以夜晚的天数下限是 0；白天只会在至少一个
 * 夜晚之后到来，下限是 1。`nightNumber = dayNumber + 1` 不落字段，
 * 由夜晚管线在开跑时现算（`night/night-pipeline.ts`）。
 */
export function assertPhaseInvariants(state: GameState): void {
  if (state.phase === 'night' && state.dayNumber < 0) {
    throw new PhaseTransitionError(
      `night dayNumber must be >= 0, got ${state.dayNumber}`,
    );
  }
  if (state.phase === 'day' && state.dayNumber < 1) {
    throw new PhaseTransitionError(
      `day dayNumber must be >= 1, got ${state.dayNumber}`,
    );
  }
}

/** 校验"下一次进入白天"合法：当前在夜晚，且对局尚未结束。 */
export function assertCanEnterDay(state: GameState): void {
  assertPhaseInvariants(state);
  assertRunning(state);
  if (state.phase !== 'night') {
    throw new PhaseTransitionError(
      `cannot enter day from day ${state.dayNumber}: already in daytime`,
    );
  }
}

/**
 * 校验"下一次进入夜晚"合法：当前在白天、对局尚未结束，且今天的白天
 * 已经收尾（处决结算与 `onDusk` 都跑完）。
 *
 * `pendingExecution` 只在提名通过时挂上，由 `settleExecution` 或提名现场
 * 处决（贞洁者）清空；`dayEnded` 只由 `endDay` 在 `dusk` 检查点之后置位。
 * 因此它俩任一不满足，都说明"处决结算 → `onDusk` → 进入夜晚"这条顺序被
 * 跳过了（Architecture.md §5 / §9-2）。`executedToday` 不参与这里：
 * 处决只关闭提名，白天何时收尾仍由说书人决定。
 */
export function assertCanEnterNight(state: GameState): void {
  assertPhaseInvariants(state);
  assertRunning(state);
  if (state.phase !== 'day') {
    throw new PhaseTransitionError(
      `cannot enter night from night ${state.dayNumber}: already in nighttime`,
    );
  }
  if (state.dayState.pendingExecution !== null) {
    throw new PhaseTransitionError(
      `cannot enter night: seat ${state.dayState.pendingExecution} is still pending execution`,
    );
  }
  if (!state.dayState.dayEnded) {
    throw new PhaseTransitionError(
      'cannot enter night: the day has not ended (dispatch endDay first)',
    );
  }
}

/**
 * 夜晚 → 白天：天数加一，白天的进度从空开始。
 *
 * 迁移本身不跑夜晚结算、不判胜负、不分发 `onDawn`，也不落日志 —— 那些
 * 是 game-loop 在调用它前后做的事（Architecture.md §9-2）；这里只保证
 * 位置合法并维护状态。
 */
export function enterDayPhase(state: GameState): PhaseSnapshot {
  assertCanEnterDay(state);
  state.phase = 'day';
  state.dayNumber += 1;
  state.dayState = emptyDayState();
  return snapshot(state);
}

/**
 * 白天 → 夜晚：夜晚沿用当天的天数（第 1 天的夜晚仍是第 1 天）。
 *
 * 同样只做位置迁移：处决结算、`onDusk`、胜负检查与公开条目都归 game-loop。
 * 调用前 `assertCanEnterNight` 已保证白天已收尾（无待处决项、`dayEnded`）；
 * 白天进度在这里清空，与 `GameState.dayState`"夜晚时是空的"保持一致。
 */
export function enterNightPhase(state: GameState): PhaseSnapshot {
  assertCanEnterNight(state);
  state.phase = 'night';
  state.dayState = emptyDayState();
  return snapshot(state);
}

/** 按迁移名分派到 `enterDayPhase` / `enterNightPhase`。 */
export function transitionPhase(
  state: GameState,
  transition: PhaseTransition,
): PhaseSnapshot {
  switch (transition) {
    case 'enterDay':
      return enterDayPhase(state);
    case 'enterNight':
      return enterNightPhase(state);
  }
}

function assertRunning(state: GameState): void {
  if (state.status === 'ended') {
    throw new PhaseTransitionError('cannot change phase after the game has ended');
  }
}

function emptyDayState(): DayState {
  return { nominations: [], pendingExecution: null, executedToday: false, dayEnded: false };
}

function snapshot(state: GameState): PhaseSnapshot {
  return { phase: state.phase, dayNumber: state.dayNumber };
}
