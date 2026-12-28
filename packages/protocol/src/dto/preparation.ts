import { z } from 'zod';
import { identifierSchema } from '../schemas/common.js';
import { seatSchema } from './room.js';
export const TIME_FIELDS = [
  { key: 'night', label: '夜晚每人操作', min: 15, max: 120, initial: 45 },
  { key: 'chat', label: '白天公聊', min: 60, max: 600, initial: 300 },
  { key: 'nomination', label: '提名决定', min: 10, max: 120, initial: 30 },
  { key: 'debate', label: '提名对话', min: 15, max: 180, initial: 60 },
  { key: 'vote', label: '投票选择间隔', min: 5, max: 30, initial: 5 },
] as const;
export const timeKeySchema = z.enum(['night', 'chat', 'nomination', 'debate', 'vote']);
export const gameTimesSchema = z.strictObject({
  night: z.number().int().min(15).max(120), chat: z.number().int().min(60).max(600),
  nomination: z.number().int().min(10).max(120), debate: z.number().int().min(15).max(180), vote: z.number().int().min(5).max(30),
});
export const deliveryDelaySchema = z.strictObject({
  minSeconds: z.number().int().nonnegative().max(Math.floor(Number.MAX_SAFE_INTEGER / 1000)),
  maxSeconds: z.number().int().nonnegative().max(Math.floor(Number.MAX_SAFE_INTEGER / 1000)),
}).refine(value => value.minSeconds <= value.maxSeconds, 'minimum delay exceeds maximum');
export type DeliveryDelayDto = z.infer<typeof deliveryDelaySchema>;
export const aiSpeechPresetSchema = z.enum(['brisk', 'balanced', 'relaxed']);
export const aiSpeechGapRangeSchema = z.strictObject({
  minSeconds: z.number().min(0.5).max(30),
  maxSeconds: z.number().min(0.5).max(30),
}).refine(value => value.minSeconds <= value.maxSeconds, 'minimum gap exceeds maximum');
export const aiSpeechConfigSchema = z.strictObject({
  preset: aiSpeechPresetSchema,
  publicGap: aiSpeechGapRangeSchema.optional(),
  ambientGap: aiSpeechGapRangeSchema.optional(),
});
export type AiSpeechPresetDto = z.infer<typeof aiSpeechPresetSchema>;
export type AiSpeechGapRangeDto = z.infer<typeof aiSpeechGapRangeSchema>;
export type AiSpeechConfigDto = z.infer<typeof aiSpeechConfigSchema>;
const compositionSchema = z.strictObject({ townsfolk: z.number().int().nonnegative(), outsider: z.number().int().nonnegative(), minion: z.number().int().nonnegative(), demon: z.number().int().nonnegative() });
export const setupIssueSchema = z.object({ code: z.string().max(80), message: z.string().max(2000), seat: seatSchema.optional(), role: identifierSchema.optional(), team: z.string().optional(), expected: z.number().optional(), actual: z.number().optional() });
export const scriptSchema = z.strictObject({
  id: identifierSchema, name: z.string().min(1).max(128), roles: z.array(identifierSchema).min(1).max(100),
  minPlayers: seatSchema, maxPlayers: seatSchema,
});
export const setupSchema = z.strictObject({
  confirmRoutineActions: z.boolean().optional(),
  deliveryDelay: deliveryDelaySchema,
  aiSpeech: aiSpeechConfigSchema.default((): AiSpeechConfigDto => ({ preset: 'balanced' })),
  times: gameTimesSchema.optional(),
  script: scriptSchema.nullable(), seatCount: seatSchema,
  readiness: z.strictObject({ scriptSelected: z.boolean(), seatCountInRange: z.boolean(), allSeatsOccupied: z.boolean(), allSeatsPreset: z.boolean(), assignmentValid: z.boolean(), canStart: z.boolean() }),
});
const rolePresetSchema = z.strictObject({ seat: seatSchema, role: identifierSchema,
  choices: z.record(identifierSchema, identifierSchema).optional(),
  outsiderAdjustment: z.number().int().optional(),
});
/** Only sent on formal distribution; preparation edits stay in the browser. */
export const startConfigurationSchema = z.strictObject({
  seatCount: seatSchema, script: scriptSchema, times: gameTimesSchema,
  rolePresets: z.array(rolePresetSchema).min(1).max(20),
  reservedMinion: z.literal('marionette').optional(),
});
export type StartConfigurationDto = z.infer<typeof startConfigurationSchema>;
export const configurationSchema = z.strictObject({
  ...setupSchema.shape,
  reservedMinion: startConfigurationSchema.shape.reservedMinion,
  canReserveMarionette: z.boolean().optional(),
  distribution: z.strictObject({ current: compositionSchema, target: compositionSchema.nullable() }).optional(),
  setupIssues: z.array(setupIssueSchema).max(200).optional(),
  presetCandidates: z.array(z.strictObject({ seat: seatSchema, roles: z.array(identifierSchema).max(100) })).max(20).optional(),
  rolePresets: z.array(rolePresetSchema.extend({
    outsiderAdjustmentOptions: z.array(z.number().int()).optional(),
    requirements: z.array(z.strictObject({ kind: z.literal('seat').optional(), optional: z.literal(true).optional(), id: identifierSchema, prompt: z.string().max(8000), candidates: z.array(identifierSchema).max(100), value: identifierSchema.optional() })).max(100),
  })).max(20),
  pendingChoices: z.array(z.strictObject({ seat: seatSchema, requirementId: identifierSchema, prompt: z.string().max(8000) })).max(100),
});
export type SetupDto = z.infer<typeof setupSchema>;
export type ConfigurationDto = z.infer<typeof configurationSchema>;
export type ScriptDto = z.infer<typeof scriptSchema>;
