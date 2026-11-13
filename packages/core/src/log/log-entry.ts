import type { LogData } from '../domain/json.js';
import type { Phase } from '../domain/phase.js';

/**
 * 日志 `type` 的字符集，与 protocol 的 `gameLogTypeSchema` 保持一致
 * （`^[a-z][A-Za-z0-9_-]{0,63}$`）。协议对未知 type 放行，但整份视图里
 * 只要有一条条目的 type 不合规，投影就过不了校验；约束因此也落在写入处
 * （`appendLogEntry` 断言）。
 */
export const LOG_TYPE_PATTERN = /^[a-z][A-Za-z0-9_-]{0,63}$/;

/**
 * 一条对局行动日志：游戏里"谁做了什么、谁得知了什么"的最小记录单元
 * （Logging.md §2.2）。
 *
 * 条目是领域状态的一部分（`GameState.log`），随命令提交、随快照持久化；
 * 离开服务端之前先按查看者过滤（`log-view.ts`）。core 不解释 `data` 的
 * 内容——载荷装什么由写入方决定，与 `LearnQuery` 同一哲学；但载荷必须是
 * JSON 值（`LogData`），与协议的 `z.record(z.string(), z.json())` 对齐。
 */
export interface GameLogEntry {
  /** 局内序号，从 1 起单调递增——条目身份、排序键、增量拉取游标。 */
  readonly seq: number;
  /** 追加时刻的 dayNumber 快照（夜晚时是"这一夜算第几天"）。 */
  readonly day: number;
  /** 追加时刻的阶段。 */
  readonly phase: Phase;
  readonly visibility: LogVisibility;
  readonly source: LogSource;
  /** 条目类型判别符：'learn' / 'death' / 'publicClaim' / 插件自定义……须匹配 `LOG_TYPE_PATTERN`。 */
  readonly type: string;
  /** 类型自己的载荷。core 不解释内容——与 `LearnQuery` 同一哲学；须为 JSON 值。 */
  readonly data: LogData;
}

/**
 * 条目对谁能见。写侧纪律（Logging.md §2.2）：过滤层不洗数据（载荷对 core
 * 不透明），所以公开条目的载荷只能装桌上人人都看得到的内容（座位号、声明
 * 原文这类），绝不能装真实角色 / 阵营 / 登记裁定；`player` 条目可以装该
 * 玩家的私密信息，`storyteller` 条目可以装机制细节（如死亡 tags）。
 */
export type LogVisibility =
  | { readonly scope: 'public' } // 所有人可见
  | { readonly scope: 'storyteller' } // 仅说书人
  | { readonly scope: 'player'; readonly seat: number }; // 该座位玩家可见（说书人当然也可见）

/**
 * 公开来源不带角色。仅私密 learn 可保存送达时获授权的展示角色；模拟能力
 * 保存模拟角色，跨接收人 tell 不附加来源角色。复制投影时也检查该约束，
 * 不能从当前身份重建历史信息来源。
 */
export type LogSource =
  | { readonly actor: 'engine' }
  | { readonly actor: 'plugin'; readonly seat: number; readonly roleId?: string };
