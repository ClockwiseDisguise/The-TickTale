import { projectedPublicProfile } from '@ticktale/accounts';
import type { AccountId } from '@ticktale/core';
import {
  PROTOCOL_VERSION, acceptFriendInvitationResponseSchema, acceptFriendResponseSchema, friendInvitationListResponseSchema,
  friendInvitationResolvedResponseSchema, friendInvitationResponseSchema, friendListResponseSchema,
  friendPendingCountResponseSchema, friendRequestListResponseSchema, friendRequestResolvedResponseSchema,
  friendRemarkResponseSchema, friendSearchRequestSchema, friendSearchResponseSchema, removeFriendResponseSchema,
  sendFriendInvitationSchema, sendFriendRequestResponseSchema, sendFriendRequestSchema, updateFriendRemarkRequestSchema,
  type AccountEventDto, type FriendSearchRequest, type SendFriendInvitation, type SendFriendRequest, type UpdateFriendRemark,
} from '@ticktale/protocol';
import { readJsonBody } from '../body.js';
import { authenticate, guardRateLimitKey, parseBody, pathIdentifier, sendJson, type RouteRequest } from '../context.js';
import { HttpError } from '../errors.js';
import type { HttpDependencies } from '../dependencies.js';
import type { RateLimiter } from '../rate-limit.js';

/** 好友集合下的固定子路径，保留给各自的路由，不能解析成账号 id。 */
const FRIEND_SUBROUTES = new Set(['search', 'requests', 'invitations', 'pending-count']);

export async function handleFriendsRoutes(
  { req, res, method, path, url }: RouteRequest,
  deps: HttpDependencies,
  limiter: RateLimiter,
): Promise<boolean> {
  if (!path.startsWith('/api/friends')) return false;
  const actor = await authenticate(req, deps);
  // 按账号计数：认证路由按 IP 计数，这里更关心单个账号的滥用，也避开反向代理下全员共享一个桶。
  guardRateLimitKey(limiter, `friends:${actor.id}`);
  const publish = (accountId: string, event: AccountEventDto): void => {
    deps.publishAccountEvent?.({ accountId, event });
  };
  const actorProfile = projectedPublicProfile(actor);

  if (path === '/api/friends/search' && method === 'GET') {
    const query = Object.fromEntries([...url.searchParams].map(([key, value]) => [key, key === 'limit' && /^\d+$/.test(value) ? Number(value) : value]));
    const input = parseBody<FriendSearchRequest>(friendSearchRequestSchema, query);
    const results = await deps.friends.search(actor.id, input.q, input.limit);
    sendJson(res, 200, friendSearchResponseSchema.parse({ results }));
    return true;
  }

  if (path === '/api/friends' && method === 'GET') {
    sendJson(res, 200, friendListResponseSchema.parse(await deps.friends.list(actor.id)));
    return true;
  }

  if (path === '/api/friends/pending-count' && method === 'GET') {
    const [banner, requests, invitations] = await Promise.all([
      deps.siteBanner.read(),
      deps.friends.countIncomingRequests(actor.id),
      deps.invitations ? deps.invitations.countIncoming(actor.id) : 0,
    ]);
    sendJson(res, 200, friendPendingCountResponseSchema.parse({ requests, invitations, ...(banner.content && { banner }) }));
    return true;
  }

  if (path === '/api/friends/requests' && method === 'GET') {
    sendJson(res, 200, friendRequestListResponseSchema.parse(await deps.friends.listRequests(actor.id)));
    return true;
  }

  if (path === '/api/friends/requests' && method === 'POST') {
    const input = parseBody<SendFriendRequest>(sendFriendRequestSchema, await readJsonBody(req, deps.bodyLimitBytes));
    const request = await deps.friends.sendRequest(actor.id, input.accountId as AccountId, input.message);
    publish(request.to.id, { version: PROTOCOL_VERSION, kind: 'event', type: 'friend.requested', payload: { request } });
    sendJson(res, 201, sendFriendRequestResponseSchema.parse({ request }));
    return true;
  }

  const requestAction = /^\/api\/friends\/requests\/([^/]+)\/(accept|decline)$/.exec(path);
  if (requestAction && method === 'POST') {
    const requestId = pathIdentifier(requestAction[1]!);
    if (requestAction[2] === 'accept') {
      const friend = await deps.friends.acceptRequest(actor.id, requestId);
      // 每一侧收到的都是“对方”的投影，客户端可直接合并进自己的好友列表。
      const actorLastActiveAt = await deps.accounts.getLastActive(actor.id);
      publish(friend.profile.id, {
        version: PROTOCOL_VERSION, kind: 'event', type: 'friend.request-resolved',
        payload: { requestId, status: 'accepted', friend: { profile: actorProfile, friendsSince: friend.friendsSince, remark: null, lastActiveAt: actorLastActiveAt } },
      });
      publish(actor.id, {
        version: PROTOCOL_VERSION, kind: 'event', type: 'friend.request-resolved',
        payload: { requestId, status: 'accepted', friend },
      });
      sendJson(res, 200, acceptFriendResponseSchema.parse({ friend }));
    } else {
      const resolved = await deps.friends.declineRequest(actor.id, requestId);
      publish(resolved.fromId, {
        version: PROTOCOL_VERSION, kind: 'event', type: 'friend.request-resolved',
        payload: { requestId: resolved.requestId, status: 'declined' },
      });
      sendJson(res, 200, friendRequestResolvedResponseSchema.parse({ ok: true }));
    }
    return true;
  }

  const requestMatch = /^\/api\/friends\/requests\/([^/]+)$/.exec(path);
  if (requestMatch && method === 'DELETE') {
    const resolved = await deps.friends.cancelRequest(actor.id, pathIdentifier(requestMatch[1]!));
    publish(resolved.toId, {
      version: PROTOCOL_VERSION, kind: 'event', type: 'friend.request-resolved',
      payload: { requestId: resolved.requestId, status: 'cancelled' },
    });
    sendJson(res, 200, friendRequestResolvedResponseSchema.parse({ ok: true }));
    return true;
  }

  if (deps.invitations) {
    if (path === '/api/friends/invitations' && method === 'GET') {
      sendJson(res, 200, friendInvitationListResponseSchema.parse(await deps.invitations.list(actor.id)));
      return true;
    }
    if (path === '/api/friends/invitations' && method === 'POST') {
      const input = parseBody<SendFriendInvitation>(sendFriendInvitationSchema, await readJsonBody(req, deps.bodyLimitBytes));
      const { invitation, recipientId, created } = await deps.invitations.invite(actor, input.accountId as AccountId);
      // 重复邀请返回原记录；只在新邀请时推送，避免每次点击都弹一次。
      if (created) {
        publish(recipientId, { version: PROTOCOL_VERSION, kind: 'event', type: 'invitation.received', payload: { invitation } });
      }
      sendJson(res, 201, friendInvitationResponseSchema.parse({ invitation }));
      return true;
    }
    const invitationAction = /^\/api\/friends\/invitations\/([^/]+)\/(accept|decline)$/.exec(path);
    if (invitationAction && method === 'POST') {
      const invitationId = pathIdentifier(invitationAction[1]!);
      if (invitationAction[2] === 'accept') {
        const joined = await deps.invitations.accept(actor, invitationId);
        publish(joined.inviterId, {
          version: PROTOCOL_VERSION, kind: 'event', type: 'invitation.resolved',
          payload: { invitationId: joined.invitationId, status: 'accepted' },
        });
        // 入房会作废同一房间的其他邀请；对应邀请人也需要收到撤销事件。
        for (const superseded of joined.superseded) {
          publish(superseded.inviterId, {
            version: PROTOCOL_VERSION, kind: 'event', type: 'invitation.resolved',
            payload: { invitationId: superseded.invitationId, status: 'cancelled' },
          });
        }
        sendJson(res, 200, acceptFriendInvitationResponseSchema.parse({ room: joined.room }));
      } else {
        const resolved = await deps.invitations.decline(actor, invitationId);
        publish(resolved.inviterId, {
          version: PROTOCOL_VERSION, kind: 'event', type: 'invitation.resolved',
          payload: { invitationId: resolved.invitationId, status: 'declined' },
        });
        sendJson(res, 200, friendInvitationResolvedResponseSchema.parse({ ok: true }));
      }
      return true;
    }
    const invitationMatch = /^\/api\/friends\/invitations\/([^/]+)$/.exec(path);
    if (invitationMatch && method === 'DELETE') {
      const resolved = await deps.invitations.cancel(actor, pathIdentifier(invitationMatch[1]!));
      publish(resolved.inviteeId, {
        version: PROTOCOL_VERSION, kind: 'event', type: 'invitation.resolved',
        payload: { invitationId: resolved.invitationId, status: 'cancelled' },
      });
      sendJson(res, 200, friendInvitationResolvedResponseSchema.parse({ ok: true }));
      return true;
    }
  }

  const remarkMatch = /^\/api\/friends\/([^/]+)\/remark$/.exec(path);
  if (remarkMatch && method === 'PATCH') {
    const friendId = pathIdentifier(remarkMatch[1]!);
    if (FRIEND_SUBROUTES.has(friendId)) throw new HttpError(404, 'invalid-request', 'not found');
    const input = parseBody<UpdateFriendRemark>(updateFriendRemarkRequestSchema, await readJsonBody(req, deps.bodyLimitBytes));
    const result = await deps.friends.setRemark(actor.id, friendId as AccountId, input.remark);
    // 备注是查看者私有的，不向对方推送事件。
    sendJson(res, 200, friendRemarkResponseSchema.parse(result));
    return true;
  }

  const friendMatch = /^\/api\/friends\/([^/]+)$/.exec(path);
  if (friendMatch && method === 'DELETE') {
    const friendId = pathIdentifier(friendMatch[1]!);
    // 集合子路径不能被当作账号 id：否则 DELETE /api/friends/invitations 会被误判成删好友。
    if (FRIEND_SUBROUTES.has(friendId)) throw new HttpError(404, 'invalid-request', 'not found');
    const targetId = friendId as AccountId;
    const invitations = deps.invitations;
    const remove = async () => {
      await deps.friends.removeFriend(actor.id, targetId);
      return invitations?.cancelBetween(actor.id, targetId) ?? [];
    };
    const cancelled = invitations ? await invitations.withFriendship(actor.id, targetId, remove) : await remove();
    for (const invitation of cancelled) {
      publish(invitation.fromId === actor.id ? invitation.toId : invitation.fromId, {
        version: PROTOCOL_VERSION, kind: 'event', type: 'invitation.resolved',
        payload: { invitationId: invitation.invitationId, status: 'cancelled' },
      });
    }
    publish(targetId, { version: PROTOCOL_VERSION, kind: 'event', type: 'friend.removed', payload: { accountId: actor.id } });
    sendJson(res, 200, removeFriendResponseSchema.parse({ ok: true }));
    return true;
  }
  return false;
}
