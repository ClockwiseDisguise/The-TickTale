import { z } from 'zod';
import { identifierSchema } from '../schemas/common.js';
import { seatSchema } from './room.js';
export const scriptSchema = z.strictObject({
  id: identifierSchema, name: z.string().min(1).max(128), roles: z.array(identifierSchema).min(1).max(100),
  minPlayers: seatSchema, maxPlayers: seatSchema,
});
export const setupSchema = z.strictObject({
  script: scriptSchema.nullable(), seatCount: seatSchema,
  readiness: z.strictObject({ scriptSelected: z.boolean(), seatCountInRange: z.boolean(), allSeatsOccupied: z.boolean(), allSeatsPreset: z.boolean(), assignmentValid: z.boolean(), canStart: z.boolean() }),
});
export const configurationSchema = z.strictObject({
  ...setupSchema.shape,
  rolePresets: z.array(z.strictObject({ seat: seatSchema, role: identifierSchema,
    choices: z.record(identifierSchema, identifierSchema).optional(),
    requirements: z.array(z.strictObject({ id: identifierSchema, prompt: z.string().max(8000), candidates: z.array(identifierSchema).max(100), value: identifierSchema.optional() })).max(100),
  })).max(20),
  pendingChoices: z.array(z.strictObject({ seat: seatSchema, requirementId: identifierSchema, prompt: z.string().max(8000) })).max(100),
});
export type SetupDto = z.infer<typeof setupSchema>;
export type ConfigurationDto = z.infer<typeof configurationSchema>;
export type ScriptDto = z.infer<typeof scriptSchema>;
