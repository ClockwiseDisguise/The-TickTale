import type { GameState } from '../domain/game-state.js';
import type { GameLogEntry, LogSource, LogVisibility } from './log-entry.js';

/**
 * 对局行动日志的领域状态（Logging.md §2.2），挂在 `GameState.log` 上随命令
 * 提交、随快照持久化。`entries` 只增不改，`sealed` 置位后对一切查看者放行
 * 全部条目（复盘语义）。
 */
export interface GameLog {
  /** 只增不改。追加是唯一合法写法，`appendLogEntry` 是唯一入口。 */
  entries: GameLogEntry[];
  /** 对局结束封卷：封卷后对一切查看者放行全部条目。引擎在胜负结算时置位。 */
  sealed: boolean;
}

/** 追加时由调用方提供的信息；seq / day / phase 由 core 盖戳。 */
export interface LogEntryInput {
  readonly source: LogSource;
  readonly visibility: LogVisibility;
  readonly type: string;
  readonly data: Readonly<Record<string, unknown>>;
}

/**
 * 盖 seq / day / phase 戳后追加进 `state.log`，返回落好的条目。
 *
 * core 是确定性领域层，不存真实时间戳：排序权威是 `seq` + day/phase 快照，
 * 界面要展示时间由服务端在投影/持久化时补。条目一经追加即视为对可见范围
 * 公开——载荷装什么、会不会把不该给的人看见的内容漏出去，是写入方的责任
 * （见 `LogVisibility` 的写侧纪律）。
 */
export function appendLogEntry(state: GameState, input: LogEntryInput): GameLogEntry {
  const entries = state.log.entries;
  const entry: GameLogEntry = {
    seq: entries.length > 0 ? entries[entries.length - 1]!.seq + 1 : 1,
    day: state.dayNumber,
    phase: state.phase,
    visibility: input.visibility,
    source: input.source,
    type: input.type,
    data: input.data,
  };
  entries.push(entry);
  return entry;
}

/** 对局结束封卷：此后 `visibleLogEntries` 对一切查看者放行全部条目。 */
export function sealLog(log: GameLog): void {
  log.sealed = true;
}
