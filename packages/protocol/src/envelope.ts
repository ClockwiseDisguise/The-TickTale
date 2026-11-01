import { z } from 'zod';
import { apiErrorSchema } from './errors.js';
import {
  decisionAbandonRequestSchema, decisionAnswerRequestSchema, gameCommandRequestSchema, gameViewSchema,
  pendingDecisionSchema,
} from './dto/game.js';
import { roomViewSchema } from './dto/room.js';
import {
  assignSeatRequestSchema, createRoomRequestSchema, joinRoomRequestSchema, listRoomsRequestSchema,
  listRoomsResponseSchema, memberRequestSchema, roomRequestSchema, setVisibilityRequestSchema, sitRequestSchema,
} from './rest/rooms.js';
import { identifierSchema, roomCodeSchema, sequenceSchema } from './schemas/common.js';
import { PROTOCOL_VERSION } from './version.js';

const base = { version: z.literal(PROTOCOL_VERSION) };
const request = { ...base, kind: z.literal('request'), requestId: identifierSchema };
const event = { ...base, kind: z.literal('event'), roomId: roomCodeSchema, sequence: sequenceSchema };

function commandRequest<TType extends string, TPayload extends z.ZodType>(type: TType, payload: TPayload) {
  return z.strictObject({ ...request, type: z.literal(type), payload });
}

export const clientRequestSchema = z.discriminatedUnion('type', [
  commandRequest('room.create', createRoomRequestSchema),
  commandRequest('room.list', listRoomsRequestSchema),
  commandRequest('room.get', roomRequestSchema),
  commandRequest('room.join', joinRoomRequestSchema),
  commandRequest('room.leave', roomRequestSchema),
  commandRequest('room.sit', sitRequestSchema),
  commandRequest('room.stand', roomRequestSchema),
  commandRequest('room.assignSeat', assignSeatRequestSchema),
  commandRequest('room.removeFromSeat', memberRequestSchema),
  commandRequest('room.transferHost', memberRequestSchema),
  commandRequest('room.transferStoryteller', memberRequestSchema),
  commandRequest('room.kick', memberRequestSchema),
  commandRequest('room.ban', memberRequestSchema),
  commandRequest('room.unban', memberRequestSchema),
  commandRequest('room.setVisibility', setVisibilityRequestSchema),
  commandRequest('room.start', roomRequestSchema),
  commandRequest('room.close', roomRequestSchema),
  commandRequest('game.command', gameCommandRequestSchema),
  commandRequest('game.decision.answer', decisionAnswerRequestSchema),
  commandRequest('game.decision.abandon', decisionAbandonRequestSchema),
]);

export const ackSchema = z.strictObject({ ...base, kind: z.literal('ack'), roomId: roomCodeSchema, sequence: sequenceSchema });
export const clientMessageSchema = z.union([clientRequestSchema, ackSchema]);

/** 开局响应同时带回房间状态与开局后的第一份投影；首夜可能已排在决策点之后。 */
export const roomStartResponseSchema = z.strictObject({
  room: roomViewSchema,
  game: gameViewSchema,
}).refine((response) => response.room.id === response.game.roomId, 'started game must belong to the room');
export const okResponseSchema = z.strictObject({ ok: z.literal(true) });

const responseResultSchema = z.union([
  roomViewSchema, listRoomsResponseSchema, roomStartResponseSchema, gameViewSchema, okResponseSchema,
]);

/** requestId 关联请求；具体请求与结果的对应关系由宿主路由保持。 */
export const serverResponseSchema = z.discriminatedUnion('ok', [
  z.strictObject({ ...base, kind: z.literal('response'), requestId: identifierSchema, ok: z.literal(true), result: responseResultSchema }),
  z.strictObject({ ...base, kind: z.literal('response'), requestId: identifierSchema, ok: z.literal(false), error: apiErrorSchema }),
]);

export const roomEventSchema = z.strictObject({
  ...base, kind: z.literal('event'), type: z.literal('room.updated'),
  roomId: roomCodeSchema, sequence: sequenceSchema, payload: roomViewSchema,
}).refine((message) => message.roomId === message.payload.id, 'event room does not match its payload');

/** 已提交快照的整份投影；日志在封卷前按查看者裁剪，封卷后放行全部条目并保留写侧的 visibility 标签。 */
export const gameUpdatedEventSchema = z.strictObject({
  ...event, type: z.literal('game.updated'), payload: gameViewSchema,
}).refine((message) => message.roomId === message.payload.roomId, 'event room does not match its payload');

/** 决策点挂起时下发；答案经 game.decision.answer 旁路注入，不重排队列。 */
export const gameDecisionPendingEventSchema = z.strictObject({
  ...event, type: z.literal('game.decision.pending'), payload: pendingDecisionSchema,
});

export const gameEventSchema = z.union([gameUpdatedEventSchema, gameDecisionPendingEventSchema]);
export const serverMessageSchema = z.union([serverResponseSchema, roomEventSchema, gameEventSchema]);

export type ClientRequest = z.infer<typeof clientRequestSchema>;
export type ClientMessage = z.infer<typeof clientMessageSchema>;
export type ServerResponse = z.infer<typeof serverResponseSchema>;
export type ServerMessage = z.infer<typeof serverMessageSchema>;
export type RoomEvent = z.infer<typeof roomEventSchema>;
export type GameUpdatedEvent = z.infer<typeof gameUpdatedEventSchema>;
export type GameDecisionPendingEvent = z.infer<typeof gameDecisionPendingEventSchema>;
export type GameEvent = z.infer<typeof gameEventSchema>;
export type RoomStartResponse = z.infer<typeof roomStartResponseSchema>;
export type OkResponse = z.infer<typeof okResponseSchema>;
export type Ack = z.infer<typeof ackSchema>;
