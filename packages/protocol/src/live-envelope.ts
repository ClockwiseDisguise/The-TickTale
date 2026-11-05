import { z } from 'zod';
import { apiErrorSchema } from './live-errors.js';
import { roomViewSchema } from './dto/live-room.js';
import {
  assignSeatRequestSchema, createRoomRequestSchema, listRoomsRequestSchema, listRoomsResponseSchema,
  memberRequestSchema, roomRequestSchema, setVisibilityRequestSchema, sitRequestSchema,
} from './rest/live-rooms.js';
import { identifierSchema, sequenceSchema } from './schemas/common.js';
import { PROTOCOL_VERSION } from './version.js';
import { acceptedSchema, liveRequestPayloadSchemas, liveSnapshotSchema } from './dto/live.js';

const base = { version: z.literal(PROTOCOL_VERSION) };
const request = { ...base, kind: z.literal('request'), requestId: identifierSchema };

function roomCommand<TType extends string, TPayload extends z.ZodType>(type: TType, payload: TPayload) {
  return z.strictObject({ ...request, type: z.literal(type), payload });
}

export const clientRequestSchema = z.discriminatedUnion('type', [
  roomCommand('room.create', createRoomRequestSchema),
  roomCommand('room.list', listRoomsRequestSchema),
  roomCommand('room.get', roomRequestSchema),
  roomCommand('room.join', roomRequestSchema),
  roomCommand('room.leave', roomRequestSchema),
  roomCommand('room.sit', sitRequestSchema),
  roomCommand('room.stand', roomRequestSchema),
  roomCommand('room.assignSeat', assignSeatRequestSchema),
  roomCommand('room.removeFromSeat', memberRequestSchema),
  roomCommand('room.transferHost', memberRequestSchema),
  roomCommand('room.transferStoryteller', memberRequestSchema),
  roomCommand('room.kick', memberRequestSchema),
  roomCommand('room.ban', memberRequestSchema),
  roomCommand('room.unban', memberRequestSchema),
  roomCommand('room.setVisibility', setVisibilityRequestSchema),
  roomCommand('room.close', roomRequestSchema),
  roomCommand('session.get', liveRequestPayloadSchemas['session.get']),
  roomCommand('storyteller.control', liveRequestPayloadSchemas['storyteller.control']),
  roomCommand('game.start', liveRequestPayloadSchemas['game.start']),
  roomCommand('game.command', liveRequestPayloadSchemas['game.command']),
  roomCommand('decision.answer', liveRequestPayloadSchemas['decision.answer']),
  roomCommand('vote.set', liveRequestPayloadSchemas['vote.set']),
  roomCommand('vote.advance', liveRequestPayloadSchemas['vote.advance']),
]);

export const ackSchema = z.strictObject({ ...base, kind: z.literal('ack'), roomId: identifierSchema, sequence: sequenceSchema });
export const clientMessageSchema = z.union([clientRequestSchema, ackSchema]);

/** requestId 关联请求；具体请求与结果的对应关系由宿主路由保持。 */
export const serverResponseSchema = z.discriminatedUnion('ok', [
  z.strictObject({ ...base, kind: z.literal('response'), requestId: identifierSchema, ok: z.literal(true), result: z.union([roomViewSchema, listRoomsResponseSchema, liveSnapshotSchema, acceptedSchema]) }),
  z.strictObject({ ...base, kind: z.literal('response'), requestId: identifierSchema, ok: z.literal(false), error: apiErrorSchema }),
]);

export const roomEventSchema = z.strictObject({
  ...base, kind: z.literal('event'), type: z.literal('room.updated'),
  roomId: identifierSchema, sequence: sequenceSchema, payload: roomViewSchema,
}).refine((event) => event.roomId === event.payload.id, 'event room does not match its payload');
export const sessionEventSchema = z.strictObject({
  ...base, kind: z.literal('event'), type: z.literal('session.updated'),
  roomId: identifierSchema, sequence: sequenceSchema, payload: liveSnapshotSchema,
}).refine((event) => event.roomId === event.payload.room.id, 'event room does not match its payload');
/** Membership ended (kicked, left or the room was dissolved); no snapshot can be projected. */
export const removalEventSchema = z.strictObject({
  ...base, kind: z.literal('event'), type: z.literal('room.removed'),
  roomId: identifierSchema, sequence: sequenceSchema,
});
export const serverMessageSchema = z.union([serverResponseSchema, roomEventSchema, sessionEventSchema, removalEventSchema]);

export type ClientRequest = z.infer<typeof clientRequestSchema>;
export type ClientMessage = z.infer<typeof clientMessageSchema>;
export type ServerResponse = z.infer<typeof serverResponseSchema>;
export type ServerMessage = z.infer<typeof serverMessageSchema>;
export type RoomEvent = z.infer<typeof roomEventSchema>;
export type Ack = z.infer<typeof ackSchema>;
export type SessionEvent = z.infer<typeof sessionEventSchema>;
export type RemovalEvent = z.infer<typeof removalEventSchema>;
