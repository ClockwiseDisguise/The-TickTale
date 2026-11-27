import { useSyncExternalStore } from 'react';
import { DEFAULT_MODEL_ID, isLive2DModelId, type Live2DModelId } from './models';

export type Live2DMode = 'off' | 'game' | 'global';

export const LIVE2D_MODE_KEY = 'ticktale.live2d.mode';
export const LIVE2D_MODEL_KEY = 'ticktale.live2d.model';
const LIVE2D_MODE_EVENT = 'ticktale:live2d-mode';
const LIVE2D_MODEL_EVENT = 'ticktale:live2d-model';

interface PreferenceConfig<T extends string> {
  key: string;
  event: string;
  isValid: (value: unknown) => value is T;
  fallback: T;
}

function createPreference<T extends string>({ key, event, isValid, fallback }: PreferenceConfig<T>) {
  let memory: T | null = null;

  const read = (): T => {
    if (typeof window === 'undefined') return fallback;
    try {
      const value = window.localStorage.getItem(key);
      return isValid(value) ? value : fallback;
    } catch {
      return memory ?? fallback;
    }
  };

  const write = (value: T): void => {
    memory = value;
    try {
      window.localStorage.setItem(key, value);
    } catch {
      // The in-memory preference still applies while storage is unavailable.
    }
    window.dispatchEvent(new Event(event));
  };

  const subscribe = (onChange: () => void): (() => void) => {
    const handleStorage = (storage: StorageEvent) => {
      if (storage.key === key || storage.key === null) onChange();
    };
    window.addEventListener('storage', handleStorage);
    window.addEventListener(event, onChange);
    return () => {
      window.removeEventListener('storage', handleStorage);
      window.removeEventListener(event, onChange);
    };
  };

  return { read, write, subscribe };
}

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