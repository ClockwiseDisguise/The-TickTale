import { z } from 'zod';
import { journalEntrySchema } from '@ticktale/core';
import { identifierSchema, roomCodeSchema, timestampSchema } from '../schemas/common.js';
import { gameAlignmentSchema } from '../dto/stats.js';

const source = z.enum(['room', 'simulation', 'live-storytelling', 'result']);
const roster = z.enum(['human', 'mixed', 'ai']);
const storytellerType = z.enum(['human', 'ai', 'unknown']);
const status = z.enum(['running', 'finished', 'interrupted']);
export const gameInterruptionReasonSchema = z.enum([
  'guest-exit', 'guest-expired', 'restart', 'save-switch', 'save-delete', 'server-restart', 'error',
]);
export const gameInterruptionFilterSchema = gameInterruptionReasonSchema.or(z.literal('unknown'));
const scope = z.enum(['visible', 'full']);
const queryNumber = z.union([z.string().regex(/^\d+$/).transform(Number), z.number()]).pipe(timestampSchema);
const queryFlag = z.enum(['true', 'false']).transform(value => value === 'true');
const period = z.enum(['today', 'yesterday', 'week', 'month']);
const identity = z.enum(['account', 'with-guests', 'guest', 'mixed']);
const dates = { fromDate: z.iso.date().optional(), toDate: z.iso.date().optional() };
export const analyticsQuerySchema = z.strictObject({
  ...dates, period: period.optional(), source: z.enum(['room', 'live-storytelling', 'simulation']).optional(),
  identity: identity.optional(),
});
export const detailBreakdown = {
  dealt: queryFlag.optional(), stage: z.enum(['ready', 'night', 'first', 'deep', 'unknown', 'day', 'finalThree',
    'openThree', 'nominated', 'settledLong', 'withVoice']).optional(),
  alive: queryNumber.pipe(z.number().max(20)).optional(),
  minDay: queryNumber.pipe(z.number().max(9999)).optional(),
  span: z.enum(['short', 'brief', 'medium', 'long', 'extended', 'marathon', 'unknown']).optional(),
  activity: z.enum(['none', 'once', 'multiple', 'unknown']).optional(),
  script: z.string().max(256).optional(), role: identifierSchema.optional(),
  seats: queryNumber.pipe(z.number().min(1).max(20)).optional(),
};
export const gameRecordListQuerySchema = z.strictObject({
  ...dates, ...detailBreakdown, period: period.optional(), roomId: roomCodeSchema.optional(),
  identity: identity.optional(),
  query: z.string().trim().max(64).optional(),
  limit: queryNumber.pipe(z.number().min(1).max(100)).default(25), source: source.optional(), roster: roster.optional(),
  storytellerType: storytellerType.optional(), status: status.optional(), favorites: queryFlag.optional(),
  interruptionReason: gameInterruptionFilterSchema.optional(),
  afterAt: queryNumber.optional(), afterGameId: identifierSchema.optional(),
}).refine(q => (q.afterAt === undefined) === (q.afterGameId === undefined), 'incomplete game cursor');
export const gameRecordEventsQuerySchema = z.strictObject({
  limit: queryNumber.pipe(z.number().min(1).max(200)).default(100), scope: scope.optional(), afterOrder: queryNumber.optional(),
}).refine(q => (q.scope === undefined) === (q.afterOrder === undefined), 'incomplete event cursor');

const summarySchema = z.strictObject({
  gameId: identifierSchema, roomId: identifierSchema.nullable(), title: z.string().nullable(), source, roster, storytellerType,
  startedAt: timestampSchema.nullable(), status, endedAt: timestampSchema.nullable(), winner: gameAlignmentSchema.nullable(),
  revealed: z.boolean(), incomplete: z.boolean(),
});
export const adminGameRecordSummarySchema = summarySchema.extend({
  voiceMembers: timestampSchema.optional(),
  depth: z.strictObject({
    day: timestampSchema, night: z.boolean(), nominations: timestampSchema, votes: timestampSchema,
    executions: timestampSchema, alive: timestampSchema.nullable(), reachedThree: z.boolean(),
  }).optional(),
  activity: z.strictObject({ bins: z.record(z.string().regex(/^\d+$/), timestampSchema), lastAt: timestampSchema.nullable() }).optional(),
  interruptionReason: gameInterruptionReasonSchema.optional(),
  scriptName: z.string().optional(), seatCount: z.number().int().positive().optional(), progress: z.string().optional(),
  guest: z.strictObject({
    identity: z.enum(['guest', 'mixed']), codes: z.array(z.string()),
  }).optional(),
  starterDisplayName: z.string().nullish(), starterUsername: z.string().nullish(),
});
export const gameRecordSummarySchema = summarySchema.extend({ favorited: z.boolean(), canFavorite: z.boolean() });
export const gameRecordParticipantSchema = z.strictObject({
  actorId: z.string(), kind: z.enum(['player', 'storyteller', 'controller']), actorType: z.enum(['ai', 'human', 'simulated']),
  accountId: identifierSchema.nullable(), seat: z.number().int().positive().nullable(), displayName: z.string().nullable(),
  role: z.string().nullable(), alignment: gameAlignmentSchema.nullable(), alive: z.boolean().nullable(), won: z.boolean().nullable(),
});
const participants = z.array(gameRecordParticipantSchema);
export const gameRecordDetailSchema = gameRecordSummarySchema.extend({ participants });
export const adminGameRecordDetailSchema = adminGameRecordSummarySchema.extend({
  participants,
});
const nextCursor = z.strictObject({ at: timestampSchema, gameId: identifierSchema }).nullable();
export const gameRecordListSchema = z.strictObject({ items: z.array(gameRecordSummarySchema).max(100), nextCursor });
export const adminGameRecordListSchema = z.strictObject({ items: z.array(adminGameRecordSummarySchema).max(100), nextCursor });
const chatEntry = z.strictObject({
  seq: timestampSchema, at: timestampSchema, body: z.string(), sender: z.strictObject({ accountId: identifierSchema, displayName: z.string() }),
});
const event = z.strictObject({
  id: z.string(), order: timestampSchema, payload: z.discriminatedUnion('kind', [
    z.strictObject({ kind: z.literal('journal'), entry: journalEntrySchema }), z.strictObject({ kind: z.literal('chat'), entry: chatEntry }),
  ]),
});
export const gameRecordEventsSchema = z.strictObject({
  scope, items: z.array(event).max(200), nextCursor: z.strictObject({ scope, order: timestampSchema }).nullable(),
});
export type GameRecordSummaryDto = z.infer<typeof gameRecordSummarySchema>;
export type GameRecordDetailDto = z.infer<typeof gameRecordDetailSchema>;
export type GameRecordListDto = z.infer<typeof gameRecordListSchema>;
export type AdminGameRecordSummaryDto = z.infer<typeof adminGameRecordSummarySchema>;
export type AdminGameRecordDetailDto = z.infer<typeof adminGameRecordDetailSchema>;
export type AdminGameRecordListDto = z.infer<typeof adminGameRecordListSchema>;
export type GameRecordEventsDto = z.infer<typeof gameRecordEventsSchema>;
export type GameRecordListQuery = z.infer<typeof gameRecordListQuerySchema>;
export type GameRecordEventsQuery = z.infer<typeof gameRecordEventsQuerySchema>;
