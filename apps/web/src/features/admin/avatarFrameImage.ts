/** 与 accounts 的头像框素材上限一致：限制解码后的图片字节，而非 Data URL 长度。 */
export const AVATAR_FRAME_MAX_BYTES = 2 * 1024 * 1024;

const acceptedTypes = ['image/png', 'image/jpeg', 'image/gif', 'image/webp'] as const;
const dataUrlPattern = /^data:image\/(?:png|jpeg|gif|webp);base64,[A-Za-z0-9+/]+={0,2}$/;

/** 素材按原图保存：管理员上传的是精选素材，不做有损压缩，也保留 GIF 动画与透明通道。 */
export function validateAvatarFrameFile(file: File): string | undefined {
  if (!(acceptedTypes as readonly string[]).includes(file.type)) return '请选择 PNG、JPEG、GIF 或 WebP 格式的图片';
  if (file.size > AVATAR_FRAME_MAX_BYTES) return '图片不能超过 2MB';
  return undefined;
}

export function readAvatarFrameFile(file: File): Promise<string> {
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