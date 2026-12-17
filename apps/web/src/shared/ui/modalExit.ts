import { prefersReducedMotion } from '../motionPreference';

/** Retain only an inert visual snapshot while React removes the live dialog. */
export function animateModalExit(dialog: HTMLDialogElement) {
  if (!dialog.open || !dialog.isConnected || typeof dialog.animate !== 'function' ||
    prefersReducedMotion()) return;
  const bounds = dialog.getBoundingClientRect();
  if (!bounds.width || !bounds.height) return;
  const theme = dialog.closest<HTMLElement>('.game-app');
  const layer = document.createElement('div');
  layer.dataset.modalExit = 'true';
  layer.className = theme ? 'modal-exit-layer game-app' : 'modal-exit-layer';
  if (theme?.dataset.sky) layer.dataset.sky = theme.dataset.sky;
  if (theme?.dataset.phase) layer.dataset.phase = theme.dataset.phase;
  layer.setAttribute('aria-hidden', 'true');
  layer.inert = true;
  Object.assign(layer.style, { position: 'fixed', inset: '0', width: '100%', height: '100%', minHeight: '0',
    display: 'block', overflow: 'hidden', background: 'transparent', pointerEvents: 'none', zIndex: '1000' });
  const backdrop = document.createElement('div');
  Object.assign(backdrop.style, { position: 'absolute', inset: '0', background: getComputedStyle(dialog, '::backdrop').backgroundColor });
  const visual = document.createElement('div');
  visual.className = dialog.className;
  for (const child of dialog.childNodes) visual.append(child.cloneNode(true));
  const style = getComputedStyle(dialog);
  for (let index = 0; index < style.length; index++) {
    const property = style.item(index);
    if (property.startsWith('--')) layer.style.setProperty(property, style.getPropertyValue(property));
  }
  Object.assign(visual.style, { position: 'fixed', left: `${bounds.left}px`, top: `${bounds.top}px`,
    width: `${bounds.width}px`, height: `${bounds.height}px`, maxWidth: 'none', maxHeight: 'none', margin: '0',
    boxSizing: 'border-box', display: style.display, flexDirection: style.flexDirection,
    overflow: 'hidden', animation: 'none', opacity: style.opacity,
    fontFamily: style.fontFamily, fontSize: style.fontSize, lineHeight: style.lineHeight,
    padding: style.padding, border: style.border, borderRadius: style.borderRadius,
    background: style.background, color: style.color, boxShadow: style.boxShadow });
  layer.append(backdrop, visual);
  document.body.append(layer);
  const originals = [dialog, ...dialog.querySelectorAll<HTMLElement>('*')];
  const copies = [visual, ...visual.querySelectorAll<HTMLElement>('*')];
  originals.forEach((original, index) => {
    const copy = copies[index];
    if (!copy) return;
    copy.scrollTop = original.scrollTop; copy.scrollLeft = original.scrollLeft;
    if (original instanceof HTMLInputElement && copy instanceof HTMLInputElement) { copy.value = original.value; copy.checked = original.checked; }
    if (original instanceof HTMLTextAreaElement && copy instanceof HTMLTextAreaElement) copy.value = original.value;
    if (original instanceof HTMLSelectElement && copy instanceof HTMLSelectElement) copy.selectedIndex = original.selectedIndex;
  });
  // 通知共用全局出口，不能进入弹窗关闭动画的静态副本。
  visual.querySelectorAll('.toast-viewport').forEach(element => element.remove());
  const remove = () => { clearTimeout(fallback); layer.remove(); };
  const fallback = setTimeout(remove, 260);
  requestAnimationFrame(() => {
    // StrictMode remounts the same live dialog before paint; that is not a dismissal.
    if (dialog.isConnected && dialog.open) { remove(); return; }
    visual.animate([{ transform: 'translateY(0) scale(1)' }, { transform: 'translateY(6px) scale(.985)' }],
      { duration: 180, easing: 'cubic-bezier(.4,0,1,1)', fill: 'forwards' });
    void layer.animate([{ opacity: 1 }, { opacity: 0 }], { duration: 180, easing: 'ease-out', fill: 'forwards' }).finished.then(remove, remove);
  });
}
