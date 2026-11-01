import { z } from 'zod';
import { accountProfileSchema } from './live-account.js';
import { roomViewSchema, seatSchema } from './live-room.js';
import { identifierSchema, sequenceSchema, timestampSchema } from '../schemas/common.js';

export const liveRoleSchema = z.strictObject({
  id: identifierSchema, name: z.string().min(1).max(40), enabled: z.boolean(),
  team: z.enum(['townsfolk', 'outsider', 'minion', 'demon']), icon: identifierSchema,
});
export const pairChoiceSchema = z.strictObject({ first: seatSchema, second: seatSchema, roles: z.array(identifierSchema).max(30) });
export const liveDecisionSchema = z.strictObject({
  id: z.string().min(1).max(200), kind: z.string().max(40),
  type: z.enum(['choosePlayer', 'chooseRole', 'chooseAlignment', 'pairInformation', 'bluffs', 'recognition', 'freeform']),
  prompt: z.string().max(8000), ownerSeat: seatSchema.optional(), canAnswer: z.boolean(),
  actorSeat: seatSchema.optional(), roleId: identifierSchema.optional(),
  candidates: z.array(seatSchema).max(20), min: z.number().int().min(0).max(20), max: z.number().int().min(0).max(20),
  roles: z.array(identifierSchema).max(40), pairs: z.array(pairChoiceSchema).max(400),
  allowNone: z.boolean(), noneType: z.string().max(40).optional(), reference: z.json().optional(),
});
export const livePlayerSchema = z.strictObject({
  seat: seatSchema, alive: z.boolean(), role: identifierSchema.optional(),
  alignment: z.enum(['good', 'evil']).optional(), drunk: z.boolean().optional(), poisoned: z.boolean().optional(),
  deadVoteAvailable: z.boolean().optional(),
});
export const liveLogSchema = z.strictObject({
  seq: sequenceSchema, day: z.number().int().nonnegative(), phase: z.enum(['day', 'night']),
  type: z.string().max(80), data: z.record(z.string(), z.json()),
  sourceSeat: seatSchema.optional(), sourceRoleId: identifierSchema.optional(),
});
export const liveVotingSchema = z.strictObject({
  id: z.string().max(200), nominator: seatSchema, nominee: seatSchema,
  order: z.array(seatSchema).max(20), cursor: z.number().int().min(0).max(20), deadline: timestampSchema,
  ballots: z.array(z.strictObject({ seat: seatSchema, raised: z.boolean(), counted: z.boolean().optional() })).max(20),
});
export const liveGameSchema = z.strictObject({
  storytellerControl: z.strictObject({
    mode: z.enum(['human', 'automated']), version: z.number().int().nonnegative(),
    available: z.boolean(), status: z.enum(['idle', 'waiting', 'failed']),
  }).optional(),
  id: identifierSchema, lifecycle: z.enum(['starting', 'running', 'ended', 'failed']),
  busy: z.boolean(), operation: z.string().max(40).optional(),
  phase: z.enum(['day', 'night']), dayNumber: z.number().int().nonnegative(),
  dayStage: z.enum(['chat', 'nominations', 'debate', 'vote', 'execution', 'complete']).optional(),
  pendingNomination: z.strictObject({ nominator: seatSchema, nominee: seatSchema }).optional(),
  phaseDeadline: timestampSchema.optional(),
  players: z.array(livePlayerSchema).max(20),
  self: z.strictObject({ seat: seatSchema, role: identifierSchema.nullable(), alignment: z.enum(['good', 'evil']).nullable() }).optional(),
  log: z.array(liveLogSchema), decisions: z.array(liveDecisionSchema).max(30), voting: liveVotingSchema.nullable(),
  nominations: z.array(z.strictObject({ nominator: seatSchema, nominee: seatSchema, votes: z.number().int().nonnegative(), result: z.enum(['passed', 'rejected']) })).max(20),
  pendingExecution: seatSchema.nullable(), executionResolved: z.boolean(),
  verdict: z.strictObject({ winner: z.enum(['good', 'evil']), reason: z.string().max(500) }).nullable(),
  error: z.string().max(500).optional(),
});
export const liveSnapshotSchema = z.strictObject({
  room: roomViewSchema, roles: z.array(liveRoleSchema).max(40), game: liveGameSchema.nullable(), serverTime: timestampSchema,
});
export const gameActionSchema = z.discriminatedUnion('type', [
  z.strictObject({ type: z.literal('enterDay') }),
  z.strictObject({ type: z.literal('enterNight') }),
  z.strictObject({ type: z.literal('execute') }),
  z.strictObject({ type: z.literal('nominations') }),
  z.strictObject({ type: z.literal('startVote') }),
  z.strictObject({ type: z.literal('endNominations') }),
  z.strictObject({ type: z.literal('lastCall') }),
  z.strictObject({ type: z.literal('extend') }),
  z.strictObject({ type: z.literal('nominate'), nominee: seatSchema }),
  z.strictObject({ type: z.literal('forceEnd'), winner: z.enum(['good', 'evil']), reason: z.string().min(1).max(200) }),
]);
export const liveRequestPayloadSchemas = {
  'storyteller.control': z.strictObject({ roomId: identifierSchema, mode: z.enum(['human', 'automated']) }),
  'session.get': z.strictObject({ roomId: identifierSchema }),
  'game.start': z.strictObject({ roomId: identifierSchema, seats: z.array(z.strictObject({ seat: seatSchema, role: identifierSchema })).length(5).optional() }),
  'game.command': z.strictObject({ roomId: identifierSchema, command: gameActionSchema }),
  'decision.answer': z.strictObject({ roomId: identifierSchema, decisionId: z.string().min(1).max(200), answer: z.json() }),
  'vote.set': z.strictObject({ roomId: identifierSchema, voteId: z.string().min(1).max(200), raised: z.boolean(), useDeadVote: z.boolean() }),
  'vote.advance': z.strictObject({ roomId: identifierSchema, voteId: z.string().min(1).max(200) }),
} as const;
export const acceptedSchema = z.strictObject({ accepted: z.literal(true) });
export const authStateSchema = z.strictObject({ profile: accountProfileSchema });
export type LiveRoleDto = z.infer<typeof liveRoleSchema>;
export type LiveDecisionDto = z.infer<typeof liveDecisionSchema>;
export type LivePlayerDto = z.infer<typeof livePlayerSchema>;
export type LiveLogDto = z.infer<typeof liveLogSchema>;
export type LiveVotingDto = z.infer<typeof liveVotingSchema>;
export type LiveGameDto = z.infer<typeof liveGameSchema>;
export type LiveSnapshotDto = z.infer<typeof liveSnapshotSchema>;
export type GameActionDto = z.infer<typeof gameActionSchema>;
