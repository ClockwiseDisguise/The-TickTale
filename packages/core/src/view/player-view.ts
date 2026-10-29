import type { Alignment } from '../domain/alignment.js';
import type { RoleId } from '../domain/role.js';
import type { PublicGameView } from './public-view.js';

/** 玩家已经获知的身份，可能与真相不同；来源由宿主保存，不运行登记查询。 */
export interface PlayerKnownIdentity {
  readonly role: RoleId;
  readonly alignment: Alignment;
}

export interface PlayerSelfView {
  readonly seat: number;
  /** 未提供知识快照时为 null，绝不回退到真实角色或阵营。 */
  readonly identity: PlayerKnownIdentity | null;
}

export interface PlayerGameView extends Omit<PublicGameView, 'kind'> {
  readonly kind: 'player';
  readonly self: PlayerSelfView;
}
