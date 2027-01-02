import { ADMISSION_PLUGIN_ID_PATTERN } from '@ticktale/accounts';
import type {
  AccountAdministrationService, AccountService, AdmissionPluginStatus, AdmissionSettings, AiPresetService,
  AvatarFrameService, BubbleThemeService, CardBackService, InvitationCodeService,
} from '@ticktale/accounts';
import type { AccountId, RoomId } from '@ticktale/core';
import type { CaptchaSettings } from '@ticktale/persistence';
import type { ServerRoomAdministration } from '../../../application/records/room-history.js';
import {
  adminAccountListRequestSchema, adminAccountListResponseSchema, adminAccountResponseSchema,
  adminAdmissionPluginListResponseSchema, adminAdmissionPluginResponseSchema,
  adminAiPresetListResponseSchema, adminAvatarFrameListResponseSchema, adminBubbleThemeListResponseSchema,
  adminCaptchaSettingsSchema, adminCardBackListResponseSchema,
  adminRoomListRequestSchema, adminRoomListResponseSchema, adminRoomResponseSchema,
  adminRoomCloseQuerySchema, adminRoomHistoryRequestSchema, adminRoomHistoryResponseSchema,
  adminServerStatusResponseSchema, adminUsageQuerySchema, adminUsageResponseSchema,
  adminGuestUsageQuerySchema, adminGuestUsageResponseSchema, type AdminGuestUsageQuery, type AdminGuestUsageResponse,
  adminNetworksQuerySchema, adminNetworksResponseSchema, type AdminNetworksQuery, type AdminNetworksResponse,
  aiPresetResponseSchema, avatarFrameResponseSchema, bubbleThemeResponseSchema, cardBackResponseSchema,
  createAiPresetRequestSchema, createAvatarFrameRequestSchema, createBubbleThemeRequestSchema,
  createCardBackRequestSchema,
  createInvitationCodeRequestSchema,
  deleteAiPresetResponseSchema, deleteAvatarFrameResponseSchema, deleteBubbleThemeResponseSchema,
  deleteCardBackResponseSchema,
  invitationCodeListRequestSchema, invitationCodeListResponseSchema,
  invitationCodeResponseSchema, replaceAvatarFrameImageRequestSchema, replaceBubbleThemeImageRequestSchema,
  replaceCardBackImageRequestSchema,
  resetAccountPasswordRequestSchema, updateAccountEmailRequestSchema, updateAccountStatusRequestSchema,
  updateAdmissionPluginRequestSchema,
  updateAiPresetRequestSchema, updateAvatarFrameRequestSchema, updateBubbleThemeRequestSchema,
  updateCardBackRequestSchema,
} from '@ticktale/protocol';
import type {
  AdminAccountListRequest, AdminRoomListRequest, AdminUsageQuery, AdminUsageResponse, CreateAiPresetRequest, CreateInvitationCodeRequest,
  InvitationCodeListRequest, ResetAccountPasswordRequest, UpdateAccountEmailRequest, UpdateAccountStatusRequest,
  UpdateAdmissionPluginRequest,
  UpdateAiPresetRequest,
} from '@ticktale/protocol';
import { consoleLogger, type Logger } from '../../../infrastructure/logger.js';
import { readJsonBody } from '../body.js';
import { guardRateLimitKey, parseBody, pathIdentifier, requireAdmin, sendJson } from '../context.js';
import type { RequestSchema, RouteRequest, SessionAuthDeps } from '../context.js';
import { HttpError } from '../errors.js';
import type { RateLimiter } from '../rate-limit.js';
import { readServerStatus } from '../../../infrastructure/server-status.js';

export interface AdminHttpDeps extends SessionAuthDeps {
  readonly storage: 'memory' | 'pglite' | 'database';
  readonly accounts: AccountService;
  readonly administration: AccountAdministrationService;
  readonly invitationCodes: InvitationCodeService;
  readonly admissions: AdmissionSettings;
  readonly captchaSettings: CaptchaSettings;
  readonly aiPresets: AiPresetService;
  readonly avatarFrames: AvatarFrameService;
  readonly bubbleThemes: BubbleThemeService;
  readonly cardBacks: CardBackService;
  readonly roomAdministration?: ServerRoomAdministration;
  readonly readUsage?: (input: AdminUsageQuery) => Promise<AdminUsageResponse>;
  readonly readGuestUsage?: (input: AdminGuestUsageQuery) => Promise<AdminGuestUsageResponse>;
  readonly readNetworks?: (input: AdminNetworksQuery) => Promise<AdminNetworksResponse>;
  readonly bodyLimitBytes: number;
  readonly avatarBodyLimitBytes: number;
  readonly logger?: Logger;
}

const ACCOUNT_ACTIONS = /^\/api\/admin\/accounts\/([^/]+)\/status$/;
const ACCOUNT_EMAIL = /^\/api\/admin\/accounts\/([^/]+)\/email$/;
const ACCOUNT_PASSWORD_RESET = /^\/api\/admin\/accounts\/([^/]+)\/reset-password$/;
const ROOM_ACTIONS = /^\/api\/admin\/rooms\/([^/]+)\/close$/;
const INVITATION_REVOKE = /^\/api\/admin\/invitations\/([^/]+)\/revoke$/;
const AI_PRESET_ACTIONS = /^\/api\/admin\/ai-presets\/([^/]+)$/;
const AI_PRESET_DISABLE = /^\/api\/admin\/ai-presets\/([^/]+)\/disable$/;
const AI_PRESET_ENABLE = /^\/api\/admin\/ai-presets\/([^/]+)\/enable$/;
const AI_PRESET_CLEANUP = /^\/api\/admin\/ai-presets\/([^/]+)\/cleanup$/;
const ADMISSION_PLUGIN_ACTION = /^\/api\/admin\/admission-plugins\/([^/]+)$/;

/** 响应 schema 只需 parse；校验失败与成功分支都由各自协议 schema 决定。 */
interface ParseSchema {
  parse(value: unknown): unknown;
}

interface AdminAssetRouteDefinition<TCreateInput, TReplaceInput, TUpdateInput> {
  readonly basePath: string;
  readonly action: string;
  readonly listKey: string;
  readonly itemKey: string;
  readonly itemPattern: RegExp;
  readonly imagePattern: RegExp;
  readonly listSchema: ParseSchema;
  readonly itemSchema: ParseSchema;
  readonly deleteSchema: ParseSchema;
  readonly createSchema: RequestSchema<TCreateInput>;
  readonly replaceImageSchema: RequestSchema<TReplaceInput>;
  readonly updateSchema: RequestSchema<TUpdateInput>;
}

interface AdminAssetRouteConfig<TCreateInput, TReplaceInput, TUpdateInput>
  extends Omit<AdminAssetRouteDefinition<TCreateInput, TReplaceInput, TUpdateInput>, 'basePath' | 'itemPattern' | 'imagePattern'> {
  readonly segment: string;
}

function adminAssetRouteDefinition<TCreateInput, TReplaceInput, TUpdateInput>(
  config: AdminAssetRouteConfig<TCreateInput, TReplaceInput, TUpdateInput>,
): AdminAssetRouteDefinition<TCreateInput, TReplaceInput, TUpdateInput> {
  const basePath = `/api/admin/${config.segment}`;
  return {
    ...config,
    basePath,
    // 与原先逐条书写的正则等价：id 段不跨斜杠，换图路径只在末尾多 /image。
    itemPattern: new RegExp(`^${basePath}/([^/]+)$`),
    imagePattern: new RegExp(`^${basePath}/([^/]+)/image$`),
  };
}

/** 素材服务返回的实体都带 id 用于审计；换图入参差异由各配置适配。 */
interface AdminAssetRouteOperations<TCreateInput, TReplaceInput, TUpdateInput> {
  readonly listAdmin: () => Promise<readonly unknown[]>;
  readonly create: (input: TCreateInput) => Promise<{ readonly id: string }>;
  readonly replaceImage: (id: string, input: TReplaceInput) => Promise<{ readonly id: string }>;
  readonly update: (id: string, input: TUpdateInput) => Promise<{ readonly id: string }>;
  readonly delete: (id: string) => Promise<{ readonly id: string }>;
}

const AVATAR_FRAME_ADMIN_ROUTE = adminAssetRouteDefinition({
  segment: 'avatar-frames',
  action: 'avatar-frame',
  listKey: 'frames',
  itemKey: 'frame',
  listSchema: adminAvatarFrameListResponseSchema,
  itemSchema: avatarFrameResponseSchema,
  deleteSchema: deleteAvatarFrameResponseSchema,
  createSchema: createAvatarFrameRequestSchema,
  replaceImageSchema: replaceAvatarFrameImageRequestSchema,
  updateSchema: updateAvatarFrameRequestSchema,
});

const BUBBLE_THEME_ADMIN_ROUTE = adminAssetRouteDefinition({
  segment: 'bubble-themes',
  action: 'bubble-theme',
  listKey: 'themes',
  itemKey: 'theme',
  listSchema: adminBubbleThemeListResponseSchema,
  itemSchema: bubbleThemeResponseSchema,
  deleteSchema: deleteBubbleThemeResponseSchema,
  createSchema: createBubbleThemeRequestSchema,
  replaceImageSchema: replaceBubbleThemeImageRequestSchema,
  updateSchema: updateBubbleThemeRequestSchema,
});

const CARD_BACK_ADMIN_ROUTE = adminAssetRouteDefinition({
  segment: 'card-backs',
  action: 'card-back',
  listKey: 'cardBacks',
  itemKey: 'cardBack',
  listSchema: adminCardBackListResponseSchema,
  itemSchema: cardBackResponseSchema,
  deleteSchema: deleteCardBackResponseSchema,
  createSchema: createCardBackRequestSchema,
  replaceImageSchema: replaceCardBackImageRequestSchema,
  updateSchema: updateCardBackRequestSchema,
});

/** 三种装扮素材共享的管理端路由；路径匹配顺序为列表、创建、换图、单条更新与删除。 */
async function handleAdminAssetRoutes(
  request: RouteRequest,
  deps: AdminHttpDeps,
  limiter: RateLimiter,
): Promise<boolean> {
  const handlers = [
    createAdminAssetRouteHandler(AVATAR_FRAME_ADMIN_ROUTE, {
      listAdmin: () => deps.avatarFrames.listAdmin(),
      create: (input) => deps.avatarFrames.create(input),
      replaceImage: (id, input) => deps.avatarFrames.replaceImage(id, input.image),
      update: (id, input) => deps.avatarFrames.update(id, input),
      delete: (id) => deps.avatarFrames.delete(id),
    }, deps),
    createAdminAssetRouteHandler(BUBBLE_THEME_ADMIN_ROUTE, {
      listAdmin: () => deps.bubbleThemes.listAdmin(),
      create: (input) => deps.bubbleThemes.create(input),
      replaceImage: (id, input) => deps.bubbleThemes.replaceImage(id, input),
      update: (id, input) => deps.bubbleThemes.update(id, input),
      delete: (id) => deps.bubbleThemes.delete(id),
    }, deps),
    createAdminAssetRouteHandler(CARD_BACK_ADMIN_ROUTE, {
      listAdmin: () => deps.cardBacks.listAdmin(),
      create: (input) => deps.cardBacks.create(input),
      replaceImage: (id, input) => deps.cardBacks.replaceImage(id, input),
      update: (id, input) => deps.cardBacks.update(id, input),
      delete: (id) => deps.cardBacks.delete(id),
    }, deps),
  ];
  for (const handle of handlers) {
    if (await handle(request, limiter)) return true;
  }
  return false;
}

function createAdminAssetRouteHandler<TCreateInput, TReplaceInput, TUpdateInput>(
  definition: AdminAssetRouteDefinition<TCreateInput, TReplaceInput, TUpdateInput>,
  operations: AdminAssetRouteOperations<TCreateInput, TReplaceInput, TUpdateInput>,
  deps: AdminHttpDeps,
): (request: RouteRequest, limiter: RateLimiter) => Promise<boolean> {
  return async ({ req, res, method, path }, limiter) => {
    if (method === 'GET' && path === definition.basePath) {
      const actor = await requireAdmin(req, deps);
      guardRateLimitKey(limiter, `admin:${actor.id}`);
      sendJson(res, 200, definition.listSchema.parse({ [definition.listKey]: await operations.listAdmin() }));
      return true;
    }

    if (method === 'POST' && path === definition.basePath) {
      const actor = await requireAdmin(req, deps);
      guardRateLimitKey(limiter, `admin:${actor.id}`);
      const input = parseBody<TCreateInput>(
        definition.createSchema,
        await readJsonBody(req, deps.avatarBodyLimitBytes),
      );
      const created = await operations.create(input);
      logAction(deps.logger, actor.id, `${definition.action}.create`, created.id);
      sendJson(res, 201, definition.itemSchema.parse({ [definition.itemKey]: created }));
      return true;
    }

    const imageMatch = definition.imagePattern.exec(path);
    if (imageMatch && method === 'PUT') {
      const actor = await requireAdmin(req, deps);
      guardRateLimitKey(limiter, `admin:${actor.id}`);
      const input = parseBody<TReplaceInput>(
        definition.replaceImageSchema,
        await readJsonBody(req, deps.avatarBodyLimitBytes),
      );
      const updated = await operations.replaceImage(pathIdentifier(imageMatch[1]!), input);
      logAction(deps.logger, actor.id, `${definition.action}.image`, updated.id);
      sendJson(res, 200, definition.itemSchema.parse({ [definition.itemKey]: updated }));
      return true;
    }

    const itemMatch = definition.itemPattern.exec(path);
    if (itemMatch && method === 'PATCH') {
      const actor = await requireAdmin(req, deps);
      guardRateLimitKey(limiter, `admin:${actor.id}`);
      const input = parseBody<TUpdateInput>(
        definition.updateSchema,
        await readJsonBody(req, deps.bodyLimitBytes),
      );
      const updated = await operations.update(pathIdentifier(itemMatch[1]!), input);
      logAction(deps.logger, actor.id, `${definition.action}.update`, updated.id);
      sendJson(res, 200, definition.itemSchema.parse({ [definition.itemKey]: updated }));
      return true;
    }

    if (itemMatch && method === 'DELETE') {
      const actor = await requireAdmin(req, deps);
      guardRateLimitKey(limiter, `admin:${actor.id}`);
      const deleted = await operations.delete(pathIdentifier(itemMatch[1]!));
      logAction(deps.logger, actor.id, `${definition.action}.delete`, deleted.id);
      sendJson(res, 200, definition.deleteSchema.parse({ ok: true }));
      return true;
    }

    return false;
  };
}

/** 返回 true 表示已处理；false 交给宿主继续匹配并最终 404。 */
export async function handleAdminRoutes(
  { req, res, method, path, url }: RouteRequest,
  deps: AdminHttpDeps,
  limiter: RateLimiter,
): Promise<boolean> {
  if (!path.startsWith('/api/admin/')) return false;

  if (method === 'GET' && (path === '/api/admin/usage' || path === '/api/admin/usage/guests' || path === '/api/admin/usage/networks')) {
    const actor = await requireAdmin(req, deps);
    guardRateLimitKey(limiter, `admin:${actor.id}`);
    const params = queryObject(url, ['offset', 'limit']);
    res.setHeader('Cache-Control', 'no-store');
    if (path === '/api/admin/usage/networks') {
      if (!deps.readNetworks) throw new HttpError(404, 'invalid-request', 'not found');
      if (Object.keys(params).length !== url.searchParams.size) throw new HttpError(400, 'invalid-request', 'duplicate query parameter');
      const input = parseBody<AdminNetworksQuery>(adminNetworksQuerySchema, params);
      sendJson(res, 200, adminNetworksResponseSchema.parse(await deps.readNetworks(input)));
      return true;
    }
    if (path === '/api/admin/usage/guests') {
      if (!deps.readGuestUsage) throw new HttpError(404, 'invalid-request', 'not found');
      const input = parseBody<AdminGuestUsageQuery>(adminGuestUsageQuerySchema, params);
      sendJson(res, 200, adminGuestUsageResponseSchema.parse(await deps.readGuestUsage(input)));
      return true;
    }
    if (!deps.readUsage) throw new HttpError(404, 'invalid-request', 'not found');
    const input = parseBody<AdminUsageQuery>(adminUsageQuerySchema, params);
    sendJson(res, 200, adminUsageResponseSchema.parse(await deps.readUsage(input)));
    return true;
  }

  if (method === 'GET' && path === '/api/admin/status') {
    const actor = await requireAdmin(req, deps);
    guardRateLimitKey(limiter, `admin:${actor.id}`);
    sendJson(res, 200, adminServerStatusResponseSchema.parse({ status: readServerStatus(deps.storage) }));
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

  if (method === 'GET' && path === '/api/admin/ai-presets') {
    const actor = await requireAdmin(req, deps);
    guardRateLimitKey(limiter, `admin:${actor.id}`);
    sendJson(res, 200, adminAiPresetListResponseSchema.parse({ presets: await deps.aiPresets.list() }));
    return true;
  }

  if (method === 'POST' && path === '/api/admin/ai-presets') {
    const actor = await requireAdmin(req, deps);
    guardRateLimitKey(limiter, `admin:${actor.id}`);
    const input = parseBody<CreateAiPresetRequest>(
      createAiPresetRequestSchema,
      await readJsonBody(req, deps.bodyLimitBytes),
    );
    const preset = await deps.aiPresets.create(input);
    logAction(deps.logger, actor.id, 'ai-preset.create', preset.id);
    sendJson(res, 201, aiPresetResponseSchema.parse({ preset }));
    return true;
  }

  const aiPresetDisableMatch = AI_PRESET_DISABLE.exec(path);
  if (aiPresetDisableMatch && method === 'POST') {
    const actor = await requireAdmin(req, deps);
    guardRateLimitKey(limiter, `admin:${actor.id}`);
    const preset = await deps.aiPresets.disable(pathIdentifier(aiPresetDisableMatch[1]!));
    logAction(deps.logger, actor.id, 'ai-preset.disable', preset.id);
    sendJson(res, 200, aiPresetResponseSchema.parse({ preset }));
    return true;
  }

  const aiPresetEnableMatch = AI_PRESET_ENABLE.exec(path);
  if (aiPresetEnableMatch && method === 'POST') {
    const actor = await requireAdmin(req, deps);
    guardRateLimitKey(limiter, `admin:${actor.id}`);
    const preset = await deps.aiPresets.enable(pathIdentifier(aiPresetEnableMatch[1]!));
    logAction(deps.logger, actor.id, 'ai-preset.enable', preset.id);
    sendJson(res, 200, aiPresetResponseSchema.parse({ preset }));
    return true;
  }

  const aiPresetCleanupMatch = AI_PRESET_CLEANUP.exec(path);
  if (aiPresetCleanupMatch && method === 'POST') {
    const actor = await requireAdmin(req, deps);
    guardRateLimitKey(limiter, `admin:${actor.id}`);
    // 仅递增修订号：地址不变，但引用该预设的账号下次读取时旧 key 会被清空。
    const preset = await deps.aiPresets.cleanup(pathIdentifier(aiPresetCleanupMatch[1]!));
    logAction(deps.logger, actor.id, 'ai-preset.cleanup', preset.id);
    sendJson(res, 200, aiPresetResponseSchema.parse({ preset }));
    return true;
  }

  const aiPresetMatch = AI_PRESET_ACTIONS.exec(path);
  if (aiPresetMatch && method === 'PATCH') {
    const actor = await requireAdmin(req, deps);
    guardRateLimitKey(limiter, `admin:${actor.id}`);
    const presetId = pathIdentifier(aiPresetMatch[1]!);
    const input = parseBody<UpdateAiPresetRequest>(
      updateAiPresetRequestSchema,
      await readJsonBody(req, deps.bodyLimitBytes),
    );
    const preset = await deps.aiPresets.update(presetId, input);
    logAction(deps.logger, actor.id, 'ai-preset.update', preset.id);
    sendJson(res, 200, aiPresetResponseSchema.parse({ preset }));
    return true;
  }

  if (aiPresetMatch && method === 'DELETE') {
    const actor = await requireAdmin(req, deps);
    guardRateLimitKey(limiter, `admin:${actor.id}`);
    const preset = await deps.aiPresets.delete(pathIdentifier(aiPresetMatch[1]!));
    logAction(deps.logger, actor.id, 'ai-preset.delete', preset.id);
    sendJson(res, 200, deleteAiPresetResponseSchema.parse({ ok: true }));
    return true;
  }

  if (await handleAdminAssetRoutes({ req, res, method, path, url }, deps, limiter)) return true;

  if (method === 'GET' && (path === '/api/admin/rooms' || path === '/api/admin/rooms/history')) {
    const actor = await requireAdmin(req, deps);
    guardRateLimitKey(limiter, `admin:${actor.id}`);
    res.setHeader('Cache-Control', 'no-store');
    if (path === '/api/admin/rooms/history') {
      if (!deps.roomAdministration?.history) throw new HttpError(404, 'invalid-request', 'not found');
      const input = parseBody(adminRoomHistoryRequestSchema, queryObject(url, ['offset', 'limit']));
      sendJson(res, 200, adminRoomHistoryResponseSchema.parse(await deps.roomAdministration.history(input)));
      return true;
    }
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
    const { instanceId } = parseBody(adminRoomCloseQuerySchema, queryObject(url, []));
    const room = await deps.roomAdministration.forceClose(roomId, instanceId);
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

  if (method === 'PATCH' && path === '/api/admin/captcha') {
    const actor = await requireAdmin(req, deps);
    guardRateLimitKey(limiter, `admin:${actor.id}`);
    const { enabled } = parseBody(adminCaptchaSettingsSchema, await readJsonBody(req, deps.bodyLimitBytes));
    await deps.captchaSettings.setEnabled(enabled, actor.id);
    logAction(deps.logger, actor.id, enabled ? 'captcha.enable' : 'captcha.disable', 'login-register');
    sendJson(res, 200, { enabled });
    return true;
  }

  if (method === 'GET' && path === '/api/admin/admission-plugins') {
    const actor = await requireAdmin(req, deps);
    guardRateLimitKey(limiter, `admin:${actor.id}`);
    const statuses = await deps.admissions.list();
    const profiles = await accountProfiles(statuses.flatMap(status => status.updatedBy ? [status.updatedBy] : []), deps.administration);
    const plugins = statuses.map(status => admissionPluginStatus(status, status.updatedBy ? profiles.get(status.updatedBy) ?? null : undefined));
    sendJson(res, 200, adminAdmissionPluginListResponseSchema.parse({ plugins, captchaEnabled: deps.captchaSettings.enabled }));
    return true;
  }

  const admissionPluginMatch = ADMISSION_PLUGIN_ACTION.exec(path);
  if (admissionPluginMatch && method === 'PATCH') {
    const actor = await requireAdmin(req, deps);
    guardRateLimitKey(limiter, `admin:${actor.id}`);
    const pluginId = pathIdentifier(admissionPluginMatch[1]!);
    // 通用路径 id 比插件 id 规则宽松；格式非法要先拦下，否则会被 settings 报成「插件不存在」。
    if (!ADMISSION_PLUGIN_ID_PATTERN.test(pluginId)) {
      throw new HttpError(400, 'invalid-request', 'invalid admission plugin id');
    }
    const input = parseBody<UpdateAdmissionPluginRequest>(
      updateAdmissionPluginRequestSchema,
      await readJsonBody(req, deps.bodyLimitBytes),
    );
    // 白名单是上界：id 不在装配列表里由 settings 抛 admission-plugin-not-found，这里不另立错误码。
    const status = await deps.admissions.setEnabled(pluginId, input.enabled, actor.id);
    logAction(deps.logger, actor.id, input.enabled ? 'admission-plugin.enable' : 'admission-plugin.disable', pluginId);
    // 后台随时可能把注册重新打开，公开注册的告警不能只留在启动装配那一次。
    if (input.enabled && pluginId === 'open') {
      (deps.logger ?? consoleLogger).warn('admission plugin "open" is enabled: public registration is available');
    }
    sendJson(res, 200, adminAdmissionPluginResponseSchema.parse({
      plugin: admissionPluginStatus(status, { username: actor.username, displayName: actor.displayName }),
    }));
    return true;
  }

  return false;
}

/** 后台投影把只读描述与启停状态拍平成协议形状；descriptor 的 version 单独取出，公开配置里不出现。 */
function admissionPluginStatus(
  status: AdmissionPluginStatus,
  updatedByProfile?: { username: string; displayName: string } | null,
) {
  const { descriptor } = status;
  return {
    id: descriptor.id,
    title: descriptor.title,
    fields: descriptor.fields,
    ...(descriptor.linkParam ? { linkParam: descriptor.linkParam } : {}),
    version: descriptor.version,
    enabled: status.enabled,
    updatedAt: status.updatedAt,
    updatedBy: status.updatedBy,
    ...(status.updatedBy ? { updatedByProfile: updatedByProfile ?? null } : {}),
  };
}

/** 只把分页字段转成数字；query/status 保持字符串，避免数字用户名被误转。 */
function queryObject(url: URL, numericKeys: readonly string[]): Record<string, unknown> {
  const output: Record<string, unknown> = {};
  for (const [key, value] of url.searchParams) {
    output[key] = numericKeys.includes(key) && /^\d+$/.test(value) ? Number(value) : value;
  }
  return output;
}

export function logAction(logger: Logger | undefined, actorId: AccountId, action: string, targetId: string): void {
  (logger ?? consoleLogger).info(`admin action ${JSON.stringify({ actorId, action, targetId })}`);
}

/** 审计列只存账号 id，后台展示前统一解析成昵称；账号不可用的 id 不出现在结果里。 */
async function accountProfiles(
  ids: readonly AccountId[], administration: AccountAdministrationService,
) {
  return new Map((await administration.findMany(ids)).map(account => [account.id, { username: account.username, displayName: account.displayName }]));
}

async function invitationProfiles<T extends { createdBy: AccountId; usedBy?: AccountId | null }>(
  invitations: readonly T[], administration: AccountAdministrationService,
) {
  const ids = invitations.flatMap(row => row.usedBy ? [row.createdBy, row.usedBy] : [row.createdBy]);
  const profiles = await accountProfiles(ids, administration);
  return invitations.map(row => ({ ...row, createdByProfile: profiles.get(row.createdBy) ?? null,
    ...('usedBy' in row ? { usedByProfile: row.usedBy ? profiles.get(row.usedBy) ?? null : null } : {}),
  }));
}
