import type { CardBackDto } from '@ticktale/protocol';
import { listCardBacks } from './remoteTransport';
import { createCatalog, useCatalog } from './useCatalog';

const cardBackCatalog = createCatalog(async () => (await listCardBacks()).cardBacks);

/** 房间在挂载时预取目录，发牌动画首帧就能用上玩家自选卡背而不是先回落内置。 */
export function prefetchCardBacks(): void {
  cardBackCatalog.prefetch();
}

export function useCardBacks(enabled = true): Map<string, CardBackDto> | undefined {
  return useCatalog(cardBackCatalog, enabled);
}
