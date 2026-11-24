import { BUBBLE_THEME_INT4_MAX } from '@ticktale/protocol';

/** 与 accounts 的素材上限一致：限制解码后的图片字节，而非 Data URL 长度。 */
export const BUBBLE_THEME_MAX_BYTES = 2 * 1024 * 1024;

const acceptedTypes = ['image/png', 'image/webp'] as const;
const dataUrlPattern = /^data:image\/(?:png|webp);base64,[A-Za-z0-9+/]+={0,2}$/;
const measurePattern = /^data:image\/(png|webp);base64,([A-Za-z0-9+/]+={0,2})$/;

/** 气泡只收静态 PNG / WebP；动画素材不会由 border-image 播放，服务端也会拒绝。 */
export function validateBubbleThemeFile(file: File): string | undefined {
  if (!(acceptedTypes as readonly string[]).includes(file.type)) return '请选择 PNG 或 WebP 格式的图片';
  if (file.size > BUBBLE_THEME_MAX_BYTES) return '图片不能超过 2MB';
  return undefined;
}

export function readBubbleThemeFile(file: File): Promise<string> {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => {
      if (typeof reader.result === 'string' && dataUrlPattern.test(reader.result)) resolve(reader.result);
      else reject(new Error('无法读取这张图片，请重新选择'));
    };
    reader.onerror = () => reject(new Error('无法读取这张图片，请重新选择'));
    reader.readAsDataURL(file);
  });
}

/**
 * 预览用尺寸：与 accounts 一样读取 PNG IHDR / WebP 文件头，
 * 让管理员选完文件就能画出九宫格；保存后的宽高仍以服务端解析为准。
 */
export function measureBubbleThemeImage(dataUrl: string): { width: number; height: number } | undefined {
  const match = measurePattern.exec(dataUrl);
  if (!match) return undefined;
  let bytes: Uint8Array;
  try {
    bytes = Uint8Array.from(atob(match[2]!), char => char.charCodeAt(0));
  } catch {
    return undefined;
  }
  const size = match[1] === 'png' ? pngSize(bytes) : webpSize(bytes);
  return size && size.width > 0 && size.height > 0
    && size.width <= BUBBLE_THEME_INT4_MAX && size.height <= BUBBLE_THEME_INT4_MAX ? size : undefined;
}

function pngSize(bytes: Uint8Array): { width: number; height: number } | undefined {
  if (bytes.length < 24 || latin1(bytes, 12, 16) !== 'IHDR') return undefined;
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  return { width: view.getUint32(16), height: view.getUint32(20) };
}

/** WebP 的 VP8、VP8L、VP8X 尺寸位置不同；VP8X 的动画标志直接拒绝。 */
function webpSize(bytes: Uint8Array): { width: number; height: number } | undefined {
  if (bytes.length < 21) return undefined;
  const fourcc = latin1(bytes, 12, 16);
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  if (fourcc === 'VP8 ') {
    if (bytes.length < 30 || bytes[23] !== 0x9d || bytes[24] !== 0x01 || bytes[25] !== 0x2a) return undefined;
    return { width: view.getUint16(26, true) & 0x3fff, height: view.getUint16(28, true) & 0x3fff };
  }
  if (fourcc === 'VP8L') {
    if (bytes.length < 25 || bytes[20] !== 0x2f) return undefined;
    const bits = view.getUint32(21, true);
    return { width: (bits & 0x3fff) + 1, height: ((bits >>> 14) & 0x3fff) + 1 };
  }
  if (fourcc === 'VP8X') {
    if (bytes.length < 30 || (bytes[20]! & 0x02) !== 0) return undefined;
    return {
      width: (bytes[24]! | (bytes[25]! << 8) | (bytes[26]! << 16)) + 1,
      height: (bytes[27]! | (bytes[28]! << 8) | (bytes[29]! << 16)) + 1,
    };
  }
  return undefined;
}

function latin1(bytes: Uint8Array, start: number, end: number): string {
  let text = '';
  for (let index = start; index < end; index++) text += String.fromCharCode(bytes[index]!);
  return text;
}