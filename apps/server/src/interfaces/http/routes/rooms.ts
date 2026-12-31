import { randomUUID } from 'node:crypto';
import type { AccountId, RoomId } from '@ticktale/core';
import { ROOM_CODE_SOURCE } from '@ticktale/core';
import {
  PROTOCOL_VERSION, accountProfileSchema, activeRoomResponseSchema, createRoomRequestSchema,
  joinRoomRequestSchema, listRoomsRequestSchema, listRoomsResponseSchema, roomRequestSchema, roomViewSchema,
  roomInvitePreviewSchema, roomInviteResponseSchema, roomShareRequestSchema, roomAccessRequestSchema,
} from '@ticktale/protocol';
import { readJsonBody } from '../body.js';
import { authenticateRoom, guardRateLimit, guardRateLimitKey, parseBody, sendJson, type RouteRequest } from '../context.js';
import { HttpError } from '../errors.js';
import type { HttpDependencies } from '../dependencies.js';
import type { RateLimiter } from '../rate-limit.js';

export async function handleRoomsRoutes(
  { req, res, method, path, url }: RouteRequest,
  deps: HttpDependencies,
  limiter: RateLimiter,
): Promise<boolean> {
  if (path === '/api/room-invites/preview' && method === 'POST' && deps.roomInvites) {
    guardRateLimit(limiter, req, path);
    const { token } = parseBody(roomInviteResponseSchema, await readJsonBody(req, 1024));
    const { room, bypass } = await deps.roomInvites.preview(token);
    sendJson(res, 200, roomInvitePreviewSchema.parse({
      id: room.id, title: room.title, status: room.status, memberCount: room.members.length,
      memberLimit: room.memberLimit, hasKey: room.hasKey, allowGuests: room.allowGuests, bypass,
      ...(room.status === 'playing' && room.extras?.canRequest && { canRequest: true }),
    }));
    return true;
  }
  if (!deps.application || !path.startsWith('/api/rooms')) return false;
  const profile = accountProfileSchema.parse(await authenticateRoom(req, deps));
  const action = new RegExp(`^/api/rooms/(${ROOM_CODE_SOURCE})/(share|access)$`).exec(path);
  if (method === 'POST' && action && deps.roomInvites) {
    guardRateLimitKey(limiter, 'invite:' + profile.id);
    const id = action[1] as RoomId, actor = profile.id as AccountId;
    const body = await readJsonBody(req, 1024);
    if (action[2] === 'share') {
      const { kind } = parseBody(roomShareRequestSchema, body);
      const token = await deps.roomInvites.share(id, actor, kind);
      sendJson(res, 200, roomInviteResponseSchema.parse({ token }));
    } else {
      const patch = parseBody(roomAccessRequestSchema, body);
      sendJson(res, 200, roomViewSchema.parse(await deps.roomInvites.access(id, actor, patch)));
    }
    return true;
  }
  const envelope = { version: PROTOCOL_VERSION, kind: 'request' as const, requestId: randomUUID() };
  if (path === '/api/rooms/mine' && method === 'GET') {
    const result = await deps.application.request(profile, { ...envelope, type: 'room.mine', payload: {} });
    sendJson(res, 200, activeRoomResponseSchema.parse(result));
    return true;
  }
  if (path === '/api/rooms' && method === 'POST') {
    const payload = parseBody(createRoomRequestSchema, await readJsonBody(req, deps.bodyLimitBytes));
    sendJson(res, 201, roomViewSchema.parse(await deps.application.request(profile, { ...envelope, type: 'room.create', payload })));
    return true;
  }
  if (path === '/api/rooms' && method === 'GET') {
    const query = Object.fromEntries([...url.searchParams].map(([key, value]) => [key, /^\d+$/.test(value) ? Number(value) : value]));
    const payload = parseBody(listRoomsRequestSchema, query);
    sendJson(res, 200, listRoomsResponseSchema.parse(await deps.application.request(profile, { ...envelope, type: 'room.list', payload })));
    return true;
  }
  const match = /^\/api\/rooms\/([^/]+)(\/join)?$/.exec(path);
  if (match && method === 'POST' && match[2]) {
    const body = await readJsonBody(req, deps.bodyLimitBytes);
    if (!body || typeof body !== 'object' || Array.isArray(body) || 'roomId' in body) throw new HttpError(400, 'invalid-request', 'invalid join body');
    const payload = parseBody(joinRoomRequestSchema, { ...body, roomId: decodeURIComponent(match[1]!) });
    sendJson(res, 200, roomViewSchema.parse(await deps.application.request(profile, { ...envelope, type: 'room.join', payload })));
    return true;
  }
  if (match && method === 'GET' && !match[2]) {
    const payload = parseBody(roomRequestSchema, { roomId: decodeURIComponent(match[1]!) });
    sendJson(res, 200, roomViewSchema.parse(await deps.application.request(profile, { ...envelope, type: 'room.get', payload })));
    return true;
  }
  return false;
}
