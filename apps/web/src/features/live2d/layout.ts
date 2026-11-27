export interface Live2DLayout {
  left: number;
  top: number;
  width: number;
}

export const LIVE2D_LAYOUT_KEY = 'ticktale.live2d.layout';

// The first model's moc3 canvas is 4200x3500; other models pass their own aspect.
export const DEFAULT_ASPECT = 6 / 5;
const MIN_WIDTH = 96;
const MAX_WIDTH = 480;
const MARGIN = 8;

export function heightForWidth(width: number, aspect = DEFAULT_ASPECT): number {
  return width / aspect;
}

export function clampLayout(
  layout: Live2DLayout,
  viewportWidth: number,
  viewportHeight: number,
  aspect = DEFAULT_ASPECT,
): Live2DLayout {
  const maxWidth = Math.max(MIN_WIDTH, Math.min(
    MAX_WIDTH,
    viewportWidth - MARGIN * 2,
    (viewportHeight - MARGIN * 2) * aspect,
  ));
  const width = Math.min(Math.max(layout.width, MIN_WIDTH), maxWidth);
  const maxLeft = Math.max(0, viewportWidth - width);
  const maxTop = Math.max(0, viewportHeight - heightForWidth(width, aspect));
  return {
    left: Math.min(Math.max(layout.left, 0), maxLeft),
    top: Math.min(Math.max(layout.top, 0), maxTop),
    width,
  };
}

function isFiniteNumber(value: unknown): value is number {
  return typeof value === 'number' && Number.isFinite(value);
}

export function readLayout(aspect = DEFAULT_ASPECT): Live2DLayout | null {
  try {
    const raw = window.localStorage.getItem(LIVE2D_LAYOUT_KEY);
    if (!raw) return null;
    const parsed: unknown = JSON.parse(raw);
    if (!parsed || typeof parsed !== 'object') return null;
    const { left, top, width } = parsed as Partial<Record<keyof Live2DLayout, unknown>>;
    if (!isFiniteNumber(left) || !isFiniteNumber(top) || !isFiniteNumber(width)) return null;
    return clampLayout({ left, top, width }, window.innerWidth, window.innerHeight, aspect);
  } catch {
    return null;
  }
}

export function saveLayout(layout: Live2DLayout): void {
  try {
    window.localStorage.setItem(LIVE2D_LAYOUT_KEY, JSON.stringify(layout));
  } catch {
    // The layout still applies for this mount while storage is unavailable.
  }
}