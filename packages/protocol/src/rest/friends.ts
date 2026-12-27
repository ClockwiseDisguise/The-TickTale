import { z } from 'zod';
import { roomViewSchema } from '../dto/room.js';
import {
  friendInvitationViewSchema, friendRequestViewSchema, friendSearchResultSchema, friendViewSchema,
} from '../dto/friend.js';
import { identifierSchema, timestampSchema, visibleTextSchema } from '../schemas/common.js';

/** 搜索词由账号域再做 NFC/长度/控制符校验；网络层只限制原始体积。 */
export const friendSearchRequestSchema = z.strictObject({
  q: z.string().min(1).max(32),
  limit: z.number().int().min(1).max(20).optional(),
});

/** 操作者始终来自会话；accountId 只是目标，不能替代身份。 */
export const sendFriendRequestSchema = z.strictObject({
  accountId: identifierSchema,
  message: z.string().max(160).optional(),
});
export const sendFriendInvitationSchema = z.strictObject({ accountId: identifierSchema });
/** 原始输入由账号域做 NFC/去空白/长度/控制符校验；网络层只限原始体积。 */
export const updateFriendRemarkRequestSchema = z.strictObject({
  remark: z.string().max(48).nullable(),
});

/** total 与 limit 同口径，都按好友关系条数计；friends 只含仍有效账号的资料。 */
export const friendListResponseSchema = z.strictObject({
  friends: z.array(friendViewSchema).max(1_000),
  total: z.number().int().nonnegative(),
  limit: z.number().int().positive(),
});
export const friendRequestListResponseSchema = z.strictObject({
  incoming: z.array(friendRequestViewSchema).max(1_000),
  outgoing: z.array(friendRequestViewSchema).max(1_000),
  outgoingLimit: z.number().int().positive(),
  incomingLimit: z.number().int().positive(),
});
/** 红点检查点一次取两类计数；详情仍走各自的列表接口。 */
export const SITE_BANNER_LIMIT = 160;
export const updateSiteBannerSchema = z.strictObject({ content: z.string().trim().max(SITE_BANNER_LIMIT) });
export const siteBannerSchema = updateSiteBannerSchema.extend({ updatedAt: timestampSchema });
export type SiteBanner = z.infer<typeof siteBannerSchema>;

export const friendPendingCountResponseSchema = z.strictObject({
  banner: siteBannerSchema.optional(),
  requests: z.number().int().nonnegative(),
  invitations: z.number().int().nonnegative(),
});
export const friendSearchResponseSchema = z.strictObject({
  results: z.array(friendSearchResultSchema).max(20),
});
export const sendFriendRequestResponseSchema = z.strictObject({ request: friendRequestViewSchema });
export const acceptFriendResponseSchema = z.strictObject({ friend: friendViewSchema });
export const friendRequestResolvedResponseSchema = z.strictObject({ ok: z.literal(true) });
export const removeFriendResponseSchema = z.strictObject({ ok: z.literal(true) });
export const friendRemarkResponseSchema = z.strictObject({
  accountId: identifierSchema,
  remark: visibleTextSchema(24).nullable(),
});

export const friendInvitationListResponseSchema = z.strictObject({
  incoming: z.array(friendInvitationViewSchema).max(1_000),
  outgoing: z.array(friendInvitationViewSchema).max(1_000),
  outgoingLimit: z.number().int().positive(),
});
export const friendInvitationResponseSchema = z.strictObject({ invitation: friendInvitationViewSchema });
export const friendInvitationResolvedResponseSchema = z.strictObject({ ok: z.literal(true) });
export const acceptFriendInvitationResponseSchema = z.strictObject({ room: roomViewSchema });

export type FriendSearchRequest = z.infer<typeof friendSearchRequestSchema>;
export type SendFriendRequest = z.infer<typeof sendFriendRequestSchema>;
export type SendFriendInvitation = z.infer<typeof sendFriendInvitationSchema>;
export type UpdateFriendRemark = z.infer<typeof updateFriendRemarkRequestSchema>;
