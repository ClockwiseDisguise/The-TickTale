import { flushSync } from 'react-dom';

type AuthTransition = 'clock' | 'stars' | 'fade' | 'return' | 'register' | 'login';

/** Capture the outgoing screen only after authentication succeeds. Session restoration
 * and cross-tab logout use the normal route change without an entrance animation. */
export function transitionAuth(kind: AuthTransition, update: () => void) {
  const root = document.documentElement;
  if (!document.startViewTransition || document.hidden || root.dataset.authTransition
    || window.matchMedia?.('(prefers-reduced-motion: reduce)').matches) {
    update();
    return;
  }
  root.dataset.authTransition = kind;
  const cleanup = () => { delete root.dataset.authTransition; };
  try {
    const transition = document.startViewTransition(() => flushSync(update));
    void transition.finished.then(cleanup, cleanup);
  } catch {
    cleanup();
    update();
  }
}
