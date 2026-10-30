import { z } from 'zod';
import { identifierSchema, timestampSchema, visibleTextSchema } from '../schemas/common.js';

/** 解码上限 2MB 的 base64 再加前缀后的长度；只做网络层体积兜底，格式与文件头由 accounts 裁定。 */
export const AVATAR_DATA_URL_MAX_LENGTH = 2_800_000;
export const avatarDataUrlSchema = z.string().max(AVATAR_DATA_URL_MAX_LENGTH)
  .regex(/^data:image\/(?:png|jpeg|gif|webp);base64,[A-Za-z0-9+/]+={0,2}$/);

/** 严格白名单：误把 Account 直接交给网络层时，密码摘要等额外字段会使校验失败。 */
export const accountProfileSchema = z.strictObject({
  id: identifierSchema,
  username: z.string().regex(/^[a-z][a-z0-9_]{2,31}$/),
  email: z.string().min(3).max(254),
  displayName: visibleTextSchema(24),
  avatar: avatarDataUrlSchema.nullable(),
  createdAt: timestampSchema,
});

export type AccountProfileDto = z.infer<typeof accountProfileSchema>;
