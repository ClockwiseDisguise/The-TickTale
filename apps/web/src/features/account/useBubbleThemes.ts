import type { BubbleThemeDto } from '@ticktale/protocol';
import { listBubbleThemes } from './remoteTransport';
import { createCatalog, useCatalog } from './useCatalog';

const themeCatalog = createCatalog(async () => (await listBubbleThemes()).themes);

/** 房间在挂载时预取目录，避免聊天首开「先方块、后变高」的滚动跳动。 */
export function prefetchBubbleThemes(): void {
  themeCatalog.prefetch();
}

export function useBubbleThemes(enabled = true): Map<string, BubbleThemeDto> | undefined {
  return useCatalog(themeCatalog, enabled);
}
