import type { GameState } from '../domain/game-state.js';
import type { LogData } from '../domain/json.js';
import { LOG_TYPE_PATTERN } from './log-entry.js';
import type { GameLogEntry, LogSource, LogVisibility } from './log-entry.js';

/** 日志写入不合法：`type` 不在协议共用的字符集里。 */
export class LogEntryError extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'LogEntryError';
  }
}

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
  /** 须匹配 `LOG_TYPE_PATTERN`（与 protocol 的 `gameLogTypeSchema` 同一字符集）。 */
  readonly type: string;
  /** 载荷须为 JSON 值：投影会把它原样交给 protocol 校验。 */
  readonly data: LogData;
}

/**
 * 盖 seq / day / phase 戳后追加进 `state.log`，返回落好的条目。
 * `type` 不在 `LOG_TYPE_PATTERN` 里时抛 `LogEntryError`：这类条目会让
 * 整份投影过不了 protocol 校验，宁可在写入处失败。
 *
 * core 是确定性领域层，不存真实时间戳：排序权威是 `seq` + day/phase 快照，
 * 界面要展示时间由服务端在投影/持久化时补。条目一经追加即视为对可见范围
 * 公开——载荷装什么、会不会把不该给的人看见的内容漏出去，是写入方的责任
 * （见 `LogVisibility` 的写侧纪律）。
 */
export function appendLogEntry(state: GameState, input: LogEntryInput): GameLogEntry {
  if (!LOG_TYPE_PATTERN.test(input.type)) {
    throw new LogEntryError(
      `invalid log entry type: ${JSON.stringify(input.type)}; expected ${LOG_TYPE_PATTERN.source}`,
    );
  }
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
