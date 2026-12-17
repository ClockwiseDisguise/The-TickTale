import { prefersReducedMotion } from './motionPreference';

type Feedback = 'press' | 'selection' | 'success' | 'error';
const patterns: Record<Feedback, number | number[]> = {
  press: 18, selection: 12, success: [18, 35, 28], error: [30, 45, 20],
};
let lastFeedback = -Infinity;

/** Optional enhancement: unsupported hardware must never affect an action. */
export function haptic(kind: Feedback = 'press') {
  if (typeof navigator === 'undefined' || typeof navigator.vibrate !== 'function'
    || typeof window.matchMedia !== 'function'
    || prefersReducedMotion()
    || !window.matchMedia('(pointer: coarse)').matches) return;
  const now = performance.now();
  if (kind !== 'success' && kind !== 'error' && now - lastFeedback < 90) return;
  try { navigator.vibrate(patterns[kind]); lastFeedback = now; } catch { /* Browser policy or device support can deny vibration. */ }
}

export function installInteractionFeedback() {
  const click = (event: MouseEvent) => {
    if (!event.isTrusted || !(event.target instanceof Element)) return;
    const control = event.target.closest<HTMLElement>('button, summary, input[type="checkbox"], input[type="radio"]');
    if (!control || control.matches(':disabled, [aria-disabled="true"], [aria-selected="true"]')) return;
    haptic(control.matches('[role="tab"], input') ? 'selection' : 'press');
  };
  document.addEventListener('click', click, true);
  return () => document.removeEventListener('click', click, true);
}
