import { z } from 'zod';
import { gameSchema, snapshotSchema } from '../dto/game.js';
import { configurationSchema, startConfigurationSchema } from '../dto/preparation.js';
import { seatSchema } from '../dto/room.js';
import { clientRequestSchema, storedClientRequestSchema } from '../envelope.js';
import { identifierSchema, visibleTextSchema } from '../schemas/common.js';

export const simulationActorSchema = z.strictObject({
  id: identifierSchema, name: visibleTextSchema(24), seat: seatSchema.nullable(), storyteller: z.boolean(),
});
export const simulationModeSchema = z.enum(['manual', 'live-storytelling']);
export type SimulationMode = z.infer<typeof simulationModeSchema>;
export const simulationCreateSchema = z.strictObject({ mode: simulationModeSchema.default('manual') });
export const guestStoryOpenSchema = simulationCreateSchema.extend({ hadProgress: z.boolean().optional() });
export const liveDraftSchema = startConfigurationSchema.extend({
  script: startConfigurationSchema.shape.script.nullable(),
  rolePresets: z.array(startConfigurationSchema.shape.rolePresets.element).max(20),
  seatIds: z.array(identifierSchema).max(20).optional(),
});
export type LiveDraft = z.infer<typeof liveDraftSchema>;
const saveName = z.string().trim().min(1).max(32).regex(/^[^\p{Cc}\p{Cf}]+$/u);
const saveKey = { id: identifierSchema, version: z.number().int().positive() };
export const liveSaveSummarySchema = z.strictObject({
  ...saveKey, name: saveName, scriptName: z.string().nullable(), seatCount: seatSchema, phase: z.string(),
  finished: z.boolean(), createdAt: z.number().int().nonnegative(), updatedAt: z.number().int().nonnegative(),
});
export type LiveSaveSummary = z.infer<typeof liveSaveSummarySchema>;
export const liveSaveListSchema = z.strictObject({ items: z.array(liveSaveSummarySchema) });
export const liveSaveCommandSchema = z.discriminatedUnion('type', [
  z.strictObject({ type: z.literal('new') }),
  z.strictObject({ type: z.literal('open'), ...saveKey }),
  z.strictObject({ type: z.literal('copy'), ...saveKey }),
  z.strictObject({ type: z.literal('rename'), ...saveKey, name: saveName }),
  z.strictObject({ type: z.literal('delete'), ...saveKey }),
]);
export type LiveSaveCommand = z.infer<typeof liveSaveCommandSchema>;
const liveUndoStepSchema = z.strictObject({
  step: z.number().int().nonnegative(), phase: z.string(), label: z.string(), detail: z.string().optional(),
  actionId: z.string().optional(), stepIndex: z.number().int().nonnegative().optional(),
  caution: z.enum(['public', 'death', 'vote']).optional(),
});
export type LiveUndoStep = z.infer<typeof liveUndoStepSchema>;
const drawMember = z.strictObject({seat: seatSchema, name: z.string(), role: identifierSchema, face: identifierSchema});
const drawReview = z.strictObject({
  demon: drawMember, puppet: z.boolean(), distribution: configurationSchema.shape.distribution,
  options: z.array(z.strictObject({
    key: z.number().int().nonnegative(), left: z.number().int().positive().optional(), assignments: z.array(drawMember),
  })).min(1),
});
export type DrawReview = z.infer<typeof drawReview>;
const playerNickname = z.string().max(256).refine(value => !/[\p{Cc}\p{Cf}\p{Cs}\p{Zl}\p{Zp}]/u.test(value))
  .transform(value => value.trim().normalize('NFC')).pipe(visibleTextSchema(24).or(z.literal('')));
const drawAction = z.discriminatedUnion('kind', [
  z.strictObject({kind:z.literal('begin'), cards:z.array(startConfigurationSchema.shape.rolePresets.element.omit({seat:true})).min(5).max(15),
    mode:z.strictObject({baby:z.boolean().optional(), reserve:z.boolean().optional()})}),
  z.strictObject({kind:z.literal('turn')}),
  z.strictObject({kind:z.literal('pick'), seat:seatSchema, name:playerNickname, index:z.number().int().min(0).max(14)}),
  z.strictObject({kind:z.literal('face'), seat:seatSchema}),
  z.strictObject({kind:z.literal('hide'), seat:seatSchema}),
  z.strictObject({kind:z.literal('return')}),
  z.strictObject({kind:z.literal('confirm'), choice:z.number().int().nonnegative()}),
  z.strictObject({kind:z.literal('informed'), count:z.number().int().min(0).max(15)}),
  z.strictObject({kind:z.literal('rewind')}),
]);
export type DrawAction = z.infer<typeof drawAction>;
export const simulationStateSchema = z.strictObject({
  id: identifierSchema,
  mode: simulationModeSchema.default('manual'),
  hostId: identifierSchema,
  actors: z.array(simulationActorSchema).max(64),
  snapshot: snapshotSchema,
  /** Presenter-only reminders. Never part of a player's information history. */
  wakeCues: z.array(z.strictObject({
    actionId: z.string().min(1).max(4096), observers: z.array(seatSchema).max(20), waking: z.array(seatSchema).max(20),
  })).optional(),
  /** Only the selected observer gets the visible seats, never a host action or answer. */
  nightObservation: z.strictObject({
    seat: seatSchema, night: z.number().int().positive(), open: z.boolean(), complete: z.boolean(),
    awake: z.array(seatSchema).max(20), together: z.array(seatSchema).max(20),
    seen: z.array(z.strictObject({ seat: seatSchema, targets: z.array(seatSchema) })),
  }).optional(),
  liveSave: liveSaveSummarySchema.optional(),
  liveUndo: z.array(liveUndoStepSchema).optional(),
  liveDraft: liveDraftSchema.optional(),
  liveDraw: z.strictObject({ version:z.number().int().positive(), review:drawReview.optional(),
    choice:z.number().int().nonnegative().optional(), informed:z.array(seatSchema).optional() }).optional(),
  liveLocked: z.boolean().optional(),
  livePinSet: z.boolean().optional(),
  liveGrantId: identifierSchema.optional(),
  liveDay: z.array(z.strictObject({
    self: gameSchema.shape.self.unwrap(), butlerVote: gameSchema.shape.butlerVote,
  })).max(20).optional(),
  clockNow: z.number().int().nonnegative(),
  tasks: z.array(z.strictObject({ id: z.string().min(1).max(200), actorId: identifierSchema, label: z.string().max(200),
    hideActor: z.literal(true).optional(), panel: z.enum(['role', 'decisions', 'vote']).optional(), action: z.literal('progress').optional() })).max(100),
});
const pinSchema = z.string().regex(/^\d{4}$/);
const version = { expectedVersion: z.number().int().positive().optional() };
function createSimulationOperationSchema(requestSchema: typeof clientRequestSchema | typeof storedClientRequestSchema) {
  return z.discriminatedUnion('type', [
  z.strictObject({ type: z.literal('prepare'), draft: liveDraftSchema, ...version }),
  z.strictObject({ type: z.literal('draw'), action: drawAction, ...version }),
  z.strictObject({ type: z.literal('lock'), pin: pinSchema.optional(), ...version }),
  z.strictObject({ type: z.literal('undo'), step: z.number().int().nonnegative(), expectedVersion: z.number().int().positive() }),
  z.strictObject({ type: z.literal('unlock'), pin: pinSchema.optional(), password: z.string().min(1).max(256).optional() })
    .refine(input => (input.pin === undefined) !== (input.password === undefined)),
  z.strictObject({ type: z.literal('snapshot'), actorId: identifierSchema.optional() }),
  z.strictObject({ type: z.literal('nightEyes'), actorId: identifierSchema, open: z.boolean(), night: z.number().int().positive() }),
  z.strictObject({ type: z.literal('request'), actorId: identifierSchema, request: requestSchema, expectedCursor: z.number().int().min(0).max(19).optional(), ...version }),
  z.strictObject({ type: z.literal('act'), seat: seatSchema, request: requestSchema, ...version,
    recordBluff: z.literal(true).optional(),
    expectedStage: z.strictObject({
      day: z.number().int().positive(), stage: gameSchema.shape.dayStage.unwrap(),
      voteId: z.string().min(1).max(200).optional(), cursor: z.number().int().min(0).max(20).optional(),
    }).optional(),
  }),
  z.strictObject({ type: z.literal('rename'), ...version, memberId: identifierSchema, name: playerNickname }),
  z.strictObject({ type: z.literal('reveal'), seat: seatSchema, ...version }),
  z.strictObject({
    type: z.literal('finishVote'), ...version, voteId: z.string().min(1).max(200),
    expectedCursor: z.number().int().min(0).max(19),
    // 记录举手的先后顺序。即使主人最终放下了手，管家仍可能有投票权。
    changes: z.array(z.strictObject({
      seat: seatSchema, votes: z.number().int().nonnegative().safe(), useDeadVote: z.boolean(),
    })).max(256),
  }),
  z.strictObject({ type: z.literal('group'), ...version, answers: z.array(z.strictObject({
    decisionId: z.string().min(1).max(200), answer: z.json(),
  })).min(1).max(21) }),
  z.strictObject({ type: z.literal('advance'), ...version, seconds: z.number().int().min(1).max(600), actorId: identifierSchema.optional() }),
  z.strictObject({ type: z.literal('progress'), ...version, taskId: z.string().min(1).max(200), actorId: identifierSchema.optional() }),
  z.strictObject({ type: z.literal('restart'), keepTable: z.boolean().optional(), ...version }),
  ]);
}
export const simulationOperationSchema = createSimulationOperationSchema(clientRequestSchema);
/** 存档回放不校验线上信封版本：旧档的版本号被归一化，新档直接把版本字段去掉。 */
export const simulationReplayOperationSchema = createSimulationOperationSchema(storedClientRequestSchema);
export type StoredSimulationOperation = z.input<typeof simulationReplayOperationSchema>;
export const simulationResponseSchema = z.strictObject({
  state: simulationStateSchema.nullable(), result: z.unknown().optional(),
  guestResumed: z.boolean().optional(), guestExpired: z.boolean().optional(),
});
export type SimulationState = z.infer<typeof simulationStateSchema>;
export type SimulationOperation = z.infer<typeof simulationOperationSchema>;
export type SimulationResponse = z.infer<typeof simulationResponseSchema>;
