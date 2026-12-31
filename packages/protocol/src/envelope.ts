import { z } from 'zod';
import { apiErrorSchema } from './errors.js';
import { roomViewSchema } from './dto/room.js';
import { tableActionRequestSchema } from './dto/table.js';
import {
  chooseStorytellerRequestSchema, activeRoomResponseSchema, assignSeatRequestSchema, createRoomRequestSchema, joinRoomRequestSchema, preparationRequestSchemas, listRoomsRequestSchema, listRoomsResponseSchema,
  memberRequestSchema, mineRoomRequestSchema, renameRoomRequestSchema, roomRequestSchema, setRoomKeyRequestSchema, setVisibilityRequestSchema, sitRequestSchema,
} from './rest/rooms.js';
import { setupSchema, configurationSchema } from './dto/preparation.js';
import {
  friendInvitationReceivedPayloadSchema, friendInvitationResolvedPayloadSchema,
  friendRemovedPayloadSchema, friendRequestResolvedPayloadSchema, friendRequestedPayloadSchema,
} from './dto/friend.js';
import { identifierSchema, sequenceSchema } from './schemas/common.js';
import { PROTOCOL_VERSION } from './version.js';
import { acceptedSchema, journalPageSchema, requestPayloadSchemas, snapshotSchema } from './dto/game.js';
import { chatHistoryRequestSchema, chatMessagePayloadSchema, chatSendRequestSchema, chatViewSchema } from './dto/chat.js';

const base = { version: z.literal(PROTOCOL_VERSION) };

/** 线上请求校验协议版本；存档回放允许省略版本（兼容旧档的历史版本号）并归一化为当前版本。 */
function createClientRequestSchema(version: z.ZodType<number>) {
  const request = { version, kind: z.literal('request'), requestId: identifierSchema };

  function roomCommand<TType extends string, TPayload extends z.ZodType>(type: TType, payload: TPayload) {
    return z.strictObject({ ...request, type: z.literal(type), payload });
  }

  return z.discriminatedUnion('type', [
  roomCommand('room.chooseStoryteller', chooseStorytellerRequestSchema),
  roomCommand('storyteller.retry', roomRequestSchema),
  roomCommand('grimoire.open', requestPayloadSchemas['grimoire.open']),
  roomCommand('grimoire.close', requestPayloadSchemas['grimoire.close']),
  roomCommand('grimoire.finish', requestPayloadSchemas['grimoire.finish']),
  roomCommand('grimoire.wait', requestPayloadSchemas['grimoire.wait']),
  roomCommand('room.create', createRoomRequestSchema),
  roomCommand('room.list', listRoomsRequestSchema),
  roomCommand('room.mine', mineRoomRequestSchema),
  roomCommand('room.get', roomRequestSchema),
  roomCommand('room.join', joinRoomRequestSchema),
  roomCommand('room.leave', roomRequestSchema),
  roomCommand('room.sit', sitRequestSchema),
  roomCommand('room.tableAction', tableActionRequestSchema),
  roomCommand('room.stand', roomRequestSchema),
  roomCommand('room.assignSeat', assignSeatRequestSchema),
  roomCommand('room.removeFromSeat', memberRequestSchema),
  roomCommand('room.transferHost', memberRequestSchema),
  roomCommand('room.transferStoryteller', memberRequestSchema),
  roomCommand('room.kick', memberRequestSchema),
  roomCommand('room.ban', memberRequestSchema),
  roomCommand('room.unban', memberRequestSchema),
  roomCommand('room.setVisibility', setVisibilityRequestSchema),
  roomCommand('room.rename', renameRoomRequestSchema),
  roomCommand('room.setKey', setRoomKeyRequestSchema),
  roomCommand('room.close', roomRequestSchema),
  roomCommand('room.abort', roomRequestSchema.extend({ gameId: identifierSchema })),
  roomCommand('room.getSetup', preparationRequestSchemas['room.getSetup']),
  roomCommand('room.getConfiguration', preparationRequestSchemas['room.getConfiguration']),
  roomCommand('room.setScript', preparationRequestSchemas['room.setScript']),
  roomCommand('room.addSeat', preparationRequestSchemas['room.addSeat']),
  roomCommand('room.setSeatCount', preparationRequestSchemas['room.setSeatCount']),
  roomCommand('room.setTime', preparationRequestSchemas['room.setTime']),
  roomCommand('room.setDeliveryDelay', preparationRequestSchemas['room.setDeliveryDelay']),
  roomCommand('room.setRoutineConfirmation', preparationRequestSchemas['room.setRoutineConfirmation']),
  roomCommand('room.setAiSpeech', preparationRequestSchemas['room.setAiSpeech']),
  roomCommand('room.removeSeat', preparationRequestSchemas['room.removeSeat']),
  roomCommand('room.addAiAtSeat', preparationRequestSchemas['room.addAiAtSeat']),
  roomCommand('room.setAiPersona', preparationRequestSchemas['room.setAiPersona']),
  roomCommand('room.fillAiSeats', preparationRequestSchemas['room.fillAiSeats']),
  roomCommand('room.clearAiSeats', preparationRequestSchemas['room.clearAiSeats']),
  roomCommand('session.get', requestPayloadSchemas['session.get']),
  roomCommand('session.journal', requestPayloadSchemas['session.journal']),
  roomCommand('storyteller.control', requestPayloadSchemas['storyteller.control']),
  roomCommand('game.start', requestPayloadSchemas['game.start']),
  roomCommand('game.command', requestPayloadSchemas['game.command']),
  roomCommand('decision.answer', requestPayloadSchemas['decision.answer']),
  roomCommand('decision.abandon', requestPayloadSchemas['decision.abandon']),
  roomCommand('vote.set', requestPayloadSchemas['vote.set']),
  roomCommand('vote.advance', requestPayloadSchemas['vote.advance']),
  roomCommand('chat.send', chatSendRequestSchema),
  roomCommand('chat.history', chatHistoryRequestSchema),
  /** 输入信号不携带草稿。私聊仅在发送者与已校验的收件人之间生效。 */
  roomCommand('chat.typing', z.union([roomRequestSchema, roomRequestSchema.extend({ channel: z.literal('direct'), peerAccountId: identifierSchema })])),
  ]);
}

export const clientRequestSchema = createClientRequestSchema(z.literal(PROTOCOL_VERSION));
export const storedClientRequestSchema = createClientRequestSchema(
  z.number().int().positive().optional().transform((): typeof PROTOCOL_VERSION => PROTOCOL_VERSION),
);

export const ackSchema = z.strictObject({ ...base, kind: z.literal('ack'), roomId: identifierSchema, sequence: sequenceSchema });
export const clientMessageSchema = z.union([clientRequestSchema, ackSchema]);

/** requestId 关联请求；具体请求与结果的对应关系由宿主路由保持。 */
export const serverResponseSchema = z.discriminatedUnion('ok', [
  z.strictObject({ ...base, kind: z.literal('response'), requestId: identifierSchema, ok: z.literal(true), result: z.union([roomViewSchema, activeRoomResponseSchema, listRoomsResponseSchema, snapshotSchema, journalPageSchema, configurationSchema, setupSchema, acceptedSchema, chatViewSchema]) }),
  z.strictObject({ ...base, kind: z.literal('response'), requestId: identifierSchema, ok: z.literal(false), error: apiErrorSchema }),
]);

export const roomEventSchema = z.strictObject({
  ...base, kind: z.literal('event'), type: z.literal('room.updated'),
  roomId: identifierSchema, sequence: sequenceSchema, payload: roomViewSchema,
}).refine((event) => event.roomId === event.payload.id, 'event room does not match its payload');
export const sessionEventSchema = z.strictObject({
  ...base, kind: z.literal('event'), type: z.literal('session.updated'),
  roomId: identifierSchema, sequence: sequenceSchema, payload: snapshotSchema,
}).refine((event) => event.roomId === event.payload.room.id, 'event room does not match its payload');
export const removalReasonSchema = z.enum(['kicked', 'closed']);
/** Membership ended (kicked, left or the room was dissolved); no snapshot can be projected. */
export const removalEventSchema = z.strictObject({
  ...base, kind: z.literal('event'), type: z.literal('room.removed'),
  roomId: identifierSchema, sequence: sequenceSchema, reason: removalReasonSchema,
});
export const operationFailedEventSchema = z.strictObject({
  ...base, kind: z.literal('event'), type: z.literal('operation.failed'), roomId: identifierSchema, requestId: identifierSchema, error: apiErrorSchema,
});
/** 房间级聊天推送：只发给领域层计算出的收件人，宿主按 accountId 过滤。 */
export const chatMessageEventSchema = z.strictObject({
  ...base, kind: z.literal('event'), type: z.literal('chat.message'),
  roomId: identifierSchema, sequence: sequenceSchema, payload: chatMessagePayloadSchema,
});

/** 账号级推送不绑定房间；接收方由宿主按会话解析，payload 不含其他账号的私密字段。 */
export const friendRequestedEventSchema = z.strictObject({
  ...base, kind: z.literal('event'), type: z.literal('friend.requested'), payload: friendRequestedPayloadSchema,
});
export const friendRequestResolvedEventSchema = z.strictObject({
  ...base, kind: z.literal('event'), type: z.literal('friend.request-resolved'), payload: friendRequestResolvedPayloadSchema,
});
export const friendRemovedEventSchema = z.strictObject({
  ...base, kind: z.literal('event'), type: z.literal('friend.removed'), payload: friendRemovedPayloadSchema,
});
export const friendInvitationReceivedEventSchema = z.strictObject({
  ...base, kind: z.literal('event'), type: z.literal('invitation.received'), payload: friendInvitationReceivedPayloadSchema,
});
export const friendInvitationResolvedEventSchema = z.strictObject({
  ...base, kind: z.literal('event'), type: z.literal('invitation.resolved'), payload: friendInvitationResolvedPayloadSchema,
});
export const accountEventSchema = z.discriminatedUnion('type', [
  friendRequestedEventSchema, friendRequestResolvedEventSchema, friendRemovedEventSchema,
  friendInvitationReceivedEventSchema, friendInvitationResolvedEventSchema,
]);

export const serverMessageSchema = z.union([
  serverResponseSchema, roomEventSchema, sessionEventSchema, removalEventSchema, operationFailedEventSchema, chatMessageEventSchema, accountEventSchema,
]);

export type OperationFailedEvent = z.infer<typeof operationFailedEventSchema>;
export type AccountEventDto = z.infer<typeof accountEventSchema>;
export type ChatMessageEventDto = z.infer<typeof chatMessageEventSchema>;
export type ClientRequest = z.infer<typeof clientRequestSchema>;
export type ClientMessage = z.infer<typeof clientMessageSchema>;
export type ServerResponse = z.infer<typeof serverResponseSchema>;
export type ServerMessage = z.infer<typeof serverMessageSchema>;
export type RoomEvent = z.infer<typeof roomEventSchema>;
export type Ack = z.infer<typeof ackSchema>;
export type SessionEvent = z.infer<typeof sessionEventSchema>;
export type RemovalEvent = z.infer<typeof removalEventSchema>;
export type RemovalReason = z.infer<typeof removalReasonSchema>;
