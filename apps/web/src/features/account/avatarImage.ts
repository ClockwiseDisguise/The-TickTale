/** 头像最大展示尺寸约 110px，256px 足以覆盖两倍屏；统一压成 WebP 控制存档与房间广播体积。 */
export const AVATAR_SIZE = 256;
export const AVATAR_MAX_BYTES = 64 * 1024;

const qualities = [0.82, 0.7, 0.58, 0.46] as const;

/** 按体积上限逐级降质；WebP 不可用时浏览器会回退 PNG，仍可正常保存。 */
export function encodeAvatar(canvas: HTMLCanvasElement): string {
  let encoded = canvas.toDataURL('image/webp', qualities[0]);
  for (const quality of qualities.slice(1)) {
    if (decodedBytes(encoded) <= AVATAR_MAX_BYTES) break;
    encoded = canvas.toDataURL('image/webp', quality);
  }
  return encoded;
}

function decodedBytes(dataUrl: string): number {
  return Math.ceil((dataUrl.length - dataUrl.indexOf(',') - 1) * 3 / 4);
}
