import { z } from 'zod';
import { identifierSchema, timestampSchema } from '../schemas/common.js';

const status = z.enum(['pending', 'succeeded', 'failed', 'cancelled']);
const actorKind = z.enum(['player', 'storyteller']);
const numberParam = z.union([z.string().regex(/^\d+$/).transform(Number), z.number()]).pipe(timestampSchema);
const textParam = z.string().min(1).max(256);
export const llmRequestListQuerySchema = z.strictObject({
  limit: numberParam.pipe(z.number().min(1).max(100)).default(25),
  gameId: identifierSchema.optional(), actorId: identifierSchema.optional(), actorKind: actorKind.optional(),
  roleId: textParam.optional(), seat: numberParam.pipe(z.number().positive()).optional(), task: textParam.optional(),
  model: textParam.optional(), status: status.optional(), startedFrom: numberParam.optional(), startedTo: numberParam.optional(),
  afterStartedAt: numberParam.optional(), afterAttemptId: identifierSchema.optional(),
}).refine(q => (q.afterStartedAt === undefined) === (q.afterAttemptId === undefined), 'incomplete cursor')
  .refine(q => q.startedFrom === undefined || q.startedTo === undefined || q.startedFrom <= q.startedTo, 'invalid time range');
export const llmRequestMetadataSchema = z.strictObject({
  attemptId: identifierSchema, requestId: z.string(), kind: z.enum(['initial', 'repair', 'fallback']),
  gameId: identifierSchema, roomId: identifierSchema, actorId: identifierSchema, actorKind, roleId: z.string().nullable(),
  seat: z.number().int().positive().nullable(), day: timestampSchema, task: z.string(), model: z.string(),
  provider: z.string().nullable(),
  startedAt: timestampSchema, completedAt: timestampSchema.nullable(), durationMs: timestampSchema.nullable(),
  promptDigest: z.string().nullable(), contentDigest: z.string().nullable(), status,
  usage: z.strictObject({ inputTokens: timestampSchema, outputTokens: timestampSchema, cachedInputTokens: timestampSchema.optional() }).nullable(),
  parseStatus: z.enum(['pending', 'succeeded', 'failed', 'skipped', 'interrupted']),
  executionStatus: z.enum(['unknown', 'accepted', 'rejected', 'cancelled', 'expired', 'silent']), expired: z.boolean(),
});
export const llmRequestDetailSchema = llmRequestMetadataSchema.extend({
  requestBody: z.string().nullable(), responseBody: z.string().nullable(), responseText: z.string().nullable(),
  error: z.strictObject({ code: z.string(), message: z.string().optional() }).nullable(),
  parsedResult: z.unknown(), executionResult: z.unknown(),
});
export const llmRequestListSchema = z.strictObject({ items: z.array(llmRequestMetadataSchema).max(100),
  nextCursor: z.strictObject({ startedAt: timestampSchema, attemptId: identifierSchema }).nullable() });
export type LlmRequestListQueryDto = z.infer<typeof llmRequestListQuerySchema>;
export type LlmRequestMetadataDto = z.infer<typeof llmRequestMetadataSchema>;
export type LlmRequestListDto = z.infer<typeof llmRequestListSchema>;
export type LlmRequestDetailDto = z.infer<typeof llmRequestDetailSchema>;

export const llmUsageSummarySchema = z.strictObject({
  requestCount: timestampSchema, succeededCount: timestampSchema, failedCount: timestampSchema,
  cancelledCount: timestampSchema, pendingCount: timestampSchema, usageReportedCount: timestampSchema,
  inputTokens: timestampSchema, outputTokens: timestampSchema, cacheReportedCount: timestampSchema,
  cacheEligibleInputTokens: timestampSchema, cachedInputTokens: timestampSchema, models: z.array(z.string()),
});
export type LlmUsageSummaryDto = z.infer<typeof llmUsageSummarySchema>;
