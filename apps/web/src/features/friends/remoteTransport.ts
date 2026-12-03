import {
  acceptFriendInvitationResponseSchema, acceptFriendResponseSchema, friendInvitationListResponseSchema,
  friendInvitationResolvedResponseSchema, friendInvitationResponseSchema, friendListResponseSchema,
  friendPendingCountResponseSchema, friendRemarkResponseSchema, friendRequestListResponseSchema,
  friendRequestResolvedResponseSchema, friendSearchResponseSchema, removeFriendResponseSchema,
  sendFriendRequestResponseSchema,
} from '@ticktale/protocol';
import { http } from '../../shared/network';

const id = encodeURIComponent;
export const friendsChanged = () => window.dispatchEvent(new Event('ticktale:friends-changed'));
export const friendsApi = {
  list: async () => friendListResponseSchema.parse(await http('/friends')),
  requests: async () => friendRequestListResponseSchema.parse(await http('/friends/requests')),
  pendingCount: async () => friendPendingCountResponseSchema.parse(await http('/friends/pending-count')),
  search: async (query: string) => friendSearchResponseSchema.parse(await http(`/friends/search?q=${id(query)}`)),
  send: async (accountId: string, message: string) => sendFriendRequestResponseSchema.parse(await http('/friends/requests', { accountId, ...(message ? { message } : {}) })),
  accept: async (requestId: string) => acceptFriendResponseSchema.parse(await http(`/friends/requests/${id(requestId)}/accept`, {})),
  decline: async (requestId: string) => friendRequestResolvedResponseSchema.parse(await http(`/friends/requests/${id(requestId)}/decline`, {})),
  cancel: async (requestId: string) => friendRequestResolvedResponseSchema.parse(await http(`/friends/requests/${id(requestId)}`, undefined, 'DELETE')),
  remove: async (accountId: string) => removeFriendResponseSchema.parse(await http(`/friends/${id(accountId)}`, undefined, 'DELETE')),
  updateRemark: async (accountId: string, remark: string | null) => friendRemarkResponseSchema.parse(
    await http(`/friends/${id(accountId)}/remark`, { remark }, 'PATCH')),
  invitations: async () => friendInvitationListResponseSchema.parse(await http('/friends/invitations')),
  invite: async (accountId: string) => friendInvitationResponseSchema.parse(await http('/friends/invitations', { accountId })),
  acceptInvitation: async (invitationId: string) => acceptFriendInvitationResponseSchema.parse(await http(`/friends/invitations/${id(invitationId)}/accept`, {})),
  declineInvitation: async (invitationId: string) => friendInvitationResolvedResponseSchema.parse(await http(`/friends/invitations/${id(invitationId)}/decline`, {})),
  cancelInvitation: async (invitationId: string) => friendInvitationResolvedResponseSchema.parse(await http(`/friends/invitations/${id(invitationId)}`, undefined, 'DELETE')),
};
