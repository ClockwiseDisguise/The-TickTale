import { flushSync } from 'react-dom';
import { prefersReducedMotion } from '../../shared/motionPreference';

const ROOT_VARS = ['--lobby-exit-x', '--lobby-exit-y', '--lobby-exit-r'] as const;

function cleanup() {
  const root = document.documentElement;
  delete root.dataset.lobbyExit;
  ROOT_VARS.forEach(name => root.style.removeProperty(name));
}

/** One frame lets a still-suspending lazy route commit before the new snapshot is captured. */
function nextFrame() {
  return new Promise<void>(resolve => {
    let settled = false;
    const finish = () => { if (!settled) { settled = true; resolve(); } };
    requestAnimationFrame(finish);
    // rAF never fires in a hidden document; the navigation must still commit.
    setTimeout(finish, 80);
  });
}

/**
 * Clock-iris exit for the 2D lobby. The new page is revealed as a circle growing
 * from the dial centre while the dial and the chosen card fade out above it.
 */
export function playLobbyExit(origin: { x: number; y: number }, update: () => void, lazyRoutePending?: () => boolean) {
  if (!document.startViewTransition || prefersReducedMotion()) {
    update();
    return;
  }
  const x = Math.min(Math.max(origin.x, 0), window.innerWidth);
  const y = Math.min(Math.max(origin.y, 0), window.innerHeight);
  const radius = Math.hypot(Math.max(x, window.innerWidth - x), Math.max(y, window.innerHeight - y));
  const root = document.documentElement;
  root.style.setProperty('--lobby-exit-x', `${x}px`);
  root.style.setProperty('--lobby-exit-y', `${y}px`);
  root.style.setProperty('--lobby-exit-r', `${Math.ceil(radius)}px`);
  root.dataset.lobbyExit = '';
  try {
    // A resolved lazy chunk commits inside flushSync, so awaiting a frame would only
    // freeze the old snapshot and read as a click stall.
    const pending = lazyRoutePending?.() ?? false;
    const transition = document.startViewTransition(pending ? async () => { flushSync(update); await nextFrame(); } : () => { flushSync(update); });
    void transition.finished.catch(() => { /* The committed navigation stands even if the animation is skipped. */ }).finally(cleanup);
  } catch {
    cleanup();
    update();
  }
}
