/** 头像最大展示尺寸约 110px，256px 足以覆盖两倍屏；统一压成 WebP 控制存档与房间广播体积。 */
export const AVATAR_SIZE = 256;
export const AVATAR_MAX_BYTES = 32 * 1024;

const qualities = [0.82, 0.7, 0.58, 0.46] as const;

/** 优先保留尺寸；降质仍超限时缩小。PNG 回退同样遵守上限，不上传超大结果。 */
export function encodeAvatar(canvas: HTMLCanvasElement): string {
  for (const size of [AVATAR_SIZE, 192, 128]) {
    let output = canvas;
    if (size < canvas.width || size < canvas.height) {
      output = document.createElement('canvas');
      output.width = size; output.height = size;
      const context = output.getContext('2d');
      if (!context) throw new Error('无法压缩头像，请换一张图片重试');
      context.imageSmoothingEnabled = true;
      context.imageSmoothingQuality = 'high';
      context.drawImage(canvas, 0, 0, size, size);
    }
    for (const quality of qualities) {
      const encoded = output.toDataURL('image/webp', quality);
      if (!/^data:image\/(?:webp|png);base64,/.test(encoded)) throw new Error('无法生成头像，请换一张图片重试');
      if (decodedBytes(encoded) <= AVATAR_MAX_BYTES) return encoded;
      // PNG ignores quality; try the next size instead of repeating the same encoding.
      if (encoded.startsWith('data:image/png;')) break;
    }
  }
  throw new Error('头像压缩后仍然过大，请换一张图片重试');
}

function decodedBytes(dataUrl: string): number {
  const padding = dataUrl.endsWith('==') ? 2 : dataUrl.endsWith('=') ? 1 : 0;
  return (dataUrl.length - dataUrl.indexOf(',') - 1) * 3 / 4 - padding;
}
