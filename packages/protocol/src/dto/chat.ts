import { z } from 'zod';
import { identifierSchema, roomCodeSchema, sequenceSchema, timestampSchema, visibleTextSchema } from '../schemas/common.js';
import { avatarUrlSchema } from './account.js';

/** 单条聊天正文上限；与房间成员名一样走可见文本规则（单行、NFC、禁控制符）。 */
export const CHAT_MESSAGE_MAX_CODE_POINTS = 300;
/** 服务端固定页大小；客户端只能通过 `afterOffset` 翻页。 */
export const CHAT_PAGE_SIZE = 100;

export const chatParticipantSchema = z.strictObject({
  accountId: identifierSchema,
  displayName: visibleTextSchema(24),
  avatar: avatarUrlSchema.optional(),
  /** 发言时冻结的头像框素材 id；该素材此后被删除则解析不到图片，按无框渲染。 */
  avatarFrameId: identifierSchema.optional(),
});

/** 请求侧频道：direct 必须带对端，public 不允许携带，结构上禁止读取他人线程。 */
export const chatSendRequestSchema = z.discriminatedUnion('channel', [
  z.strictObject({ roomId: roomCodeSchema, channel: z.literal('public'), body: visibleTextSchema(CHAT_MESSAGE_MAX_CODE_POINTS) }),
  z.strictObject({ roomId: roomCodeSchema, channel: z.literal('direct'), peerAccountId: identifierSchema, body: visibleTextSchema(CHAT_MESSAGE_MAX_CODE_POINTS) }),
]);

export const chatHistoryRequestSchema = z.discriminatedUnion('channel', [
  z.strictObject({ roomId: roomCodeSchema, channel: z.literal('public'), afterOffset: z.number().int().nonnegative() }),
  z.strictObject({ roomId: roomCodeSchema, channel: z.literal('direct'), peerAccountId: identifierSchema, afterOffset: z.number().int().nonnegative() }),
]);

/** 频道内 seq 从 1 严格递增；私聊条目带 recipient，公聊不带。 */
export const chatEntrySchema = z.strictObject({
  seq: sequenceSchema,
  at: timestampSchema,
  sender: chatParticipantSchema,
  recipient: chatParticipantSchema.optional(),
  body: visibleTextSchema(CHAT_MESSAGE_MAX_CODE_POINTS),
}).refine(entry => entry.recipient === undefined || entry.recipient.accountId !== entry.sender.accountId,
  'a direct message cannot target its own sender');

const chatPageFields = {
  gameId: identifierSchema,
  entries: z.array(chatEntrySchema).max(CHAT_PAGE_SIZE),
  head: z.number().int().nonnegative(),
  hasMore: z.boolean(),
};

export const chatViewSchema = z.discriminatedUnion('channel', [
  z.strictObject({ channel: z.literal('public'), ...chatPageFields }),
  z.strictObject({ channel: z.literal('direct'), peerAccountId: identifierSchema, ...chatPageFields }),
]).refine(view => view.head >= view.entries.length, 'chat page exceeds its head')
  .refine(view => view.entries.every((entry, index) => index === 0 || entry.seq > view.entries[index - 1]!.seq),
    'chat entries must be strictly ordered');

/** 推送载荷不带 peerAccountId：每个接收方的对端不同，由 sender/recipient 推导。 */
export const chatMessagePayloadSchema = z.strictObject({
  gameId: identifierSchema,
  channel: z.enum(['public', 'direct']),
  entry: chatEntrySchema,
});

export type ChatParticipantDto = z.infer<typeof chatParticipantSchema>;
export type ChatEntryDto = z.infer<typeof chatEntrySchema>;
export type ChatViewDto = z.infer<typeof chatViewSchema>;
export type ChatMessagePayloadDto = z.infer<typeof chatMessagePayloadSchema>;
