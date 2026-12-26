export const MAX_UNFINISHED_STORY_SAVES = 20;

export interface StorySave {
  readonly id: string;
  readonly name: string;
  readonly createdAt: number;
  readonly updatedAt: number;
  readonly version: number;
  readonly finished: boolean;
  readonly data: unknown;
}

type Owner = { username: string; displayName: string };
export interface AdminStorySave extends Owner, Pick<StorySave, 'id' | 'name' | 'createdAt' | 'updatedAt' | 'finished'> {
  ownerId: string;
  phase: string;
  scriptName: string | null;
  seatCount: number;
  gameId: string | null;
}

export interface StorySaveRepository {
  /** 按账号原子记录操作演示提示，仅首次请求返回 true。 */
  claimDemoHint(ownerId: string): Promise<boolean>;
  list(ownerId: string, limit?: number): Promise<StorySave[]>;
  /** 管理列表只投影摘要。内存模式按账号查询昵称，数据库直接关联账号表。 */
  listForAdmin(input: { query?: string; status?: 'unfinished' | 'finished'; offset: number; limit: number },
    findOwner: (id: string) => Promise<Owner | undefined>): Promise<{ total: number; owners: number; items: AdminStorySave[] }>;
  /** 新建时 expectedVersion 为 0，每次写入的版本必须在原版本上加一。 */
  put(ownerId: string, save: StorySave, expectedVersion: number): Promise<'saved' | 'limit' | 'conflict'>;
  remove(ownerId: string, id: string, expectedVersion: number): Promise<boolean>;
}
