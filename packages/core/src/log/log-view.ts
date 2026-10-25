import type { GameLog } from './game-log.js';
import type { GameLogEntry, LogVisibility } from './log-entry.js';

/**
 * 日志的查看者。core 只认这个形状，不认房间角色——宿主把说书人、座位 n
 * 的玩家、旁观者映射进来；旁观者的 `fullTruth` 来自开局设置里的旁观者
 * 可见性（ProjectStructure.md §6）。
 */
export type LogViewer =
  | { readonly kind: 'storyteller' }
  | { readonly kind: 'player'; readonly seat: number }
  | { readonly kind: 'spectator'; readonly fullTruth: boolean };

export interface VisibleLogOptions {
  /**
   * 只返回 seq 大于该值的条目，用于断线恢复与增量拉取（对齐
   * communication/reliability/resume.ts 的"从最后序号恢复"）。
   */
  readonly afterSeq?: number;
}

/** 封卷或说书人级权限之外，单个条目的可见性判定。 */
function visibleTo(viewer: LogViewer, visibility: LogVisibility): boolean {
  if (visibility.scope === 'public') {
    return true;
  }
  if (viewer.kind === 'player') {
    return visibility.scope === 'player' && visibility.seat === viewer.seat;
  }
  // 旁观者不带 fullTruth 时与玩家一样只看公开条目；storyteller 条目
  // 只有说书人自己能看，普通旁观者不行。
  return viewer.kind === 'spectator' && viewer.fullTruth;
}

/**
 * 按查看者裁剪日志：对局未结束时，说书人全见；玩家见公开条目 + 自己座位的
 * 条目；旁观者按 `fullTruth` 见全部或仅公开。`log.sealed` 置位（对局结束
 * 封卷）后对一切查看者放行全部条目——复盘语义。
 *
 * 投影集成（Logging.md §2.5）：`core/view/projector.ts` 组装各视角视图时把
 * 这里结果作为视图的 log 段一并下发。条目按可见性写就，DTO 就是条目本身，
 * 字段无需二次裁剪——公开条目里本来就只有公共信息。
 */
export function visibleLogEntries(
  log: GameLog,
  viewer: LogViewer,
  options?: VisibleLogOptions,
): readonly GameLogEntry[] {
  const { afterSeq } = options ?? {};
  const entries =
    afterSeq === undefined
      ? log.entries
      : log.entries.filter((entry) => entry.seq > afterSeq);

  const seesEverything =
    log.sealed || viewer.kind === 'storyteller' || (viewer.kind === 'spectator' && viewer.fullTruth);
  if (seesEverything) {
    return entries;
  }
  return entries.filter((entry) => visibleTo(viewer, entry.visibility));
}
