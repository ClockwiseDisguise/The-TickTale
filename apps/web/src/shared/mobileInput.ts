import { compactViewportQuery } from './useViewportMatch';

export function allowPageAutoFocus() {
  return !window.matchMedia?.(compactViewportQuery).matches && !window.matchMedia?.('(pointer: coarse)').matches;
}

function activeEditor() {
  const field = document.activeElement;
  if (field instanceof HTMLTextAreaElement || (field instanceof HTMLInputElement
    && /^(text|search|tel|url|email|password|number)$/.test(field.type))) {
    return field.readOnly || field.disabled ? null : field;
  }
  return field instanceof HTMLElement && field.isContentEditable ? field : null;
}

// Prefer the full form (including its submit button). On longer pages leave
// room below the current field for its hint and the next input.
function reveal(field: HTMLElement, top: number, height: number) {
  const form = field.closest('form')?.getBoundingClientRect();
  const group = field.closest('.field')?.getBoundingClientRect();
  const bounds = form && form.height <= height - 32 ? form
    : group && group.height <= height - 32 ? group : field.getBoundingClientRect();
  const room = height - bounds.height;
  const lower = Math.min(16, Math.max(0, room / 2));
  const upper = Math.max(lower, Math.min(height * .32, room - lower));
  const y = bounds.top - top;
  const delta = y - Math.max(lower, Math.min(y, upper));
  if (Math.abs(delta) > 1) window.scrollBy({ top: delta, behavior: 'instant' });
}

export function installMobileInput() {
  const root = document.documentElement;
  const viewport = window.visualViewport;
  let restingHeight = window.innerHeight;
  let width = window.innerWidth;
  let frame = 0;
  let settle = 0;
  const clear = () => {
    if (!root.hasAttribute('data-keyboard')) return;
    delete root.dataset.keyboard;
    root.style.removeProperty('--keyboard-view-height');
    root.style.removeProperty('--keyboard-view-top');
  };
  const pan = () => {
    if (root.dataset.keyboard && root.dataset.keyboard !== 'page') {
      root.style.setProperty('--keyboard-view-top', (viewport?.offsetTop ?? 0) + 'px');
    }
  };
  const update = () => {
    const field = activeEditor();
    const height = Math.round(viewport?.height ?? window.innerHeight);
    if (width !== window.innerWidth || !field) {
      width = window.innerWidth;
      restingHeight = window.innerHeight;
    }
    // Some browsers shrink the whole layout, others only the visual viewport.
    // Small toolbar changes and pinch zoom should never switch layouts.
    if (!field || allowPageAutoFocus() || (viewport && Math.abs(viewport.scale - 1) > .02)
      || Math.max(restingHeight, window.innerHeight) - height < 100) {
      clear();
      return;
    }
    const mode = field.closest('dialog[open]') ? 'dialog' : field.closest('.chat-compose') ? 'chat'
      : field.closest('.game-app, .single-player-app') ? 'room' : 'page';
    root.dataset.keyboard = mode;
    root.style.setProperty('--keyboard-view-height', height + 'px');
    pan();
    // Wait for the browser's own keyboard animation and focus scroll to finish.
    settle = window.setTimeout(() => {
      if (field !== document.activeElement) return;
      if (mode === 'page') reveal(field, viewport?.offsetTop ?? 0, height);
      else if (mode !== 'chat') field.scrollIntoView({ block: 'nearest', inline: 'nearest' });
    }, 100);
  };
  const schedule = () => {
    cancelAnimationFrame(frame);
    clearTimeout(settle);
    frame = requestAnimationFrame(update);
  };
  document.addEventListener('focusin', schedule);
  document.addEventListener('focusout', schedule);
  window.addEventListener('resize', schedule);
  viewport?.addEventListener('resize', schedule);
  viewport?.addEventListener('scroll', pan);
  return () => {
    document.removeEventListener('focusin', schedule);
    document.removeEventListener('focusout', schedule);
    window.removeEventListener('resize', schedule);
    viewport?.removeEventListener('resize', schedule);
    viewport?.removeEventListener('scroll', pan);
    cancelAnimationFrame(frame);
    clearTimeout(settle);
    clear();
  };
}
