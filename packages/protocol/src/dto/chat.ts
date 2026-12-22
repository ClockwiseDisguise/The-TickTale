import { CHAT_MESSAGE_MAX_CODE_POINTS } from '@ticktale/core';
import { z } from 'zod';
import { identifierSchema, roomCodeSchema, sequenceSchema, timestampSchema, visibleTextSchema } from '../schemas/common.js';

export { CHAT_MESSAGE_MAX_CODE_POINTS };
/** 服务端固定页大小；客户端只能通过 `afterOffset` 翻页。 */
export const CHAT_PAGE_SIZE = 100;

/** 身份快照；头像与头像框由客户端按房间成员或公开资料解析，聊天记录不携带图片资源。 */
export const chatParticipantSchema = z.strictObject({
  accountId: identifierSchema,
  displayName: visibleTextSchema(24),
});

/** direct 必须带对端；public / evil 由服务端确定接收方，不接受自报成员。 */
export const chatSendRequestSchema = z.discriminatedUnion('channel', [
  z.strictObject({ roomId: roomCodeSchema, channel: z.literal('evil'), body: visibleTextSchema(CHAT_MESSAGE_MAX_CODE_POINTS) }),
  z.strictObject({ roomId: roomCodeSchema, channel: z.literal('public'), body: visibleTextSchema(CHAT_MESSAGE_MAX_CODE_POINTS) }),
  z.strictObject({ roomId: roomCodeSchema, channel: z.literal('direct'), peerAccountId: identifierSchema, body: visibleTextSchema(CHAT_MESSAGE_MAX_CODE_POINTS) }),
]);

export const chatHistoryRequestSchema = z.discriminatedUnion('channel', [
  z.strictObject({ roomId: roomCodeSchema, channel: z.literal('evil'), afterOffset: z.number().int().nonnegative() }),
  z.strictObject({ roomId: roomCodeSchema, channel: z.literal('public'), afterOffset: z.number().int().nonnegative() }),
  z.strictObject({ roomId: roomCodeSchema, channel: z.literal('direct'), peerAccountId: identifierSchema, afterOffset: z.number().int().nonnegative() }),
]);

/** 频道内 seq 从 1 递增；一对一消息带 recipient，邪恶方群消息带 group。 */
export const chatEntrySchema = z.strictObject({
  /** 服务端记录的发言时对局位置；旧记录及开局前聊天可缺省。 */
  game: z.strictObject({ id: identifierSchema, day: z.number().int().nonnegative(), phase: z.enum(['day', 'night']) }).optional(),
  group: z.literal('evil').optional(),
  seq: sequenceSchema,
  at: timestampSchema,
  sender: chatParticipantSchema,
  recipient: chatParticipantSchema.optional(),
  body: visibleTextSchema(CHAT_MESSAGE_MAX_CODE_POINTS),
}).refine(entry => entry.recipient === undefined || entry.recipient.accountId !== entry.sender.accountId,
  'a direct message cannot target its own sender')
  .refine(entry => !entry.group || !entry.recipient, 'a group message cannot have a direct recipient');

const matchesChannel = (channel: 'public' | 'direct' | 'evil', entry: z.infer<typeof chatEntrySchema>) =>
  channel === 'evil' ? entry.group === 'evil' && !entry.recipient
    : channel === 'direct' ? !!entry.recipient && !entry.group : !entry.recipient && !entry.group;

const chatPageFields = {
  entries: z.array(chatEntrySchema).max(CHAT_PAGE_SIZE),
  head: z.number().int().nonnegative(),
  hasMore: z.boolean(),
};

export const chatViewSchema = z.discriminatedUnion('channel', [
  z.strictObject({ channel: z.literal('evil'), ...chatPageFields }),
  z.strictObject({ channel: z.literal('public'), ...chatPageFields }),
  z.strictObject({ channel: z.literal('direct'), peerAccountId: identifierSchema, ...chatPageFields }),
]).refine(view => view.head >= view.entries.length, 'chat page exceeds its head')
  .refine(view => view.entries.every((entry, index) => index === 0 || entry.seq > view.entries[index - 1]!.seq),
    'chat entries must be strictly ordered')
  .refine(view => view.entries.every(entry => matchesChannel(view.channel, entry)), 'chat entry belongs to another channel');

/** 推送载荷不带 peerAccountId：每个接收方的对端不同，由 sender/recipient 推导。 */
export const chatMessagePayloadSchema = z.strictObject({
  channel: z.enum(['public', 'direct', 'evil']),
  entry: chatEntrySchema,
}).refine(message => matchesChannel(message.channel, message.entry), 'chat entry belongs to another channel');

export type ChatParticipantDto = z.infer<typeof chatParticipantSchema>;
export type ChatEntryDto = z.infer<typeof chatEntrySchema>;
export type ChatViewDto = z.infer<typeof chatViewSchema>;
export type ChatMessagePayloadDto = z.infer<typeof chatMessagePayloadSchema>;
