import { useEffect, useMemo, useState } from 'react';
import type { AvatarFrameDto } from '@ticktale/protocol';
import { listAvatarFrames } from './remoteTransport';

let cached: AvatarFrameDto[] | null = null;
let loading: Promise<AvatarFrameDto[]> | null = null;

function catalog(): Promise<AvatarFrameDto[]> {
  if (cached) return Promise.resolve(cached);
  loading ??= listAvatarFrames()
    .then(data => (cached = data.frames))
    .catch(error => { loading = null; throw error; });
  return loading;
}

/** 素材目录在会话内共享；多行头像重复挂载只触发一次请求，失败后下次挂载重试。 */
export function useAvatarFrames(): Map<string, AvatarFrameDto> | undefined {
  const [frames, setFrames] = useState<AvatarFrameDto[] | null>(cached);
  useEffect(() => {
    if (frames) return;
    let active = true;
    void catalog().then(next => { if (active) setFrames(next); }, () => {});
    return () => { active = false; };
  }, [frames]);
  return useMemo(() => frames ? new Map(frames.map(frame => [frame.id, frame])) : undefined, [frames]);
}