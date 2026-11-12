import type { DeathOutcome } from '../death/death-outcome.js';
import { DeathPipelineError } from '../death/death-errors.js';
import type { Player } from '../domain/player.js';
import type { RoleId } from '../domain/role.js';
import { hasAnyMalady } from '../domain/status.js';
import type { Malady, MaladyLayer } from '../domain/status.js';
import type { NightControl } from '../night/night-control.js';
import type { PlayerRef } from '../perception/player-ref.js';
import type { QueryContext } from '../perception/query-context.js';
import type { KillOptions, LearnOptions, LearnQuery, PluginContext } from '../plugin/plugin-context.js';
import { RevivalError } from '../revival/revival-actions.js';
import { RoleChangeError } from '../rules/role-change.js';
import { fakeStatusSchema, validateFakeInfo } from '../storyteller/fake-info.js';
import { StatusQueryError } from './status-resolver.js';

/**
 * 状态修饰层（Architecture.md §7）：醉酒/中毒不是事件，是能力的"失真滤镜"。
 *
 * 唯一标准：拥有者带着醉/毒时，仍然以"自己清醒"的视角完成整条能力选择
 * （`choose` 原样透传），但能力不生效。凡是会改变对局状态、或会把信息告诉
 * 玩家的效果面，都在这里被替换或吞掉：
 *
 * - 信息出口换成说书人编的假信息：`learn` 的真信息只作参照，
 *   `generatePlausibleLie` 编回来的假话过 `validateFakeInfo` 门槛后才经真
 *   `learn` 送达；`query.status` 的应答链照常运转（登记层该说谎照旧说谎，
 *   包括查自己），其结果只作参照，最终答案换成说书人的假值（§8 第 5 条）。
 * - 改状态的效果静默失效：`kill` / `revive` / `changeRole` / `applyMalady` /
 *   `purify` 不碰状态、不开决策点（成功反馈机械可造，§8 已拍板），插件拿到
 *   与成功一致的反馈 —— `kill` 返回"目标已死亡"的 `DeathOutcome`，但目标在
 *   权威记录里已死时返回空 outcome（与死亡管道对已死者的空操作一致：所有
 *   角色都可能对死者开刀，不能凭空报一次死亡）；`revive` / `changeRole` /
 *   `purify` 正常 resolve；`applyMalady` 返回一个形状合法的假层
 *   （`applierSeat` 记自己、阵营快照记当下），但它不进任何人的层栈，之后
 *   拿它去 `releaseMalady` 时按引用相等自然幂等。查无此座的机械失败照旧
 *   上抛（`DeathPipelineError` / `RevivalError` / `RoleChangeError` /
 *   `StatusQueryError`），不在糊弄之列。
 * - 夜间遥控静默失效：`night.insert` / `suppress` / `awaken` 全部变成空
 *   操作 —— 给调度表增删补都是能力效果，不能因为能力醉着就让别人的行动
 *   被压掉或补回来。
 * - 不需要询问玩家的判词类能力不在上下文里，由宿主消费点直接判病：
 *   `passive.deathImmunity` 不被询问（茶艺师不保护、僧侣/旅店老板的保护
 *   也不生效），`hooks.onWillDeath` 不运行（镇长不代死），
 *   `hooks.onStatusQuery` 不运行、直接回真相（醉僵王不登记成活人）。
 *
 * 记账原样透传：`releaseMalady` 是层的时长与清理（拦掉它，醉着死掉的施加者
 * 就永远摘不掉自己的层），`log` 是行动记录 —— 玩家"以为自己做了"，日志记
 * 下的恰是行动者视角的事实。`perceive` / `truePerceive` / `trueStatus` /
 * `candidates` / `roles` 是插件内部计算的输入，`ctx.storyteller.decide` 是
 * 计算的输入不是对玩家的出口，`choose` 是玩家的选择本身；普通醉/毒不在
 * 这些通道上造假。
 *
 * 醉酒与中毒没有机制差别 —— 同一套滤镜，唯一区别是施加者阵营，对包装
 * 透明。包装是普通对象展开，不是 Proxy：上下文都是纯数据对象，展开更
 * 直白。`PluginContext` / `QueryContext` 的每个键都必须在文件底部归类，
 * 新增动词却没归类时编译期断言直接失败，"默认透传"的静默回归被堵住。
 *
 * 接线位置：core 在夜晚管线、白天总线、死亡触发与换角色入口把上下文交给
 * 动作/钩子之前统一套这一层；上下文构建器只管拼装，不再负责包装。
 */
export function applyStatusModifiers<C extends PluginContext>(ctx: C, owner: Player): C {
  if (!hasAnyMalady(owner)) {
    return ctx;
  }

  return {
    ...ctx,

    night: silentNightControl(),

    learn: async (info: LearnQuery, options?: LearnOptions) => {
      const fake = validateFakeInfo(
        await ctx.storyteller.generatePlausibleLie({ seat: owner.seat, truth: info, ...(options?.deception ? {deception:options.deception} : {}) }),
      );
      return ctx.learn(fake);
    },

    kill: async (target: PlayerRef, _options?: KillOptions): Promise<DeathOutcome> => {
      const seated = requireSeat(
        ctx,
        target.seat,
        (seat) => new DeathPipelineError(`no player occupies seat ${seat}`),
      );
      return seated.alive ? fakeSuccessfulKill(seated) : emptyDeathOutcome();
    },

    revive: async (target: PlayerRef): Promise<void> => {
      requireSeat(
        ctx,
        target.seat,
        (seat) => new RevivalError(`no player occupies seat ${seat}`),
      );
    },

    changeRole: async (target: PlayerRef, _role: RoleId): Promise<void> => {
      requireSeat(
        ctx,
        target.seat,
        (seat) => new RoleChangeError(`no player occupies seat ${seat}`),
      );
    },

    applyMalady: async (target: PlayerRef): Promise<MaladyLayer> => {
      requireSeat(
        ctx,
        target.seat,
        (seat) => new StatusQueryError(`no player occupies seat ${seat}`),
      );
      // 与真 `createMaladyActions` 同源：座位与阵营快照都取插件看到的 self。
      return { applierSeat: ctx.self.seat, applierAlignment: ctx.self.alignment };
    },

    purify: async (_target: PlayerRef, _malady?: Malady): Promise<void> => {},

    query: {
      ...ctx.query,
      status: async (target: PlayerRef) => {
        const reference = await ctx.query.status(target);
        return ctx.storyteller.decide({
          type: 'freeform',
          prompt: fakeStatusPrompt(owner.seat, target, reference),
          schema: fakeStatusSchema,
        });
      },
    },
  };
}

/**
 * 醉/毒拥有者拿到的夜晚遥控器：三种调度操作都是能力效果，一律静默成功。
 *
 * 真控制器会对"时段已过 / 表已封"抛错；这里不抛 —— 插件不该从遥控失败
 * 推断出自己病了，成功反馈机械可造（§8）。返回类型写死 `NightControl`，
 * 以后接口新增方法时这里会编译失败，提醒先归类。
 */
function silentNightControl(): NightControl {
  return {
    insert: () => {},
    suppress: () => {},
    awaken: () => {},
  };
}

/**
 * 假动词仍要保留真管道的机械失败：查无此座按各自动词的错误类型上抛。
 * 修饰层拿不到 `GameState`，用 `ctx.players` 的座位表校验——它包含所有
 * 入座玩家，死人也算——并顺带给出权威的 `alive`。
 *
 * 这份快照在拥有者的钩子执行期间不会漂移：醉/毒拥有者所有能真正改生死的
 * 动词都在这一层被吞掉，房间命令又串行，所以调用时的 `alive` 与真管道
 * 现读权威记录等价。
 */
function requireSeat(
  ctx: PluginContext,
  seat: number,
  makeError: (seat: number) => Error,
): PlayerRef {
  const player = ctx.players.find((candidate) => candidate.seat === seat);
  if (!player) {
    throw makeError(seat);
  }
  return player;
}

/**
 * 静默失效的 `kill` 交回来的"成功"结果：与真实管道对一次成功击杀的返回
 * 同形状 —— 目标在死亡时间线上、没有阻止者、没有连锁。目标已死时真管道
 * 早退（阶段 3 的空操作），这里同样返回空 outcome。
 */
function fakeSuccessfulKill(target: PlayerRef): DeathOutcome {
  return {
    actuallyDied: [{ seat: target.seat, alive: false }],
    preventedBy: [],
    chainTriggered: [],
  };
}

function emptyDeathOutcome(): DeathOutcome {
  return { actuallyDied: [], preventedBy: [], chainTriggered: [] };
}

/**
 * 假状态问题的题面：说书人拿到谁在问、问的是谁、应答链给出的参照结果，
 * 据此编一条形状一致的假状态。
 */
function fakeStatusPrompt(askerSeat: number, target: PlayerRef, reference: unknown): string {
  return (
    `座位 ${askerSeat} 的能力醉/中毒了，正在查询座位 ${target.seat} 的状态。` +
    `应答链给出的参照结果：${JSON.stringify(reference)}。` +
    `请编一条形状一致（alive / drunk / poisoned 三个布尔值）的假状态回答他。`
  );
}

/**
 * 编译期归类清单。这两个别名刻意不被引用 —— 它们的存在本身就是断言：
 * `PluginContext` / `QueryContext` 新增键而没在上面的清单里出现时，
 * `AssertNever` 的约束立刻失败，逼着作者先决定它属于"替换 / 静默失效 /
 * 透传 / 记账"哪一类。
 */
type ClassifiedContextKey =
  | 'self'
  | 'players'
  | 'query'
  | 'storyteller'
  | 'random'
  | 'state'
  | 'setup'
  | 'choose'
  | 'night'
  | 'learn'
  | 'tell'
  | 'log'
  | 'kill'
  | 'revive'
  | 'changeRole'
  | 'applyMalady'
  | 'releaseMalady'
  | 'purify';

type ClassifiedQueryKey =
  | 'roles'
  | 'perceive'
  | 'truePerceive'
  | 'status'
  | 'trueStatus'
  | 'candidates';

type AssertNever<T extends never> = T;

type ContextKeysClassified = AssertNever<Exclude<keyof PluginContext, ClassifiedContextKey>>;
type QueryKeysClassified = AssertNever<Exclude<keyof QueryContext, ClassifiedQueryKey>>;

/** 仅用来"引用"上面两个断言类型，避免 noUnusedLocals；不从包出口暴露。 */
export type StatusModifierKeyAudit = [ContextKeysClassified, QueryKeysClassified];
