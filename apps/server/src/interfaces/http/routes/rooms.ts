import { randomUUID } from 'node:crypto';
import {
  PROTOCOL_VERSION, accountProfileSchema, activeRoomResponseSchema, createRoomRequestSchema,
  joinRoomRequestSchema, listRoomsRequestSchema, listRoomsResponseSchema, roomRequestSchema, roomViewSchema,
} from '@ticktale/protocol';
import { readJsonBody } from '../body.js';
import { authenticate, parseBody, sendJson, type RouteRequest } from '../context.js';
import { HttpError } from '../errors.js';
import type { HttpDependencies } from '../dependencies.js';

export async function handleRoomsRoutes(
  { req, res, method, path, url }: RouteRequest,
  deps: HttpDependencies,
): Promise<boolean> {
  if (!deps.application || !path.startsWith('/api/rooms')) return false;
  const profile = accountProfileSchema.parse(await authenticate(req, deps));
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
