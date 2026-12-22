import type { AvatarFrameRecord, AvatarFrameRepository } from '@ticktale/accounts';
import { createInMemoryAssetRepository } from './asset-repository.js';

/** 素材本体不入账号；启停由 disabledAt 表达，删除为物理删除。 */
export function createInMemoryAvatarFrameRepository(): AvatarFrameRepository {
  return createInMemoryAssetRepository<AvatarFrameRecord>('avatar frame');
}
