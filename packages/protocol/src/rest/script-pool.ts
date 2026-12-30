import { z } from 'zod';
import { identifierSchema, timestampSchema, visibleTextSchema } from '../schemas/common.js';
import { customScriptRoleIdSchema } from '../dto/script.js';
import { createCustomScriptRequestSchema } from './scripts.js';

export const POOL_PAGE_SIZE = 12;
export const POOL_DESCRIPTION_MAX = 160;
export const scriptReportReasons = { spam: '广告或刷屏', abuse: '不当内容', credit: '署名或来源有误', other: '其他问题' };
const reason = z.enum(['spam', 'abuse', 'credit', 'other']);
const revision = z.number().int().positive();
const description = z.union([z.literal(''), visibleTextSchema(POOL_DESCRIPTION_MAX)]);
const target = { id: identifierSchema, revision };

export const scriptPoolActionSchema = z.discriminatedUnion('action', [
  z.strictObject({
    action: z.literal('publish'), sourceId: identifierSchema, sourceUpdatedAt: timestampSchema,
    previous: z.number().int().nonnegative(), restoring: z.boolean().optional(), description,
  }),
  z.strictObject({ action: z.literal('collect'), ...target }),
  z.strictObject({ action: z.literal('withdraw'), ...target }),
  z.strictObject({ action: z.literal('takedown'), ...target }),
  z.strictObject({ action: z.literal('report'), ...target, reason }),
  z.strictObject({ action: z.literal('dismiss'), ...target }),
]);
export const scriptPoolQuerySchema = z.strictObject({
  q: visibleTextSchema(64).optional(),
  role: customScriptRoleIdSchema.optional(),
  players: z.number().int().min(5).max(15).optional(),
  sort: z.enum(['newest', 'popular']).default('newest'),
  scope: z.enum(['all', 'mine', 'reported']).default('all'),
  offset: z.number().int().nonnegative().default(0),
});
const item = z.strictObject({
  ...target, description, publishedAt: timestampSchema,
  snapshot: createCustomScriptRequestSchema.extend({
    author: z.string(), publisher: z.string(), playable: z.array(z.number().int().min(5).max(15)).min(1).max(11),
  }),
  mine: z.boolean(), collected: z.boolean(), collections: z.number().int().nonnegative(),
  reported: z.boolean(), reports: z.partialRecord(reason, z.number().int().positive()).optional(),
});
export const scriptPoolPageSchema = z.strictObject({ items: z.array(item).max(POOL_PAGE_SIZE), more: z.boolean() });
export type ScriptPoolQuery = z.infer<typeof scriptPoolQuerySchema>;
export type ScriptPoolAction = z.infer<typeof scriptPoolActionSchema>;
export type ScriptPoolItem = z.infer<typeof item>;
export type ScriptPoolPage = z.infer<typeof scriptPoolPageSchema>;
