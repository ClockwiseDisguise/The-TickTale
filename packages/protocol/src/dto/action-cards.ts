import { z } from 'zod';
import { CARD_STATUS_KEYS, gameInformationSchema } from '@ticktale/core';
import { identifierSchema, timestampSchema } from '../schemas/common.js';
import { seatSchema } from './room.js';

const causalId = z.string().min(1).max(4096);
export const confirmationPolicySchema = z.enum(['routine', 'required']);
export const choicePresentationSchema = z.strictObject({
  choiceOperation: z.enum(['exchange', 'kill']).optional(),
  choiceIndex: z.number().int().min(1).max(20).optional(),
  choiceTotal: z.number().int().min(1).max(20).optional(),
});
export const actionPresentationRefSchema = z.strictObject({
  actionId: causalId, parentActionId: causalId.optional(), groupId: causalId,
  stepIndex: z.number().int().nonnegative().safe(),
});
export const phaseKeySchema = z.string().regex(/^[ND][1-9]\d*$/).transform(value => value as `N${number}` | `D${number}`);
export const phaseCompletionSchema = z.strictObject({
  phaseKey: phaseKeySchema, publicationId: causalId, completedAt: timestampSchema,
});
export const cardContentSchema = z.discriminatedUnion('type', [
  z.strictObject({ type: z.literal('selection'), seats: z.array(seatSchema).max(20), roles: z.array(identifierSchema).max(100), prompt: z.string().max(8000).optional() }),
  z.strictObject({ type: z.literal('information'), message: gameInformationSchema }),
  z.strictObject({ type: z.literal('statement'), text: z.string().max(8000) }),
  z.strictObject({ type: z.literal('status'), key: z.enum(CARD_STATUS_KEYS), targets: z.array(seatSchema).max(20).optional(), roles: z.array(identifierSchema).max(100).optional() }),
  z.strictObject({ type: z.literal('grimoireReceipt'), displayedAt: timestampSchema.optional(), completed: z.boolean() }),
]);
export const storytellerCardDetailsSchema = z.strictObject({
  questionKind: z.enum(['choose', 'storyteller']).optional(), questionType: z.string().min(1).max(100).optional(),
  sourceSeat: seatSchema.optional(), recipientSeat: seatSchema.optional(), sourceRoleId: identifierSchema.optional(), actualRoleId: identifierSchema.optional(),
  reference: z.json().optional(), registration: z.json().optional(), actualResult: z.json().optional(),
  relatedEvents: z.array(z.json()).max(100).optional(),
  specialHints: z.array(z.string().max(4096)).max(100).optional(), confirmationPolicy: confirmationPolicySchema.optional(),
});
const cardBase = {
  ...choicePresentationSchema.shape,
  grantedByOther: z.literal(true).optional(),
  eventId: z.string().min(1).max(200).optional(),
  ...actionPresentationRefSchema.shape, cardId: causalId, phaseKey: phaseKeySchema,
  family: z.enum(['target', 'value', 'review', 'editor', 'result']),
  stage: z.enum(['waitingPlayer', 'editing', 'submitting', 'accepted', 'awaitingRuling', 'settled', 'completed', 'delivered', 'skipped', 'failed']),
  actorSeat: seatSchema.optional(), displayRoleId: identifierSchema.optional(), revision: z.number().int().nonnegative().safe(),
  canSubmit: z.boolean(), decisionId: z.string().min(1).max(200).optional(), content: cardContentSchema,
};
export const actionCardSchema = z.discriminatedUnion('viewer', [
  z.strictObject({ ...cardBase, viewer: z.literal('player') }),
  z.strictObject({ ...cardBase, viewer: z.literal('storyteller'), storytellerDetails: storytellerCardDetailsSchema }),
]).superRefine((card, ctx) => {
  if (card.choiceIndex !== undefined && card.choiceTotal !== undefined && card.choiceIndex > card.choiceTotal)
    ctx.addIssue({ code: 'custom', message: 'choice index exceeds the announced total' });
  if (card.canSubmit !== (card.decisionId !== undefined)
    || (['accepted', 'settled', 'completed', 'delivered', 'skipped', 'failed'].includes(card.stage) && card.canSubmit)
    || (card.viewer === 'player' && ['settled', 'awaitingRuling'].includes(card.stage))) {
    ctx.addIssue({ code: 'custom', message: 'inconsistent actionable card or viewer state' });
  }
});
export type ActionCardDto = z.infer<typeof actionCardSchema>;
export type CardContentDto = z.infer<typeof cardContentSchema>;
export type PhaseCompletionDto = z.infer<typeof phaseCompletionSchema>;
export type ActionPresentationRefDto = z.infer<typeof actionPresentationRefSchema>;
