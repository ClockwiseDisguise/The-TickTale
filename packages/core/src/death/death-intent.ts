import type { Brand } from '../domain/ids.js';
import type { PlayerRef } from '../perception/player-ref.js';

/** Opaque host-side reference to the ability that submitted the intent. */
export type AbilityRef = Brand<string, 'AbilityRef'>;

export type DeathTag = // 死亡原因
  | 'demon-ability'    // 被恶魔杀
  | 'execution'        // 处决
  | 'pierce';          // 强制穿透杀，比如刺客和说书人的大手
  // | 'ability'       // 后续添加其他角色技能

export interface DeathIntent {
  readonly target: PlayerRef;
  readonly source: AbilityRef;
  readonly tags: readonly DeathTag[];
}
