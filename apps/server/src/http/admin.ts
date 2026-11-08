import type { IncomingMessage, ServerResponse } from 'node:http';
import type { AccountAdministrationService, AccountService } from '@ticktale/accounts';
import type { AccountId, RoomId } from '@ticktale/core';
import type { RoomAdministration } from '@ticktale/room';
import {
  adminAccountListRequestSchema, adminAccountListResponseSchema, adminAccountResponseSchema,
  adminRoomListRequestSchema, adminRoomListResponseSchema, adminRoomResponseSchema, updateAccountStatusRequestSchema,
} from '@ticktale/protocol';
import type { AdminAccountListRequest, AdminRoomListRequest, UpdateAccountStatusRequest } from '@ticktale/protocol';
import type { Logger } from '../logger.js';
import { readJsonBody } from './body.js';
import { guardRateLimitKey, parseBody, pathIdentifier, requireAdmin, sendJson } from './context.js';
import type { SessionAuthDeps } from './context.js';
import { HttpError } from './errors.js';
import type { RateLimiter } from './rate-limit.js';

export interface AdminHttpDeps extends SessionAuthDeps {
  readonly accounts: AccountService;
  readonly administration: AccountAdministrationService;
  readonly roomAdministration?: RoomAdministration;
  readonly bodyLimitBytes: number;
  readonly logger?: Logger;
}

const ACCOUNT_ACTIONS = /^\/api\/admin\/accounts\/([^/]+)\/status$/;
const ROOM_ACTIONS = /^\/api\/admin\/rooms\/([^/]+)\/close$/;

/** 返回 true 表示已处理；false 交给宿主继续匹配并最终 404。 */
export async function handleAdminRoutes(args: {
  readonly req: IncomingMessage;
  readonly res: ServerResponse;
  readonly method: string;
  readonly path: string;
  readonly url: URL;
  readonly deps: AdminHttpDeps;
  readonly limiter: RateLimiter;
}): Promise<boolean> {
  const { req, res, method, path, url, deps, limiter } = args;

  if (method === 'GET' && path === '/api/admin/accounts') {
    const actor = await requireAdmin(req, deps);
    guardRateLimitKey(limiter, `admin:${actor.id}`);
    const input = parseBody<AdminAccountListRequest>(
      adminAccountListRequestSchema,
      queryObject(url, ['offset', 'limit']),
    );
    sendJson(res, 200, adminAccountListResponseSchema.parse(await deps.administration.list(input)));
    return true;
  }

  const accountMatch = ACCOUNT_ACTIONS.exec(path);
  if (accountMatch && method === 'PATCH') {
    const actor = await requireAdmin(req, deps);
    guardRateLimitKey(limiter, `admin:${actor.id}`);
    const targetId = pathIdentifier(accountMatch[1]!) as AccountId;
    const input = parseBody<UpdateAccountStatusRequest>(
      updateAccountStatusRequestSchema,
      await readJsonBody(req, deps.bodyLimitBytes),
    );
    if (input.status === 'disabled') {
      if (targetId === actor.id) throw new HttpError(403, 'forbidden', 'cannot disable your own account');
      const target = await deps.accounts.getProfile(targetId);
      if (target?.role === 'admin') throw new HttpError(403, 'forbidden', 'cannot disable another administrator');
    }
    const account = input.status === 'disabled'
      ? await deps.administration.disable(targetId)
      : await deps.administration.enable(targetId);
    logAction(deps.logger, actor.id, `account.${input.status}`, targetId);
    sendJson(res, 200, adminAccountResponseSchema.parse({ account }));
    return true;
  }

  if (method === 'GET' && path === '/api/admin/rooms') {
    const actor = await requireAdmin(req, deps);
    guardRateLimitKey(limiter, `admin:${actor.id}`);
    const input = parseBody<AdminRoomListRequest>(
      adminRoomListRequestSchema,
      queryObject(url, ['offset', 'limit']),
    );
    if (!deps.roomAdministration) throw new HttpError(404, 'invalid-request', 'not found');
    sendJson(res, 200, adminRoomListResponseSchema.parse(await deps.roomAdministration.listAll(input)));
    return true;
  }

  const roomMatch = ROOM_ACTIONS.exec(path);
  if (roomMatch && method === 'POST') {
    const actor = await requireAdmin(req, deps);
    guardRateLimitKey(limiter, `admin:${actor.id}`);
    if (!deps.roomAdministration) throw new HttpError(404, 'invalid-request', 'not found');
    const roomId = pathIdentifier(roomMatch[1]!) as RoomId;
    const room = await deps.roomAdministration.forceClose(roomId);
    logAction(deps.logger, actor.id, 'room.close', roomId);
    sendJson(res, 200, adminRoomResponseSchema.parse({ room }));
    return true;
  }

  return false;
}

/** 只把分页字段转成数字；query/status 保持字符串，避免数字用户名被误转。 */
function queryObject(url: URL, numericKeys: readonly string[]): Record<string, unknown> {
  const output: Record<string, unknown> = {};
  for (const [key, value] of url.searchParams) {
    output[key] = numericKeys.includes(key) && /^\d+$/.test(value) ? Number(value) : value;
  }
  return output;
}

function logAction(logger: Logger | undefined, actorId: AccountId, action: string, targetId: string): void {
  logger?.info(`admin action ${JSON.stringify({ actorId, action, targetId })}`);
}
