import { z } from 'zod';
import { snapshotSchema } from '../dto/game.js';
import { chatMessagePayloadSchema } from '../dto/chat.js';
import { clientRequestSchema } from '../envelope.js';
import { identifierSchema } from '../schemas/common.js';

const afterChat = z.number().int().nonnegative().optional();
export const soloGameOperationSchema = z.discriminatedUnion('type', [
  z.strictObject({ type: z.literal('snapshot'), afterChat }),
  z.strictObject({ type: z.literal('request'), request: clientRequestSchema, afterChat }),
  z.strictObject({ type: z.literal('restart') }),
  z.strictObject({ type: z.literal('typing'), channel: z.literal('public') }),
]);
export const soloGameStateSchema = z.strictObject({
  id: identifierSchema,
  playerId: identifierSchema,
  snapshot: snapshotSchema,
  clockNow: z.number().int().nonnegative(),
  chatCursor: z.number().int().nonnegative(),
  chatEvents: z.array(chatMessagePayloadSchema).max(100),
});
export const soloGameResponseSchema = z.strictObject({ state: soloGameStateSchema.nullable(), result: z.unknown().optional() });
export type SoloGameOperation = z.infer<typeof soloGameOperationSchema>;
export type SoloGameState = z.infer<typeof soloGameStateSchema>;
export type SoloGameResponse = z.infer<typeof soloGameResponseSchema>;
