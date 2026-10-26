import type { RoomId } from '@ticktale/core';
import type { Room } from './room.js';

/**
 * 所有读写都使用独立快照，故障抛错。当前内存适配器服务单节点大厅；
 * 数据库适配器后续实现相同版本比较，不能把队列当作跨进程互斥锁。
 */
export interface RoomRepository {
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
}
