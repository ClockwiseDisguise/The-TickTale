import { useSyncExternalStore } from 'react';
import { createPreference } from '../../shared/localPreference';
import { DEFAULT_MODEL_ID, isLive2DModelId, type Live2DModelId } from './models';

export type Live2DMode = 'off' | 'game' | 'global';

export const LIVE2D_MODE_KEY = 'ticktale.live2d.mode';
export const LIVE2D_MODEL_KEY = 'ticktale.live2d.model';
const LIVE2D_MODE_EVENT = 'ticktale:live2d-mode';
const LIVE2D_MODEL_EVENT = 'ticktale:live2d-model';

function isLive2DMode(value: unknown): value is Live2DMode {
  return value === 'off' || value === 'game' || value === 'global';
}

const modePreference = createPreference<Live2DMode>({
  key: LIVE2D_MODE_KEY,
  event: LIVE2D_MODE_EVENT,
  isValid: isLive2DMode,
  fallback: 'off',
});
const modelPreference = createPreference<Live2DModelId>({
  key: LIVE2D_MODEL_KEY,
  event: LIVE2D_MODEL_EVENT,
  isValid: isLive2DModelId,
  fallback: DEFAULT_MODEL_ID,
});

export function getLive2DMode(): Live2DMode {
  return modePreference.read();
}

export function setLive2DMode(mode: Live2DMode): void {
  modePreference.write(mode);
}

export function subscribeLive2DMode(onChange: () => void): () => void {
  return modePreference.subscribe(onChange);
}

export function useLive2DMode(): Live2DMode {
  return useSyncExternalStore(subscribeLive2DMode, getLive2DMode);
}

export function getLive2DModel(): Live2DModelId {
  return modelPreference.read();
}

export function setLive2DModel(model: Live2DModelId): void {
  modelPreference.write(model);
}

export function subscribeLive2DModel(onChange: () => void): () => void {
  return modelPreference.subscribe(onChange);
}

export function useLive2DModel(): Live2DModelId {
  return useSyncExternalStore(subscribeLive2DModel, getLive2DModel);
}