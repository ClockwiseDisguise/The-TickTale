import type { CSSProperties } from 'react';

export interface BubbleThemeSlice {
  readonly top: number;
  readonly right: number;
  readonly bottom: number;
  readonly left: number;
}

export interface BubbleThemeLayout {
  readonly width: number;
  readonly height: number;
  readonly slice: BubbleThemeSlice;
  readonly scaleBp: number;
}

export interface BubbleThemePreview extends BubbleThemeLayout {
  readonly url: string;
  readonly textColor: string;
}

/**
 * 预览排版：布局边框与内边距按固定像素，不随主题缩放变化（正文始终 16px）；
 * 只有图案宽（border-image-width）按切片的 0.5 倍 × 缩放。
 * 左侧留白更宽，给左侧尾巴图案让出正文位置。数值待真实视口实测后回填。
 */
const LAYOUT = {
  borderPx: 8,
  visualRatio: 0.5,
  paddingLeftPx: 16,
  paddingRightPx: 12,
  paddingYPx: 6,
  fontSizePx: 16,
  lineHeightRatio: 1.62,
  minTextWidthPx: 16,
} as const;

export function bubbleThemeGeometry({ width }: Pick<BubbleThemeLayout, 'width'>,
  slice: BubbleThemeSlice, scaleBp: number) {
  const scale = scaleBp / 1000;
  const visual = {
    top: slice.top * LAYOUT.visualRatio * scale,
    right: slice.right * LAYOUT.visualRatio * scale,
    bottom: slice.bottom * LAYOUT.visualRatio * scale,
    left: slice.left * LAYOUT.visualRatio * scale,
  };
  const lineHeight = LAYOUT.fontSizePx * LAYOUT.lineHeightRatio;
  return {
    visual,
    layoutBorder: LAYOUT.borderPx,
    paddingLeft: LAYOUT.paddingLeftPx,
    paddingRight: LAYOUT.paddingRightPx,
    paddingY: LAYOUT.paddingYPx,
    stretchWidth: (width - slice.left - slice.right) * scale,
    /** 九宫格自身不能被压扁的下限；正文放不下时由内容自然撑开。 */
    minWidth: Math.ceil(Math.max(visual.left + visual.right,
      LAYOUT.borderPx * 2 + LAYOUT.paddingLeftPx + LAYOUT.paddingRightPx + LAYOUT.minTextWidthPx)),
    minHeight: Math.ceil(Math.max(visual.top + visual.bottom,
      (LAYOUT.borderPx + LAYOUT.paddingYPx) * 2 + lineHeight)),
  };
}

type StyleVars = CSSProperties & Record<`--bt-${string}`, string>;

/**
 * 图案本身交给 `bubbleArt.css` 的 `.bubble-art`（元素 + 错位伪元素各画一遍，盖住切片缝），
 * 这里只把素材与切片宽写成 CSS 变量，其余是布局几何。使用方必须同时挂 `.bubble-art`。
 */
function bubbleThemeStyle(theme: BubbleThemePreview, width: (px: number) => string): StyleVars {
  const geometry = bubbleThemeGeometry(theme, theme.slice, theme.scaleBp);
  return {
    '--bt-src': `url("${theme.url}")`,
    '--bt-slice': `${theme.slice.top} ${theme.slice.right} ${theme.slice.bottom} ${theme.slice.left} fill`,
    '--bt-width': `${width(geometry.visual.top)} ${width(geometry.visual.right)} ${width(geometry.visual.bottom)} ${width(geometry.visual.left)}`,
    '--bt-border': `${geometry.layoutBorder}px`,
    borderStyle: 'solid',
    borderWidth: `${geometry.layoutBorder}px`,
    borderColor: 'transparent',
    position: 'relative',
    color: theme.textColor,
    minWidth: `${geometry.minWidth}px`,
    minHeight: `${geometry.minHeight}px`,
    padding: `${geometry.paddingY}px ${geometry.paddingRight}px ${geometry.paddingY}px ${geometry.paddingLeft}px`,
    fontSize: `${LAYOUT.fontSizePx}px`,
    lineHeight: LAYOUT.lineHeightRatio,
    display: 'inline-flex',
    alignItems: 'center',
    maxWidth: '100%',
    whiteSpace: 'pre-wrap',
    overflowWrap: 'anywhere',
  };
}

export function bubbleThemePreviewStyle(theme: BubbleThemePreview): CSSProperties {
  return bubbleThemeStyle(theme, px => `${px}px`);
}

/**
 * 聊天渲染：图案宽随 `.chat-bubble` 的 `--bs-fit` 在窄屏下调，
 * 最小尺寸仍是全尺寸装饰的硬下限，避免九宫格被压扁。
 */
export function bubbleThemeChatStyle(theme: BubbleThemePreview): CSSProperties {
  return {
    ...bubbleThemeStyle(theme, px => `calc(${px}px * var(--bs-fit, 1))`),
    // 盖掉原生气泡的底色与圆角；九宫格中心由素材 fill 绘制。
    background: 'transparent',
    borderRadius: 0,
  };
}
