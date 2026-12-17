import { useSyncExternalStore } from 'react';
import { createPreference } from './localPreference';
import { useViewportMatch } from './useViewportMatch';

export type ReduceMotionPreference = 'on' | 'off';

export const REDUCE_MOTION_KEY = 'ticktale.reduce-motion';
export const REDUCED_MOTION_QUERY = '(prefers-reduced-motion: reduce)';
const REDUCE_MOTION_EVENT = 'ticktale:reduce-motion';

export const reduceMotion = createPreference<ReduceMotionPreference>({
  key: REDUCE_MOTION_KEY,
  event: REDUCE_MOTION_EVENT,
  isValid: (value): value is ReduceMotionPreference => value === 'on' || value === 'off',
  fallback: 'off',
});

/** 操作系统启用减弱动效时始终生效；站内开关只能额外开启。 */
export function prefersReducedMotion(): boolean {
  if (reduceMotion.read() === 'on') return true;
  return typeof window !== 'undefined' && typeof window.matchMedia === 'function'
    && window.matchMedia(REDUCED_MOTION_QUERY).matches;
}

export function applyReduceMotion() {
  const root = document.documentElement;
  if (reduceMotion.read() === 'on') root.dataset.reduceMotion = 'true';
  else delete root.dataset.reduceMotion;
}

export function installReduceMotion() {
  applyReduceMotion();
  return reduceMotion.subscribe(applyReduceMotion);
}

export function setReduceMotion(value: ReduceMotionPreference) {
  reduceMotion.write(value);
}

export function useReduceMotionPreference(): ReduceMotionPreference {
  return useSyncExternalStore(reduceMotion.subscribe, reduceMotion.read);
}

export function useReducedMotion(): boolean {
  const stored = useSyncExternalStore(reduceMotion.subscribe, reduceMotion.read);
  const system = useViewportMatch(REDUCED_MOTION_QUERY);
  return stored === 'on' || system;
}
