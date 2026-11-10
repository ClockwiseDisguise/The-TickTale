import type { InvitationCode } from './invitation-code.js';

export interface InvitationCodeListOptions {
  readonly offset: number;
  readonly limit: number;
}

export interface InvitationCodePage {
  readonly invitations: readonly InvitationCode[];
  readonly total: number;
}

/**
 * 邀请码仓库由 persistence 实现。consume 必须在存储层原子判定有效性并自增次数，
 * 不能用“先查询再更新”模拟，否则并发注册会突破次数上限。
 */
export interface InvitationCodeRepository {
  /** 返回 false 表示 code 或 id 已存在；调用方应换一组标识重试。 */
  insert(invitation: InvitationCode): Promise<boolean>;
  list(options: InvitationCodeListOptions): Promise<InvitationCodePage>;
  /** 按 id 标记撤销；已撤销时保持原时间。不存在返回 undefined。 */
  revoke(id: string, revokedAt: number): Promise<InvitationCode | undefined>;
  /**
   * 原子消耗一次：未撤销、未过期且次数未耗尽时自增并返回快照；
   * 其他情况返回 undefined，且不得产生任何写入。
   */
  consume(code: string, at: number): Promise<InvitationCode | undefined>;
  /** 注册失败时回滚一次消耗；次数不会低于 0。 */
  release(code: string): Promise<void>;
}
