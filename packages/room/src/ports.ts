import type { AccountId, GameId, RoomId } from '@ticktale/core';
import type { Room } from './room.js';

/**
 * 所有读写都使用独立快照，故障抛错。当前内存适配器服务单节点大厅；
 * 数据库适配器后续实现相同版本比较，不能把队列当作跨进程互斥锁。
 */
export interface RoomRepository {
  /** 仅供后台识别同号房间和查询本次开房的发牌记录。 */
  adminInfo?(room: Room): { instanceId: string; peakMembers: number; gameIds: readonly GameId[] } | undefined;
  find(id: RoomId): Promise<Room | undefined>;
  /** 首轮枚举快照；manager 做可见性过滤与分页，数据库阶段可另加查询端口。 */
  list(): Promise<readonly Room[]>;
  /** id 原子唯一，初始 version 必须为 0；重复返回 false、不覆盖旧房间。 */
  insert(room: Room): Promise<boolean>;
  /**
   * 比较并交换：仅当已有记录的 version === expectedVersion 才整体替换。
   * 新记录 version 必须恰好 +1；不存在/版本不符返回 false，不能先查再无条件写。
   */
  save(room: Room, expectedVersion: number): Promise<boolean>;
  /**
   * 比较并删除：仅当已有记录的 version === expectedVersion 才移除。
   * 解散房间时直接丢弃记录，不保留 `closed` 快照；不存在/版本不符返回 false。
   */
  delete(id: RoomId, expectedVersion: number): Promise<boolean>;
}

/**
 * 房间密钥只存不可逆摘要；宿主注入 Argon2id（复用 accounts 的
 * `PasswordHasher`），本包不自己决定散列参数。
 */
export interface RoomKeyHasher {
  hash(key: string): Promise<string>;
  verify(key: string, encoded: string): Promise<boolean>;
}

/**
 * 同一账号对同一房间的密钥尝试额度。多节点部署时必须换成共享存储，
 * 进程内实现只服务单节点；计数与冷却时间都以传入的 now 为准。
 *
 * 调用方必须在验证密钥之前 `reserve`，让并发进行中的尝试也占用上限；
 * 否则同时到达的请求会先一起通过检查、再一起执行散列，单窗口次数不受控。
 * 预留必须有租约：实现要在预留超过一段有限时间仍未 `recordFailure` / `reset`
 * 时回收额度，否则调用方中断会永久占用额度并泄漏计数条目。
 */
export interface JoinThrottle {
  /**
   * 预留一次密钥尝试。0 表示已占用额度、可以继续验证；非 0 表示当前不允许，
   * 值为建议的重试毫秒数（仍在冷却，或并发额度已被占满）。
   */
  reserve(roomId: RoomId, accountId: AccountId, now: number): Promise<number>;
  /** 结束一次预留并记一次密钥错误；返回触发冷却后的剩余毫秒数（0 表示未锁定）。 */
  recordFailure(roomId: RoomId, accountId: AccountId, now: number): Promise<number>;
  /** 结束一次预留并清除连续失败计数：密钥正确，或验证因基础设施故障中止。 */
  reset(roomId: RoomId, accountId: AccountId): Promise<void>;
}
