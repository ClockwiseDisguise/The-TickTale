// A canvas can outlive a language change. Resolve the family at draw time, using
// the same face for measurement, document.fonts.load and the final drawing.
export function canvasFont(kind: 'body' | 'display', size: number, defaultFamily: string) {
  const root = typeof document === 'undefined' ? undefined : document.documentElement;
  const family = root?.lang === 'zh-TW'
    ? getComputedStyle(root).getPropertyValue('--font-' + kind).trim() : '';
  return (kind === 'body' ? '500 ' : '900 ') + size + 'px ' + (family || defaultFamily);
}
