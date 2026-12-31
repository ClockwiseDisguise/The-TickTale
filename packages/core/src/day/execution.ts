import type { AbilityRef } from '../death/death-intent.js';
import type { DeathOutcome } from '../death/death-outcome.js';
import type { DeathResolver } from '../death/death-resolver.js';
import { findPlayer } from '../domain/game-state.js';
import { isAliveForRules } from '../domain/player.js';
import type { DayDelivery, GameState } from '../domain/game-state.js';
import type { ExecutionEvent, GameVerdict } from '../plugin/hooks.js';
import { STORYTELLER_SEAT } from '../plugin/granted-ability.js';
import type { CharacterDayAbilities } from './ability-types.js';
import { recordGameEvent } from '../journal/index.js';
import type { DayBus } from './day-bus.js';

/** 待处决座位在状态里找不到人时抛出。 */
export class ExecutionError extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'ExecutionError';
  }
}

export interface ExecutionDeps {
  readonly storytellerExecution?: CharacterDayAbilities['storytellerExecution'];
  /** An immediately announced night execution reveals only its own target. */
  readonly announceAtNight?: boolean;
  readonly progress?: PendingExecution;
  readonly registry?: import('../plugin/plugin-registry.js').CharacterRegistry;
  readonly bus: DayBus;
  /** 处决走死亡结算管道，阻止与仲裁照走五阶段（Architecture.md §5）。 */
  readonly deathResolver: DeathResolver;
}

/** An approved execution whose ballot has already been committed. */
export interface PendingExecution {
  actualSeat?: number;
  readonly seat: number;
  readonly before: DayDelivery;
  readonly after: DayDelivery;
  beforeDeath?: DayDelivery;
  resolution?: { revealed?: number[]; outcome: DeathOutcome; identity?: ExecutionEvent['deceasedIdentity'] };
  failedInsideDeath?: boolean;
  finished?: boolean;
}

/** 一次处决结算的结果。 */
export interface ExecutionSettlement {
  /** 说书人没有玩家角色或死亡事件，处决直接产生一个独立的胜因。 */
  readonly verdict?: GameVerdict;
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
 * 五阶段照常处理 —— 所以"处决 ≠ 必然死亡"。处决一旦提交就置
 * `executedToday`：无论被处决者最终是否死亡，今天的提名都到此为止；
 * 白天何时收尾仍由说书人的 `endDay` 决定。死亡管道先跑完，再 emit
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
  if (state.dayState.acceptedNomination?.completion?.execution) {
    throw new ExecutionError('Resume the approved execution with its original vote token before closing the day');
  }
  const seat = state.dayState.pendingExecution;
  if (seat === null) {
    return null;
  }

  const nomination = [...state.dayState.nominations].reverse().find(record => record.nominee === seat && record.result === 'passed');
  const settlement = await executeSeat(state, seat, deps, nomination?.nominator || undefined);
  state.dayState.pendingExecution = null;
  return settlement;
}

/**
 * 结算一次指定座位的处决，不读写 `pendingExecution`。
 *
 * 贞洁者一类"提名现场立即处决"的能力没有经过计票，拿不到待处决项；
 * 宿主直接调这里，走的仍是同一条标准处决流程（死亡管道 → `execution`
 * 事件 → 公开死亡公告）。处决一旦发生，今天的提名即关闭；白天由说书人
 * 手动 `endDay` 收尾。
 */
export async function executeSeat(
  state: GameState,
  seat: number,
  deps: ExecutionDeps,
  nominatorSeat?: number,
): Promise<ExecutionSettlement> {
  if (seat === STORYTELLER_SEAT && deps.storytellerExecution && state.phase === 'day') {
    const verdict = deps.storytellerExecution(state.players);
    if (!deps.progress?.finished) {
      state.dayState.executedToday = true;
      recordGameEvent(state, { audience: { kind: 'public' }, event: { type: 'execution.resolved', seat, died: false } });
      if (deps.progress) deps.progress.finished = true;
    }
    return { seat, died: false, outcome: { actuallyDied: [], preventedBy: [], chainTriggered: [] }, verdict };
  }
  const proposed = findPlayer(state, seat);
  if (!proposed) {
    throw new ExecutionError(`no player occupies seat ${seat}`);
  }

  const progress = deps.progress;
  seat = progress?.actualSeat ?? (await deps.bus.replaceExecution?.({ seat, alive: proposed.alive }))?.seat ?? seat;
  if (progress) progress.actualSeat = seat;
  const target = findPlayer(state, seat);
  if (!target) throw new ExecutionError('invalid substitute execution target');
  if (progress?.failedInsideDeath) {
    throw new ExecutionError('The death resolver stopped mid-execution; the retained target requires host recovery');
  }
  let resolution = progress?.resolution;
  if (!resolution) {
    await deps.bus.emit({
      type: 'executionCommitted',
      player: {seat: target.seat, alive: target.alive},
      ...(nominatorSeat === undefined ? {} : {nominator: {seat: nominatorSeat, alive: findPlayer(state, nominatorSeat)?.alive ?? false}}),
    }, undefined, progress?.before);
    const team = deps.registry?.get(target.role)?.team;
    let identity = team ? { role: target.role, team, alignment: target.alignment } : undefined;
    const beforeDeath = await deps.bus.emit({type: 'beforeExecutionDeath', player: {seat: target.seat, alive: target.alive},
      ...(nominatorSeat === undefined ? {} : {nominator: {seat: nominatorSeat, alive: findPlayer(state, nominatorSeat)?.alive ?? false}})},
      undefined, progress ? (progress.beforeDeath ??= {delivered: []}) : undefined);
    const concealed = state.players.filter(player => player.registeredAlive);
    const outcome: DeathOutcome = beforeDeath.preventDeath ? {actuallyDied: [], preventedBy: [], chainTriggered: []} : await deps.deathResolver.submit({
      ...(deps.registry ? {onDeathCommitted: (committed: NonNullable<typeof identity>) => { identity = committed; }} : {}),
      ...(nominatorSeat === undefined ? {} : {executionNominator: {seat: nominatorSeat, alive: findPlayer(state, nominatorSeat)?.alive ?? false}}),
      target: { seat: target.seat, alive: target.alive },
      source: EXECUTION_SOURCE,
      sourceSeat: null,
      tags: ['execution'],
    }).catch(error => {
      // Nested death reactions have their own side effects and no transaction receipt.
      // Keep the confirmed target, and prevent replaying an ambiguous death chain.
      if (progress) progress.failedInsideDeath = true;
      throw error;
    });
    const revealed = concealed.filter(player => !player.alive && !player.registeredAlive).map(player => player.seat);
    resolution = {outcome, ...(revealed.length ? {revealed} : {}), ...(identity ? {identity} : {})};
    if (progress) {
      const chainTriggered = outcome.chainTriggered.map(({onDeathCommitted, replaceLethal, beforeLethal, ...intent}) => intent);
      progress.resolution = {...resolution, outcome: {...outcome, chainTriggered}};
    }
  }
  const {outcome, identity} = resolution;
  const died = resolution.revealed?.includes(seat) || (outcome.actuallyDied.some(death => death.seat === seat) && !target.registeredAlive);
  // 处决已经发生：即使被处决者活下来，今天也不再接受提名。
  if (state.phase === 'day') state.dayState.executedToday = true;

  const after = findPlayer(state, seat);
  if (!after) {
    throw new ExecutionError(`no player occupies seat ${seat}`);
  }
  if (!progress?.finished) {
    await deps.bus.emit({
      type: 'execution',
      died,
      ...(identity && died ? {deceasedIdentity: identity} : {}),
      player: { seat: after.seat, alive: after.alive },
      ...(nominatorSeat === undefined ? {} : {nominator: {seat: nominatorSeat, alive: findPlayer(state, nominatorSeat)?.alive ?? false}}),
    }, {executionDied: died, executionPrivate: state.phase === 'night' && !deps.announceAtNight}, progress?.after);

    const announced = [...outcome.actuallyDied, ...(resolution.revealed ?? []).map(seat=>({seat}))];
    for (const death of state.phase === 'day' ? announced : deps.announceAtNight && died ? [{ seat }] : []) {
      if (isAliveForRules(findPlayer(state,death.seat)!)) continue;
      recordGameEvent(state, { audience: {kind:'public'}, event: {type:'life.announced',seat:death.seat,alive:false,atDawn:false} });
    }
    if (progress) progress.finished = true;
  }

  return {seat, died, outcome};
}
