import { z } from 'zod';
import { snapshotSchema } from '../dto/game.js';
import { clientRequestSchema } from '../envelope.js';
import { identifierSchema } from '../schemas/common.js';

export const simulationActorSchema = z.strictObject({
  id: identifierSchema, name: z.string().min(1).max(24), seat: z.number().int().min(1).max(20).nullable(), storyteller: z.boolean(),
});
export const simulationModeSchema = z.enum(['manual', 'ai-storyteller']);
export type SimulationMode = z.infer<typeof simulationModeSchema>;
export const simulationCreateSchema = z.strictObject({ mode: simulationModeSchema.default('manual') });
export const simulationStateSchema = z.strictObject({
  id: identifierSchema,
  mode: simulationModeSchema.default('manual'),
  hostId: identifierSchema,
  actors: z.array(simulationActorSchema).max(64),
  snapshot: snapshotSchema,
  clockNow: z.number().int().nonnegative(),
  tasks: z.array(z.strictObject({ id: z.string().min(1).max(200), actorId: identifierSchema, label: z.string().max(200), panel: z.enum(['role', 'decisions', 'vote']).optional(), action: z.literal('progress').optional() })).max(100),
});
export const simulationOperationSchema = z.discriminatedUnion('type', [
  z.strictObject({ type: z.literal('snapshot'), actorId: identifierSchema.optional() }),
  z.strictObject({ type: z.literal('request'), actorId: identifierSchema, request: clientRequestSchema }),
  z.strictObject({ type: z.literal('advance'), seconds: z.number().int().min(1).max(600), actorId: identifierSchema.optional() }),
  z.strictObject({ type: z.literal('progress'), taskId: z.string().min(1).max(200), actorId: identifierSchema.optional() }),
  z.strictObject({ type: z.literal('restart') }),
]);
export const simulationResponseSchema = z.strictObject({ state: simulationStateSchema.nullable(), result: z.unknown().optional() });
export type SimulationState = z.infer<typeof simulationStateSchema>;
export type SimulationOperation = z.infer<typeof simulationOperationSchema>;
export type SimulationResponse = z.infer<typeof simulationResponseSchema>;
