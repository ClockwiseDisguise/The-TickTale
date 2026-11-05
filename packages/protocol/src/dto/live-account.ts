import { z } from 'zod';
import { identifierSchema, timestampSchema, visibleTextSchema } from '../schemas/common.js';
import { avatarDataUrlSchema } from './account.js';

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
