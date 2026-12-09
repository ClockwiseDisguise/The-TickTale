import { z } from 'zod';
import { publicAccountProfileSchema } from './account.js';
import { roomSummarySchema } from './room.js';
import { identifierSchema, timestampSchema, visibleTextSchema } from '../schemas/common.js';

export const friendRelationSchema = z.enum(['none', 'friend', 'incoming', 'outgoing']);
export const friendViewSchema = z.strictObject({
  profile: publicAccountProfileSchema,
  friendsSince: timestampSchema,
  /** 查询者私有备注；无备注时为 null。 */
  remark: visibleTextSchema(24).nullable(),
  /** 对方最近一次成功解析会话的时间；从未活跃为 null。是否算在线由客户端按窗口判定。 */
  lastActiveAt: timestampSchema.nullable(),
});

/** 申请附言与账号域的规范化一致：已去空白、NFC、无控制符、最多 80 码点。 */
export const friendRequestViewSchema = z.strictObject({
  id: identifierSchema,
  from: publicAccountProfileSchema,
  to: publicAccountProfileSchema,
  message: visibleTextSchema(80).nullable(),
  createdAt: timestampSchema,
});

export const friendSearchResultSchema = z.strictObject({
  profile: publicAccountProfileSchema,
  relation: friendRelationSchema,
});

/** 只有参与者动作才产生状态事件；过期邀请在列表访问时被惰性清除，不再单独通知。 */
export const friendInvitationStatusSchema = z.enum(['accepted', 'declined', 'cancelled']);
export const friendInvitationViewSchema = z.strictObject({
  id: identifierSchema,
  from: publicAccountProfileSchema,
  /** 邀请只展示大厅摘要；房间密钥永远不会进入邀请。 */
  room: roomSummarySchema,
  createdAt: timestampSchema,
  expiresAt: timestampSchema,
});

export const friendRequestedPayloadSchema = z.strictObject({ request: friendRequestViewSchema });
export const friendRequestResolvedPayloadSchema = z.strictObject({
  requestId: identifierSchema,
  status: z.enum(['accepted', 'declined', 'cancelled']),
  /** 接受时携带新好友投影，便于客户端直接更新列表。 */
  friend: friendViewSchema.optional(),
});
export const friendRemovedPayloadSchema = z.strictObject({ accountId: identifierSchema });
export const friendInvitationReceivedPayloadSchema = z.strictObject({ invitation: friendInvitationViewSchema });
export const friendInvitationResolvedPayloadSchema = z.strictObject({
  invitationId: identifierSchema,
  status: friendInvitationStatusSchema,
});

export type FriendRelationDto = z.infer<typeof friendRelationSchema>;
export type FriendViewDto = z.infer<typeof friendViewSchema>;
export type FriendRequestViewDto = z.infer<typeof friendRequestViewSchema>;
export type FriendSearchResultDto = z.infer<typeof friendSearchResultSchema>;
export type FriendInvitationStatusDto = z.infer<typeof friendInvitationStatusSchema>;
export type FriendInvitationViewDto = z.infer<typeof friendInvitationViewSchema>;
