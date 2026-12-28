import { syncPhoneUrl } from './phoneViewport';

const DEPTH_KEY = '__ticktaleDepth';

function depthOf(state: unknown): number {
  const depth = (state as Record<string, unknown> | null)?.[DEPTH_KEY];
  return typeof depth === 'number' ? depth : 0;
}

// 应用内 push 的条目带上深度；深链或刷新进入的原始条目深度为 0，作为“没有上一页”的判据。
export function pushView(state: Record<string, unknown>, hash: string) {
  history.pushState({ ...state, [DEPTH_KEY]: depthOf(history.state) + 1 }, '', hash);
  syncPhoneUrl();
}

export function replaceView(state: Record<string, unknown>, hash: string) {
  history.replaceState({ ...state, [DEPTH_KEY]: depthOf(history.state) }, '', hash);
  syncPhoneUrl();
}

export function hasPreviousView(): boolean {
  return depthOf(history.state) > 0;
}
