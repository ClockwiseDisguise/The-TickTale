import type { Brand } from '../domain/ids.js';
import type { PlayerRef } from '../domain/player-ref.js';

/** 宿主侧的不透明引用，指的是"这个意图是哪个能力提的"。 */
export type AbilityRef = Brand<string, 'AbilityRef'>;

export type DeathTag = // 这个人是怎么死的
  | 'demon-ability'    // 被恶魔的能力杀掉
  | 'execution'        // 白天被处决
  | 'pierce';          // 挡不住的强杀，比如刺客开枪、说书人的大手
  // | 'ability'       // 以后加别的角色技能时再用

export interface DeathIntent {
  /** Only used when testing protection. Does not declare or credit a Demon attack. */
  readonly demonEffect?: boolean;
  /** A property of this target, separate from tags propagated by redirections. */
  readonly secret?: boolean;
  readonly secretBy?: import('../domain/player.js').Player['registeredAliveBy'];
  readonly beforeLethal?: () => Promise<void>;
  /** Simultaneous hits commit before any of their death reactions run. */
  readonly deferReactions?: (react: () => Promise<void>) => void;
  /** Actual victim of this hit, including a redirected hit, before death reactions. */
  readonly onDeathCommitted?: (identity: Readonly<{
    role: import('../domain/role.js').RoleId;
    team: import('../domain/alignment.js').Team;
    alignment: import('../domain/alignment.js').Alignment;
  }>, victim: PlayerRef) => void | Promise<void>;
  readonly presentation?: import('../action/presentation.js').ActionPresentationRef;
  /** Causal nomination only for the executee; never inherited by chain deaths. */
  readonly executionNominator?: PlayerRef;
  readonly replaceLethal?: () => Promise<void | false>;
  readonly actionId?: string;
  readonly originActionId?: string;
  readonly hostSeat?: number;
  readonly target: PlayerRef;
  readonly source: AbilityRef;
  readonly sourceRole?: string;

  readonly sourceSeat: number | null;
  readonly tags: readonly DeathTag[];
}
