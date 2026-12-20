import type { AvatarFrameDto } from '@ticktale/protocol';
import { listAvatarFrames } from './remoteTransport';
import { createCatalog, useCatalog } from './useCatalog';

const frameCatalog = createCatalog(async () => (await listAvatarFrames()).frames);

/** 素材目录在会话内共享；多行头像重复挂载只触发一次请求，失败后下次挂载重试。 */
export function useAvatarFrames(enabled = true): Map<string, AvatarFrameDto> | undefined {
  return useCatalog(frameCatalog, enabled);
}
