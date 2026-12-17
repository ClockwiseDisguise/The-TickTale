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

export interface StorySaveRepository {
  list(ownerId: string, limit?: number): Promise<StorySave[]>;
  /** 新建时 expectedVersion 为 0，每次写入的版本必须在原版本上加一。 */
  put(ownerId: string, save: StorySave, expectedVersion: number): Promise<'saved' | 'limit' | 'conflict'>;
  remove(ownerId: string, id: string, expectedVersion: number): Promise<boolean>;
}
