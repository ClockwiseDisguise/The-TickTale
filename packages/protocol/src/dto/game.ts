import { z } from 'zod';
import { journalEntrySchema, MAX_JOURNAL_ENTRY_BYTES } from '@ticktale/core';
import { nominationRecordSchema, publicClaimCommandSchema } from './game-shared.js';
import { accountProfileSchema } from './account.js';
import { roomViewSchema, seatSchema } from './room.js';
import { setupSchema, configurationSchema, startConfigurationSchema } from './preparation.js';
import { identifierSchema, roomCodeSchema, timestampSchema, visibleTextSchema } from '../schemas/common.js';

export const roleSchema = z.strictObject({
  id: identifierSchema, name: z.string().min(1).max(40), enabled: z.boolean(),
  team: z.enum(['townsfolk', 'outsider', 'minion', 'demon']), icon: identifierSchema,
});
export const pairChoiceSchema = z.strictObject({ first: seatSchema, second: seatSchema, roles: z.array(identifierSchema).max(30) });
export const decisionSchema = z.strictObject({
  id: z.string().min(1).max(200), kind: z.enum(['storyteller', 'choose', 'vote']),
  type: z.enum(['choosePlayer', 'chooseRole', 'chooseAlignment', 'pairInformation', 'bluffs', 'recognition', 'freeform']),
  prompt: z.string().max(8000), ownerSeat: seatSchema.optional(), canAnswer: z.boolean(),
  actorSeat: seatSchema.optional(), roleId: identifierSchema.optional(),
  deadline: timestampSchema.optional(), delegated: z.boolean().optional(),
  candidates: z.array(seatSchema).max(20), min: z.number().int().min(0).max(20), max: z.number().int().min(0).max(20),
  roles: z.array(identifierSchema).max(40), pairs: z.array(pairChoiceSchema).max(400),
  allowNone: z.boolean(), noneType: z.string().max(40).optional(), reference: z.json().optional(),
}).refine(decision => decision.min <= decision.max
  && (decision.kind === 'storyteller' ? decision.ownerSeat === undefined : decision.ownerSeat !== undefined), 'inconsistent decision owner or bounds');
export const playerSchema = z.strictObject({
  seat: seatSchema, alive: z.boolean(), role: identifierSchema.optional(),
  alignment: z.enum(['good', 'evil']).optional(), drunk: z.boolean().optional(), poisoned: z.boolean().optional(),
  deadVoteAvailable: z.boolean().optional(),
});
export const JOURNAL_PAGE_SIZE = 500;
export const JOURNAL_PAGE_BYTES = MAX_JOURNAL_ENTRY_BYTES * 4;
export const journalEpochSchema = z.string().min(1).max(200);
export const journalPageSchema = z.strictObject({
  entries: z.array(journalEntrySchema).max(JOURNAL_PAGE_SIZE),
  head: z.number().int().nonnegative(), epoch: journalEpochSchema, hasMore: z.boolean(),
}).refine(page => page.head >= page.entries.length, 'journal page exceeds its head')
  .refine(page => new Set(page.entries.map(entry => entry.id)).size === page.entries.length
    && new Set(page.entries.map(entry => entry.seq)).size === page.entries.length, 'duplicate journal entry or sequence')
  .refine(page => new TextEncoder().encode(JSON.stringify(page)).byteLength <= JOURNAL_PAGE_BYTES, 'journal page exceeds byte budget');
export const votingSchema = z.strictObject({
  id: z.string().max(200), nominator: seatSchema, nominee: seatSchema,
  order: z.array(seatSchema).max(20), cursor: z.number().int().min(0).max(20), deadline: timestampSchema,
  ballots: z.array(z.strictObject({ seat: seatSchema, raised: z.boolean(), counted: z.boolean().optional() })).max(20),
}).refine(vote => vote.cursor <= vote.order.length
  && new Set(vote.order).size === vote.order.length
  && new Set(vote.ballots.map(ballot => ballot.seat)).size === vote.ballots.length
  && vote.ballots.every(ballot => vote.order.includes(ballot.seat)), 'inconsistent voting snapshot');
export const gameSchema = z.strictObject({
  storytellerControl: z.strictObject({
    mode: z.enum(['human', 'automated']), version: z.number().int().nonnegative(),
    available: z.boolean(), status: z.enum(['idle', 'waiting', 'failed']),
  }).optional(),
  id: identifierSchema, lifecycle: z.enum(['starting', 'ready', 'running', 'ended', 'failed']),
  busy: z.boolean(), operation: z.string().max(40).optional(),
  phase: z.enum(['day', 'night']), dayNumber: z.number().int().nonnegative(),
  dayStage: z.enum(['chat', 'nominations', 'debate', 'vote', 'execution', 'complete']).optional(),
  pendingNomination: z.strictObject({ nominator: seatSchema, nominee: seatSchema }).optional(),
  phaseDeadline: timestampSchema.optional(),
  players: z.array(playerSchema).max(20),
  self: z.strictObject({ seat: seatSchema, role: identifierSchema.nullable(), alignment: z.enum(['good', 'evil']).nullable() }).optional(),
  journalHead: z.number().int().nonnegative(), journalEpoch: journalEpochSchema, decisions: z.array(decisionSchema).max(30), voting: votingSchema.nullable(),
  nominations: z.array(nominationRecordSchema).max(20),
  pendingExecution: seatSchema.nullable(), executionResolved: z.boolean(),
  verdict: z.strictObject({ winner: z.enum(['good', 'evil']), reason: visibleTextSchema(128) }).nullable(),
  error: z.string().max(500).optional(),
}).superRefine((game, ctx) => {
  const seats = new Set(game.players.map(player => player.seat));
  const hasNominationSeats = (nomination: { nominator: number; nominee: number }) => seats.has(nomination.nominator) && seats.has(nomination.nominee);
  if (seats.size !== game.players.length || (game.self && !seats.has(game.self.seat))
    || (game.phase === 'day' && game.dayNumber < 1)
    || (game.lifecycle === 'ended' && game.verdict === null)
    || game.nominations.some(nomination => !hasNominationSeats(nomination))
    || (game.pendingNomination && !hasNominationSeats(game.pendingNomination))
    || (game.voting && (!hasNominationSeats(game.voting) || game.voting.order.some(seat => !seats.has(seat))))
    || (game.pendingExecution !== null && !game.nominations.some(nomination => nomination.nominee === game.pendingExecution && nomination.result === 'passed'))) {
    ctx.addIssue({ code: 'custom', message: 'inconsistent game snapshot' });
  }
});
export const snapshotSchema = z.strictObject({
  room: roomViewSchema, setup: setupSchema, configuration: configurationSchema.optional(), roles: z.array(roleSchema).max(40), game: gameSchema.nullable(), serverTime: timestampSchema,
});
export const gameActionSchema = z.discriminatedUnion('type', [
  z.strictObject({ type: z.literal('enterDay') }),
  z.strictObject({ type: z.literal('endDay') }),
  z.strictObject({ type: z.literal('publicClaim'), claim: publicClaimCommandSchema }),
  z.strictObject({ type: z.literal('storytellerKill'), target: seatSchema }),
  z.strictObject({ type: z.literal('enterNight') }),
  z.strictObject({ type: z.literal('execute') }),
  z.strictObject({ type: z.literal('nominations') }),
  z.strictObject({ type: z.literal('startVote') }),
  z.strictObject({ type: z.literal('endNominations') }),
  z.strictObject({ type: z.literal('lastCall') }),
  z.strictObject({ type: z.literal('extend') }),
  z.strictObject({ type: z.literal('nominate'), nominee: seatSchema }),
  z.strictObject({ type: z.literal('forceEnd'), winner: z.enum(['good', 'evil']), reason: visibleTextSchema(128) }),
]);
export const requestPayloadSchemas = {
  'storyteller.control': z.strictObject({ roomId: roomCodeSchema, mode: z.enum(['human', 'automated']) }),
  'session.get': z.strictObject({ roomId: roomCodeSchema }),
  'session.journal': z.strictObject({ roomId: roomCodeSchema, afterOffset: z.number().int().nonnegative(), epoch: journalEpochSchema }),
  'game.start': z.strictObject({ roomId: roomCodeSchema, configuration: startConfigurationSchema.optional() }),
  'game.command': z.strictObject({ roomId: roomCodeSchema, command: gameActionSchema }),
  'decision.answer': z.strictObject({ roomId: roomCodeSchema, decisionId: z.string().min(1).max(200), answer: z.json() }),
  'decision.abandon': z.strictObject({ roomId: roomCodeSchema, decisionId: z.string().min(1).max(200) }),
  'vote.set': z.strictObject({ roomId: roomCodeSchema, voteId: z.string().min(1).max(200), raised: z.boolean(), useDeadVote: z.boolean() }),
  'vote.advance': z.strictObject({ roomId: roomCodeSchema, voteId: z.string().min(1).max(200) }),
} as const;
export const acceptedSchema = z.strictObject({ accepted: z.literal(true) });
export const authStateSchema = z.strictObject({ profile: accountProfileSchema });
export type RoleDto = z.infer<typeof roleSchema>;
export type DecisionDto = z.infer<typeof decisionSchema>;
export type PlayerDto = z.infer<typeof playerSchema>;
export type JournalPageDto = z.infer<typeof journalPageSchema>;
export type VotingDto = z.infer<typeof votingSchema>;
export type GameDto = z.infer<typeof gameSchema>;
export type SnapshotDto = z.infer<typeof snapshotSchema>;
export type GameActionDto = z.infer<typeof gameActionSchema>;
