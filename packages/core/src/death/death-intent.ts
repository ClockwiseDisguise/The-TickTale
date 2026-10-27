import type { Brand } from '../domain/ids.js';
import type { PlayerRef } from '../perception/player-ref.js';

/** 宿主侧的不透明引用，指的是"这个意图是哪个能力提的"。 */
export type AbilityRef = Brand<string, 'AbilityRef'>;

export type DeathTag = // 这个人是怎么死的
  | 'demon-ability'    // 被恶魔的能力杀掉
  | 'execution'        // 白天被处决
  | 'pierce';          // 挡不住的强杀，比如刺客开枪、说书人的大手
  // | 'ability'       // 以后加别的角色技能时再用

export interface DeathIntent {
  readonly target: PlayerRef;
  readonly source: AbilityRef;
  /**
   * 这次死亡由谁的能力发起：提交意图的玩家座位。
   * 引擎/说书人直接下刀（含处决）时为 null。
   *
   * 只给座位，不给角色/阵营 —— 角色真相照旧走 `query.truePerceive`。
   * 代死类能力要让死亡仍归因于原来源时，提交替死时显式覆盖
   * （`KillOptions.sourceSeat`）；来源不做隐式继承，免得月之子式的
   * 新起因被算到当初杀他的恶魔头上。
   */
  readonly sourceSeat: number | null;
  readonly tags: readonly DeathTag[];
}
