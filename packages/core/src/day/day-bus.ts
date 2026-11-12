import { alivePlayers } from '../domain/game-state.js';
import type { GameState } from '../domain/game-state.js';
import type { Player } from '../domain/player.js';
import { hasAnyMalady } from '../domain/status.js';
import { appendLogEntry } from '../log/game-log.js';
import type { LogEntryInput } from '../log/game-log.js';
import type {
  DawnEvent,
  DuskEvent,
  ExecutionEvent,
  NominationEvent,
  PublicClaimEvent,
  VoteDraft,
  VoteResultEvent,
} from '../plugin/hooks.js';
import type { PlayerRef } from '../perception/player-ref.js';
import type { PluginContext } from '../plugin/plugin-context.js';
import type { CharacterRegistry } from '../plugin/plugin-registry.js';
import { applyStatusModifiers } from '../status/apply-status-modifiers.js';

/**
 * 白天事件总线上跑的事件（Architecture.md §5）。
 *
 * 提名、处决、公开声明与计票结果都是白天里发生的事实，由投票 /
 * 处决 / 公开声明模块在事实落定后 emit；`dawn` / `dusk` 是昼夜切换 ——
 * 宿主在夜晚结算完、进入白天时 emit `dawn`，在处决结算完、入夜前 emit
 * `dusk`，与白天事件走同一条分发机制。载荷沿用插件钩子（hooks.ts）里的
 * 事件形状 —— 钩子是"插件能响应什么"的唯一清单，这里不另造一套；
 * `DawnEvent` / `DuskEvent` 现在是空壳，真有角色要用再加字段。
 */
export type DayEvent =
  | ({ readonly type: 'nomination' } & NominationEvent)
  | ({ readonly type: 'execution' } & ExecutionEvent)
  | ({ readonly type: 'publicClaim' } & PublicClaimEvent)
  | ({ readonly type: 'voteResult' } & VoteResultEvent)
  | ({ readonly type: 'dawn' } & DawnEvent)
  | ({ readonly type: 'dusk' } & DuskEvent);

export interface DayBusDeps {
  readonly registry: CharacterRegistry;
  /**
   * 为一名玩家建出完整的 `PluginContext` —— 引擎接缝，与夜晚的
   * `NightContextBuilder`、死亡结算的 `DeathResolverDeps.buildContext` 同型。
   * 上下文按拥有者当下的角色分（插件状态按座位一份、换角沿用，Architecture.md
   * §11-2）。只负责拼装；状态修饰层（Architecture.md §7）由总线在把上下文交给
   * 钩子之前统一套上，构建器不必也不应自己包装，免得套两层。
   */
  readonly buildContext: (player: Player) => PluginContext | Promise<PluginContext>;
}

/**
 * 一次分发的结论。目前只有提名能产生中断：`onNomination` 返回
 * `immediateExecution` 时，宿主据此跳过投票、走标准处决结算并关闭当日
 * 提名；白天仍由说书人的 `endDay` 收尾（`onDusk` / `dusk` 检查点不在
 * 提名命令里跑）。
 */
export interface DayEmitResult {
  readonly immediateExecution: PlayerRef | null;
}

const CONTINUE: DayEmitResult = { immediateExecution: null };

export interface DayBus {
  /**
   * 分发一个白天事件。
   *
   * 受众是分发开始那一刻还活着的玩家，按座位序逐个询问：角色查得到、且
   * 声明了与事件匹配的钩子，才为它建上下文并调用。受众取快照、记录活读
   * —— 被前面的钩子带走的成员照常收到事件（他响应的事发生时他还在场，
   * 与死亡管道阶段 4 同一条受众规则），上下文照实读出 `alive: false`。
   * 这条规则对 `dawn` / `dusk` 一视同仁："只对活着的角色分发"按分发开始
   * 那一刻计。
   *
   * 公开事件（`dawn` / `dusk` 除外）在分发前先落一条公开日志条目（见
   * `logEntryFor`）；
   * `dawn` / `dusk` 不落。钩子按座位序串行 `await`，抛错原样上抛、后面的
   * 成员不再被询问 —— 与夜晚管线同一约定，房间层当命令错误报出去。
   *
   * `onNomination` 返回 `immediateExecution` 是唯一的中断：提名现场被
   * 能力打断，总线立即停止分发（后续成员不再收到这次提名），把目标座位
   * 交给宿主。拥有者醉/毒时请求被丢弃，按普通提名继续。其他事件永远返回
   * `CONTINUE`。
   *
   * 总线只分发、不裁断：提名是否合法、处决要不要走死亡结算，都归宿主
   * 命令层 —— 它把事实落定、把事件 emit 过来，总线忠实转发。
   */
  emit(event: DayEvent): Promise<DayEmitResult>;

  /**
   * 计票结算：按座位序询问所有声明了 `passive.voteSettlement` 的存活角色，
   * 插件直接改写 `draft.ballots` 里每张票的 `votes`；任意一人返回 true 即
   * 整项提名无效。拥有者醉/毒时直接跳过、不建上下文（与
   * `passive.deathImmunity` 同一条静默判词规则）。询问过程不落日志、不改
   * `dayState` —— 由调用方按结算后的票数算门槛并把结论写进 `voteResult`。
   */
  settleVotes(draft: VoteDraft): Promise<boolean>;
}

/**
 * 造一个白天事件总线，一局一个。
 *
 * 订阅表就是角色注册表：没有独立的订阅 API —— 分发时按成员当前角色现场
 * 查表，插件在 `hooks.onNomination` 等钩子里声明即视为订阅。这也是
 * Architecture.md §5"注册时会被自动挂到总线上"的落地形状。总线内部不存
 * 任何一晚独有的状态，受众每次分发现读，跨整个白天复用同一个实例。
 */
export function createDayBus(state: GameState, deps: DayBusDeps): DayBus {
  const emit = async (event: DayEvent): Promise<DayEmitResult> => {
    const entry = logEntryFor(event);
    if (entry) {
      appendLogEntry(state, entry);
    }

    // 受众在循环开始时一次取齐（alivePlayers 返回新数组）：分发中途的
    // 生死变化不再改变这次的受众。
    for (const player of alivePlayers(state)) {
      const hooks = deps.registry.get(player.role)?.hooks;
      if (!hooks) {
        continue;
      }
      // 每种事件各一个分支：先确认钩子存在再建上下文（构建是引擎接缝，
      // 不为用不上的成员白跑），事件在分支里已按判别符收窄。
      switch (event.type) {
        case 'nomination': {
          if (!hooks.onNomination) break;
          const response = await hooks.onNomination(
            applyStatusModifiers(await deps.buildContext(player), player),
            event,
          );
          // 静默能力：醉/毒拥有者的请求不生效，但"首次已发生"的记账
          // 由插件自己完成（贞洁者仍然 spend）。其余成员的钩子照常分发。
          if (response?.immediateExecution && !hasAnyMalady(player)) {
            // 提名被能力当场打断：后面的成员不再收到这次提名，宿主接管
            // 处决结算与白天收尾。
            return { immediateExecution: response.immediateExecution };
          }
          break;
        }
        case 'execution': {
          if (!hooks.onExecution) break;
          await hooks.onExecution(
            applyStatusModifiers(await deps.buildContext(player), player),
            event,
          );
          break;
        }
        case 'voteResult': {
          if (!hooks.onVoteResult) break;
          await hooks.onVoteResult(
            applyStatusModifiers(await deps.buildContext(player), player),
            event,
          );
          break;
        }
        case 'publicClaim': {
          if (!hooks.onPublicClaim) break;
          await hooks.onPublicClaim(
            applyStatusModifiers(await deps.buildContext(player), player),
            event,
          );
          break;
        }
        case 'dawn': {
          if (!hooks.onDawn) break;
          await hooks.onDawn(
            applyStatusModifiers(await deps.buildContext(player), player),
            event,
          );
          break;
        }
        case 'dusk': {
          if (!hooks.onDusk) break;
          await hooks.onDusk(
            applyStatusModifiers(await deps.buildContext(player), player),
            event,
          );
          break;
        }
      }
    }

    return CONTINUE;
  };

  const settleVotes = async (draft: VoteDraft): Promise<boolean> => {
    let invalidated = false;
    for (const player of alivePlayers(state)) {
      const rule = deps.registry.get(player.role)?.hooks.passive?.voteSettlement;
      if (!rule) {
        continue;
      }
      // 静默判词：醉/毒拥有者不询问、不建上下文，按规则直接不生效。
      if (hasAnyMalady(player)) {
        continue;
      }
      const ctx = applyStatusModifiers(await deps.buildContext(player), player);
      if (await rule(ctx, draft)) {
        invalidated = true;
      }
    }
    return invalidated;
  };

  return { emit, settleVotes };
}

/**
 * 公开事件各自落一条 public 条目（Logging.md §2.3 的记录点随白天总线
 * 落地）：载荷只装座位号与声明原文 —— 公开条目的写侧纪律，角色 / 阵营与
 * 登记裁定不进条目。条目在分发**前**追加：事件本身先发生，各钩子在响应里
 * 写的条目按时间序排在它后面。
 *
 * `voteResult` 由投票模块在计票完成时 emit；逐票条目由 `voting.ts` 在指针
 * 定格时直接落账（没有逐票插件钩子），公开口径沿用 Architecture.md §5。
 * `dawn` / `dusk` 不落条目：昼夜切换的公开条目是阶段状态机（game-loop）的
 * 记录点 —— 它才知道确切的切换时刻，入夜 / 天亮的 day / phase 戳才盖得对。
 */
function logEntryFor(event: DayEvent): LogEntryInput | undefined {
  switch (event.type) {
    case 'nomination':
      return {
        source: { actor: 'engine' },
        visibility: { scope: 'public' },
        type: 'nomination',
        data: { nominator: event.nominator.seat, nominee: event.nominee.seat },
      };
    case 'execution':
      return {
        source: { actor: 'engine' },
        visibility: { scope: 'public' },
        type: 'execution',
        data: { seat: event.player.seat },
      };
    case 'voteResult':
      return {
        source: { actor: 'engine' },
        visibility: { scope: 'public' },
        type: 'voteResult',
        data: {
          nominee: event.nominee.seat,
          votes: event.votes,
          result: event.result,
          tied: event.tied,
          invalidated: event.invalidated,
          adjustments: event.ballots
            .filter((ballot) => ballot.votes !== 1)
            .map((ballot) => ({ voter: ballot.voter.seat, votes: ballot.votes })),
        },
      };
    case 'publicClaim':
      return {
        source: { actor: 'engine' },
        visibility: { scope: 'public' },
        type: 'publicClaim',
        data: { seat: event.player.seat, claim: event.claim },
      };
    case 'dawn':
    case 'dusk':
      return undefined;
  }
}
