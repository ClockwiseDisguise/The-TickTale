import type { Live2DMode } from './preferences';

export function live2dActive(mode: Live2DMode, inGame: boolean): boolean {
  return mode === 'global' || (mode === 'game' && inGame);
}