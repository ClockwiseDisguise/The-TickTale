import { z } from 'zod';
import { STORYTELLER_SEAT } from '@ticktale/core';
import { visibleTextSchema } from '../schemas/common.js';
import { seatSchema } from './room.js';
export const roleIdSchema = z.string().min(1).max(64).regex(/^[a-z][a-z0-9_-]*$/);
export const voteVisibilitySchema = z.enum(['public', 'blind']);
export const nomineeSchema = z.union([seatSchema, z.literal(STORYTELLER_SEAT)]);
export const nominationSeats = { nominator: nomineeSchema, nominee: nomineeSchema };
export const nominationRecordSchema = z.union([z.strictObject({
  ...nominationSeats,
  visibility: voteVisibilitySchema.optional(), tallyConcealed: z.literal(true).optional(),
  // Settlement hooks may contribute negative votes; the core contract is a signed safe integer.
  votes: z.number().int(),
  result: z.enum(['passed', 'rejected']),
}), z.strictObject({
  ...nominationSeats, visibility: voteVisibilitySchema, tallyConcealed: z.literal(true),
  votes: z.never().optional(), result: z.never().optional(),
})]);

function publicClaimShape(target: z.ZodType) {
  return z.discriminatedUnion('type', [
    z.strictObject({ type: z.literal('slayer'), target: seatSchema, intentId: z.string().regex(/^[A-Za-z0-9_-]{1,100}$/) }),
    z.strictObject({ type: z.literal('moonchild'), target: seatSchema, intentId: z.string().regex(/^[A-Za-z0-9_-]{1,100}$/) }),
    z.strictObject({ type: z.literal('statement'), text: visibleTextSchema(512) }),
    z.strictObject({ type: z.literal('teamGuess'), guesses: z.array(z.strictObject({ target, team: z.enum(['minion', 'demon']) })).min(1).max(20) }),
    z.strictObject({
      type: z.literal('roleGuess'),
      ability: z.string().min(1).max(100).optional(),
      guesses: z.array(z.strictObject({ target, role: roleIdSchema })).min(1).max(20),
    }),
    z.strictObject({
      type: z.literal('custom'),
      tag: z.string().min(1).max(64).regex(/^[A-Za-z][A-Za-z0-9_-]*$/),
      text: visibleTextSchema(512).optional(),
    }),
  ]);
}

/** 写命令里的公开声明：目标只认座位号，操作者身份来自会话。 */
export const publicClaimCommandSchema = publicClaimShape(seatSchema);

export type NominationRecordDto = z.infer<typeof nominationRecordSchema>;
