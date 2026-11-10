import type { IncomingMessage, ServerResponse } from 'node:http';
import type {
  AccountAdministrationService, AccountService, InvitationCodeService, RegistrationInvitationService,
} from '@ticktale/accounts';
import type { AccountId, RoomId } from '@ticktale/core';
import type { RoomAdministration } from '@ticktale/room';
import {
  adminAccountListRequestSchema, adminAccountListResponseSchema, adminAccountResponseSchema,
  adminRoomListRequestSchema, adminRoomListResponseSchema, adminRoomResponseSchema,
  createInvitationCodeRequestSchema, invitationCodeListRequestSchema, invitationCodeListResponseSchema,
  invitationCodeResponseSchema,
  resetAccountPasswordRequestSchema, updateAccountEmailRequestSchema, updateAccountStatusRequestSchema,
  createRegistrationInvitationRequestSchema, createRegistrationInvitationResponseSchema,
  registrationInvitationListRequestSchema, registrationInvitationListResponseSchema, registrationInvitationResponseSchema,
} from '@ticktale/protocol';
import type {
  AdminAccountListRequest, AdminRoomListRequest, CreateInvitationCodeRequest, InvitationCodeListRequest,
  ResetAccountPasswordRequest, UpdateAccountEmailRequest, UpdateAccountStatusRequest,
} from '@ticktale/protocol';
import type { Logger } from '../logger.js';
import { readJsonBody } from './body.js';
import { guardRateLimitKey, parseBody, pathIdentifier, requireAdmin, sendJson } from './context.js';
import type { SessionAuthDeps } from './context.js';
import { HttpError } from './errors.js';
import type { RateLimiter } from './rate-limit.js';

export interface AdminHttpDeps extends SessionAuthDeps {
  readonly accounts: AccountService;
  readonly administration: AccountAdministrationService;
  readonly registrationInvitations: RegistrationInvitationService;
  readonly invitationCodes: InvitationCodeService;
  readonly roomAdministration?: RoomAdministration;
  readonly bodyLimitBytes: number;
  readonly logger?: Logger;
}

const ACCOUNT_ACTIONS = /^\/api\/admin\/accounts\/([^/]+)\/status$/;
const ACCOUNT_EMAIL = /^\/api\/admin\/accounts\/([^/]+)\/email$/;
const ACCOUNT_PASSWORD_RESET = /^\/api\/admin\/accounts\/([^/]+)\/reset-password$/;
const ROOM_ACTIONS = /^\/api\/admin\/rooms\/([^/]+)\/close$/;
const REGISTRATION_INVITATION = /^\/api\/admin\/registration-invitations\/([^/]+)$/;
const INVITATION_REVOKE = /^\/api\/admin\/invitations\/([^/]+)\/revoke$/;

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

  if (path === '/api/admin/registration-invitations' && (method === 'GET' || method === 'POST')) {
    const actor = await requireAdmin(req, deps);
    guardRateLimitKey(limiter, `admin:${actor.id}`);
    if (method === 'GET') {
      const input = parseBody(registrationInvitationListRequestSchema, queryObject(url, ['offset', 'limit']));
      const page = await deps.registrationInvitations.list(input);
      sendJson(res, 200, registrationInvitationListResponseSchema.parse({ ...page, invitations: await invitationProfiles(page.invitations, deps.administration) }));
    } else {
      parseBody(createRegistrationInvitationRequestSchema, await readJsonBody(req, deps.bodyLimitBytes));
      const created = await deps.registrationInvitations.create(actor.id);
      logAction(deps.logger, actor.id, 'registration-invitation.create', created.invitation.id);
      const [invitation] = await invitationProfiles([created.invitation], deps.administration);
      sendJson(res, 201, createRegistrationInvitationResponseSchema.parse({ ...created, invitation }));
    }
    return true;
  }

  const registrationInvitationMatch = REGISTRATION_INVITATION.exec(path);
  if (registrationInvitationMatch && method === 'DELETE') {
    const actor = await requireAdmin(req, deps);
    guardRateLimitKey(limiter, `admin:${actor.id}`);
    const invitationId = pathIdentifier(registrationInvitationMatch[1]!);
    const invitation = await deps.registrationInvitations.revoke(invitationId);
    logAction(deps.logger, actor.id, 'registration-invitation.revoke', invitationId);
    sendJson(res, 200, registrationInvitationResponseSchema.parse({ invitation: (await invitationProfiles([invitation], deps.administration))[0] }));
    return true;
  }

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

  const emailMatch = ACCOUNT_EMAIL.exec(path);
  if (emailMatch && method === 'PATCH') {
    const actor = await requireAdmin(req, deps);
    guardRateLimitKey(limiter, `admin:${actor.id}`);
    const targetId = pathIdentifier(emailMatch[1]!) as AccountId;
    const target = await deps.administration.find(targetId);
    if (!target) throw new HttpError(404, 'account-not-found', 'account not found');
    // 改他人邮箱可用于接管找回渠道；与停用、重置密码一致不允许跨管理员操作。
    if (target.role === 'admin' && targetId !== actor.id) {
      throw new HttpError(403, 'forbidden', "cannot change another administrator's email");
    }
    const input = parseBody<UpdateAccountEmailRequest>(
      updateAccountEmailRequestSchema,
      await readJsonBody(req, deps.bodyLimitBytes),
    );
    const account = await deps.administration.updateEmail(targetId, input.email);
    logAction(deps.logger, actor.id, 'account.email', targetId);
    sendJson(res, 200, adminAccountResponseSchema.parse({ account }));
    return true;
  }

  const passwordMatch = ACCOUNT_PASSWORD_RESET.exec(path);
  if (passwordMatch && method === 'POST') {
    const actor = await requireAdmin(req, deps);
    guardRateLimitKey(limiter, `admin:${actor.id}`);
    const targetId = pathIdentifier(passwordMatch[1]!) as AccountId;
    const target = await deps.administration.find(targetId);
    if (!target) throw new HttpError(404, 'account-not-found', 'account not found');
    // 重置他人密码等于接管其账号；与停用一样不允许跨管理员操作。
    if (target.role === 'admin' && targetId !== actor.id) {
      throw new HttpError(403, 'forbidden', "cannot reset another administrator's password");
    }
    const input = parseBody<ResetAccountPasswordRequest>(
      resetAccountPasswordRequestSchema,
      await readJsonBody(req, deps.bodyLimitBytes),
    );
    const account = await deps.administration.resetPassword(targetId, input.password);
    logAction(deps.logger, actor.id, 'account.password-reset', targetId);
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

  if (method === 'POST' && path === '/api/admin/invitations') {
    const actor = await requireAdmin(req, deps);
    guardRateLimitKey(limiter, `admin:${actor.id}`);
    const input = parseBody<CreateInvitationCodeRequest>(
      createInvitationCodeRequestSchema,
      await readJsonBody(req, deps.bodyLimitBytes),
    );
    const invitation = await deps.invitationCodes.create(input, actor.id);
    logAction(deps.logger, actor.id, 'invitation.create', invitation.id);
    sendJson(res, 201, invitationCodeResponseSchema.parse({ invitation: (await invitationProfiles([invitation], deps.administration))[0] }));
    return true;
  }

  if (method === 'GET' && path === '/api/admin/invitations') {
    const actor = await requireAdmin(req, deps);
    guardRateLimitKey(limiter, `admin:${actor.id}`);
    const input = parseBody<InvitationCodeListRequest>(
      invitationCodeListRequestSchema,
      queryObject(url, ['offset', 'limit']),
    );
    const page = await deps.invitationCodes.list(input);
    sendJson(res, 200, invitationCodeListResponseSchema.parse({ ...page, invitations: await invitationProfiles(page.invitations, deps.administration) }));
    return true;
  }

  const invitationMatch = INVITATION_REVOKE.exec(path);
  if (invitationMatch && method === 'POST') {
    const actor = await requireAdmin(req, deps);
    guardRateLimitKey(limiter, `admin:${actor.id}`);
    const invitation = await deps.invitationCodes.revoke(pathIdentifier(invitationMatch[1]!));
    logAction(deps.logger, actor.id, 'invitation.revoke', invitation.id);
    sendJson(res, 200, invitationCodeResponseSchema.parse({ invitation: (await invitationProfiles([invitation], deps.administration))[0] }));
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

async function invitationProfiles<T extends { createdBy: AccountId; usedBy?: AccountId | null }>(
  invitations: readonly T[], administration: AccountAdministrationService,
) {
  const ids = invitations.flatMap(row => row.usedBy ? [row.createdBy, row.usedBy] : [row.createdBy]);
  const profiles = new Map((await administration.findMany(ids)).map(account => [account.id, { username: account.username, displayName: account.displayName }]));
  return invitations.map(row => ({ ...row, createdByProfile: profiles.get(row.createdBy) ?? null,
    ...('usedBy' in row ? { usedByProfile: row.usedBy ? profiles.get(row.usedBy) ?? null : null } : {}),
  }));
}
