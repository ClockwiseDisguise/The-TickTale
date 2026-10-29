import type { Alignment } from '../domain/alignment.js';
import type { RoleId } from '../domain/role.js';
import type { GameViewFields, PublicPlayerView } from './public-view.js';

export interface StorytellerPlayerView extends PublicPlayerView {
  /** 说书人直接读取真相，不套登记。 */
  readonly role: RoleId;
  readonly alignment: Alignment;
  /** JSON 中不发送 Infinity；unlimited 表示无限票。 */
  readonly votes: number | 'unlimited';
  readonly status: {
    readonly drunk: boolean;
    readonly poisoned: boolean;
  };
}

/** kind 表示数据形状，不代表房间权限；全真相旁观者也拿到该形状。 */
export interface StorytellerGameView extends GameViewFields {
  readonly kind: 'storyteller';
  readonly players: readonly StorytellerPlayerView[];
}
