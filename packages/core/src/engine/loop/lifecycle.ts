import { isAliveForRules } from '../../domain/player.js';
import { publiclyAliveSeats } from '../../day/public-life.js';
import { recordGameEvent, revealJournal } from '../../journal/index.js';
import { runNight } from '../../night/night-pipeline.js';
import { createNightScheduler } from '../../night/night-scheduler.js';
import type { GameVerdict, WinCheckTrigger } from '../../plugin/hooks.js';
import { baseWinVerdict, evaluateWinCondition } from '../../rules/win-condition.js';
import type { GameLoop, GameLoopDeps } from '../game-loop.js';
import { assertPhaseInvariants } from '../phase-machine.js';

/**
 * 主循环自身的守卫错误，例如对已结束的对局下命令、玩家命令不在白天、
 * 座位不存在或首夜入口的位置不对。
 *
 * 循环不包下游的错误：昼夜迁移的方向与不变量仍由 `phase-machine.ts` 抛
 * `PhaseTransitionError`，`day/` / `death/` 模块与插件的错误原样上抛 ——
 * 与白天总线、夜晚管线同一约定（房间层统一按命令错误处理），也避免丢掉
 * 错误身份。命令层的同类校验仍由 `engine/command.ts` 在前面做，这里守的是
 * 循环被直接调用（重放、测试、宿主接线）时的边界。
 */
export class GameLoopError extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'GameLoopError';
  }
}

/** 一次胜负检查的结果。`deferred` 为真时 `verdict` 必为 null（主谋推迟）。 */
export interface WinCheckpoint {
  readonly trigger: WinCheckTrigger;
  readonly deferred: boolean;
  readonly verdict: GameVerdict | null;
}

/**
 * 一次主循环操作跑完后的结果。
 *
 * `ended` / `verdict` 是权威状态的镜像，方便 `dispatch()` 直接组装
 * `CommandResult`；`checkpoints` 按执行顺序记下本次跑过的检查点 ——
 * `endDay` 最多跑 `execution` 与 `dusk` 两个，`enterNight` 不再跑检查点。
 */
export interface GameLoopResult {
  readonly ended: boolean;
  readonly verdict: GameVerdict | null;
  readonly checkpoints: readonly WinCheckpoint[];
}

export function createLoopLifecycle(deps: Pick<GameLoopDeps, 'state' | 'registry' | 'gateway' | 'contexts'>) {
  const { state, registry, gateway, contexts } = deps;

  const result = (checkpoints: readonly WinCheckpoint[] = []): GameLoopResult => ({
    ended: state.status === 'ended',
    verdict: state.verdict,
    checkpoints: [...checkpoints],
  });

  const assertRunning = (operation: string): void => {
    if (state.status === 'ended') {
      throw new GameLoopError(`cannot ${operation} after the game has ended`);
    }
  };

  const assertRunningDay = (operation: string): void => {
    assertRunning(operation);
    assertPhaseInvariants(state);
    if (state.phase !== 'day') {
      throw new GameLoopError(
        `${operation} can only run during daytime, got ${state.phase} ${state.dayNumber}`,
      );
    }
  };

  // Completed commands and individual deliveries must survive retries and replay.
  function completedIntent(key: string, signature: string): boolean {
    const previous = state.ruleState?.[key];
    if (previous !== undefined && previous !== signature) throw new GameLoopError('intentId already used for different content');
    return previous === signature;
  }
  function completeIntent(key: string, signature: string): void {
    state.ruleState ??= {};
    state.ruleState[key] = signature;
  }

  const checkpoint = async (trigger: WinCheckTrigger, base?: GameVerdict): Promise<WinCheckpoint> => {
    const outcome = await evaluateWinCondition(
      state,
      {
        registry,
        buildContext: contexts.buildContext,
        ...(contexts.buildGrantedContext ? { buildGrantedContext: contexts.buildGrantedContext } : {}),
      },
      { trigger, base: base ?? baseWinVerdict(state, registry) },
    );
    if (outcome.verdict) {
      finish(outcome.verdict);
    }
    return { trigger, deferred: outcome.deferred, verdict: outcome.verdict };
  };

  /** A terminal dawn must still publish outstanding life changes before revealing the journal. */
  const finish = (verdict: GameVerdict): void => {
    if (state.status === 'ended') return;
    state.status = 'ended';
    state.verdict = verdict;
    announcePublicLifecycle();
    recordGameEvent(state, {
      audience: { kind: 'public' }, event: { type: 'game.ended', winner: verdict.winner, reason: verdict.reason },
    });
    revealJournal(state.journal);
    gateway.close();
  };

  const forceEnd = (verdict: GameVerdict): GameLoopResult => {
    assertRunning('forceEnd');
    finish(verdict);
    return result();
  };

  /** Reconstruct the public life markers, then publish only changes in seat order. */
  function announcePublicLifecycle(atDawn = false): void {
    const publiclyAlive = publiclyAliveSeats(state);

    for (const player of state.players) {
      const alive = isAliveForRules(player);
      if (alive === publiclyAlive.has(player.seat)) continue;
      recordGameEvent(state, {
        audience: { kind: 'public' }, event: { type: 'life.announced', atDawn, seat: player.seat, alive },
      });
    }
  }

  return {
    result, assertRunning, assertRunningDay, completedIntent, completeIntent,
    checkpoint, announcePublicLifecycle, forceEnd,
    checkWin: async () => {
      if (state.status === 'ended') return true;
      return (await checkpoint('death')).verdict !== null;
    },
  };
}

export type LoopLifecycle = ReturnType<typeof createLoopLifecycle>;

/** 仅由夜间管线在两次行动之间处理已受理的裁定与入座预约。 */
export function createNightCycle(
  deps: Pick<GameLoopDeps, 'state' | 'registry' | 'contexts' | 'onNightProgress' | 'onNightScheduler' | 'onNightBoundary'>,
  judgeMadness: GameLoop['judgeMadness'],
) {
  const { state, registry, contexts, onNightScheduler } = deps;
  let nightOpen = false;
  let nightJudgment: { run: () => Promise<void>; reject: (reason: unknown) => void } | undefined;
  const run = async (): Promise<void> => {
    // 自己建调度器再交给管线：宿主要在夜晚期间拿它做换角补排。
    const scheduler = createNightScheduler(state, registry, deps.onNightProgress);
    onNightScheduler?.(scheduler);
    const scheduledSystems = new Set<string>();
    let previousRequestCount: number | undefined;
    const refreshSystems = () => {
      for (const system of registry.systemAbilities ?? []) {
        const view = contexts.systemView();
        const plans = system.plan(previousRequestCount === undefined ? view : {
          ...view, refresh: { currentOrder: scheduler.currentOrder, newRequests: view.requests.slice(previousRequestCount) },
        });
        for (const plan of plans) {
          const key = `${system.id}:${plan.key}:${plan.actorSeat}`;
          if (scheduledSystems.has(key)) continue;
          scheduledSystems.add(key);
          scheduler.insertSystem(system.id, plan, groupId => contexts.runSystemAction(system.id, plan, groupId));
        }
      }
      previousRequestCount = state.systemRequests?.length ?? 0;
    };
    try {
      await contexts.flushIdentities?.();
      refreshSystems();
      nightOpen = true;
      await runNight(state, {
        interrupt: () => nightJudgment?.run() ?? deps.onNightBoundary?.(),
        refreshSystems,
        registry,
        scheduler,
        buildContext: (request) =>
          registry.get(request.role)?.team === 'demon'
            ? contexts.buildNightContext(request, { tags: ['demon-ability'] })
            : contexts.buildNightContext(request),
      });
    } finally {
      nightOpen = false;
      nightJudgment?.reject(new GameLoopError('night closed before the pending judgment'));
      nightJudgment = undefined;
      if (!scheduler.closed) scheduler.close();
      onNightScheduler?.(null);
    }
  };

  const interruptMadness: GameLoop['interruptMadness'] = (target, evidence, intentId, speech, publish) => {
    if (!speech || !nightOpen || nightJudgment) throw new GameLoopError('night judgment unavailable');
    return new Promise<GameLoopResult>((resolve, reject) => {
      nightJudgment = {
        reject,
        run: async () => {
          try {
            const outcome = await judgeMadness(target, evidence, intentId, speech);
            await publish?.();
            resolve(outcome);
          } catch (error) {
            reject(error);
            throw error;
          } finally {
            nightJudgment = undefined;
          }
        },
      };
    });
  };

  return {
    run, interruptMadness,
    get canInterruptNight() { return nightOpen && !nightJudgment && state.status !== 'ended'; },
  };
}
