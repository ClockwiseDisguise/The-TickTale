import { measureAssetImage, readAssetFile, validateAssetFile } from './assetImage';

/** 与 accounts 的素材上限一致：限制解码后的图片字节，而非 Data URL 长度。 */
export const BUBBLE_THEME_MAX_BYTES = 2 * 1024 * 1024;

const acceptedTypes = ['image/png', 'image/webp'] as const;
const dataUrlPattern = /^data:image\/(?:png|webp);base64,[A-Za-z0-9+/]+={0,2}$/;

/** 气泡只收静态 PNG / WebP；动画素材不会由 border-image 播放，服务端也会拒绝。 */
export function validateBubbleThemeFile(file: File): string | undefined {
  return validateAssetFile(file, {
    acceptedTypes,
    formatMessage: '请选择 PNG 或 WebP 格式的图片',
    maxBytes: BUBBLE_THEME_MAX_BYTES,
  });
}

export function readBubbleThemeFile(file: File): Promise<string> {
  return readAssetFile(file, dataUrlPattern);
}

/**
 * 预览用尺寸：与 accounts 一样读取 PNG IHDR / WebP 文件头，
 * 让管理员选完文件就能画出九宫格；保存后的宽高仍以服务端解析为准。
 */
export function measureBubbleThemeImage(dataUrl: string): { width: number; height: number } | undefined {
  return measureAssetImage(dataUrl);
}
