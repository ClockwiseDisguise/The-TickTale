import { useSyncExternalStore } from 'react';

export type MotionMode = 'subtle' | 'dramatic';

const STORAGE_KEY = 'ticktale.motion-mode';
const CHANGE_EVENT = 'ticktale:motion-mode-change';
let currentMode: MotionMode | undefined;

function storage() {
  try { return window.localStorage; } catch { return undefined; }
}

function normalize(value: string | null | undefined): MotionMode {
  return value === 'dramatic' ? 'dramatic' : 'subtle';
}

function readStoredMode() {
  try { return normalize(storage()?.getItem(STORAGE_KEY)); } catch { return 'subtle'; }
}

function getSnapshot() {
  return currentMode ?? readStoredMode();
}

function publish(mode: MotionMode) {
  const changed = currentMode !== mode;
  currentMode = mode;
  document.documentElement.dataset.motion = mode;
  if (changed) window.dispatchEvent(new Event(CHANGE_EVENT));
}

function syncStorage(event: StorageEvent) {
  if (event.storageArea && event.storageArea !== storage()) return;
  if (event.key === null || event.key === STORAGE_KEY) publish(normalize(event.newValue));
}

export function initializeMotionMode() {
  publish(readStoredMode());
  window.addEventListener('storage', syncStorage);
}

function subscribe(listener: () => void) {
  if (currentMode === undefined) initializeMotionMode();
  window.addEventListener(CHANGE_EVENT, listener);
  return () => window.removeEventListener(CHANGE_EVENT, listener);
}

function setMotionMode(next: MotionMode) {
  try { storage()?.setItem(STORAGE_KEY, next); } catch { /* Keep the selection available for this session. */ }
  publish(next);
}

export function useMotionMode(): [MotionMode, (next: MotionMode) => void] {
  return [useSyncExternalStore(subscribe, getSnapshot, () => 'subtle' as const), setMotionMode];
}
