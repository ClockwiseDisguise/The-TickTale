/** 从 PNG / WebP 文件头解析源图像素尺寸；只服务于需要服务端尺寸的素材。 */

export interface ImageSize {
  readonly width: number;
  readonly height: number;
}

export function pngImageSize(bytes: Buffer): ImageSize | undefined {
  if (bytes.length < 24 || bytes.toString('latin1', 12, 16) !== 'IHDR') return undefined;
  return { width: bytes.readUInt32BE(16), height: bytes.readUInt32BE(20) };
}

/** WebP 三种帧头的尺寸位置不同；动画素材无法按静态图使用，带动画标志的 VP8X 直接拒绝。 */
export function webpImageSize(bytes: Buffer): ImageSize | undefined {
  if (bytes.length < 21) return undefined;
  const fourcc = bytes.toString('latin1', 12, 16);
  if (fourcc === 'VP8 ') {
    if (bytes.length < 30 || bytes[23] !== 0x9d || bytes[24] !== 0x01 || bytes[25] !== 0x2a) return undefined;
    return { width: bytes.readUInt16LE(26) & 0x3fff, height: bytes.readUInt16LE(28) & 0x3fff };
  }
  if (fourcc === 'VP8L') {
    if (bytes.length < 25 || bytes[20] !== 0x2f) return undefined;
    const bits = bytes.readUInt32LE(21);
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
