import { z } from 'zod';
import { apiErrorCodeSchema as productionApiErrorCodeSchema } from './errors.js';

/** Prototype-specific failures extend the current safe public account/room errors. */
export const apiErrorCodeSchema = z.enum([
  ...productionApiErrorCodeSchema.options,
  'game-busy', 'invalid-game', 'invalid-decision', 'stale-vote',
]);
export const apiErrorSchema = z.strictObject({ code: apiErrorCodeSchema, message: z.string().min(1).max(256) });
export const errorResponseSchema = z.strictObject({ error: apiErrorSchema });
export type ApiErrorCode = z.infer<typeof apiErrorCodeSchema>;
export type ApiError = z.infer<typeof apiErrorSchema>;
