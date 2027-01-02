import { z } from 'zod';
import { storytellerSchema } from '../dto/room.js';
import {
  accountProfileSchema, accountStatusSchema, aiPresetSchema, aiModelCapabilitiesSchema, avatarDataUrlSchema, avatarFrameSchema,
  bubbleThemeDataUrlSchema, bubbleThemeSchema, bubbleThemeSliceSchema, cardBackDataUrlSchema, cardBackSchema,
  AI_PRESET_ID_PATTERN, AI_REASONING_EFFORTS, AI_THINKING_MODES,
  BUBBLE_THEME_INT4_MAX, MAX_AI_API_KEY_LENGTH, MAX_AI_BASE_URL_LENGTH, MAX_AI_DOCS_URL_LENGTH, MAX_AI_MODEL_LENGTH, MAX_AI_OUTPUT_TOKENS,
  MAX_AI_PRESET_NAME_LENGTH, MAX_AVATAR_FRAME_NAME_LENGTH,
  MAX_BUBBLE_THEME_NAME_LENGTH, MAX_CARD_BACK_NAME_LENGTH,
  publicAccountProfileSchema,
} from '../dto/account.js';
import {
  memberLimitSchema, roomStateSchema, seatSchema, spectatorVisibilitySchema,
} from '../dto/room.js';
import { identifierSchema, roomCodeSchema, roomTitleSchema, sequenceSchema, timestampSchema, visibleTextSchema } from '../schemas/common.js';
import { admissionPluginDescriptorSchema } from './auth.js';
import { gameInterruptionFilterSchema, gameInterruptionReasonSchema } from './game-records.js';

/** 管理端账号投影：自资料加状态；密码摘要不在任何协议 schema 内。 */
export const adminAccountSchema = accountProfileSchema.extend({
  status: accountStatusSchema,
});

export const adminAccountListRequestSchema = z.strictObject({
  query: z.string().trim().max(64).optional(),
  status: accountStatusSchema.optional(),
  offset: z.number().int().nonnegative().max(Number.MAX_SAFE_INTEGER).optional(),
  limit: z.number().int().min(1).max(100).optional(),
});

export const adminAccountListResponseSchema = z.strictObject({
  accounts: z.array(adminAccountSchema).max(100),
  total: z.number().int().nonnegative().max(Number.MAX_SAFE_INTEGER),
});

export const updateAccountStatusRequestSchema = z.strictObject({
  status: accountStatusSchema,
});

/** 邮箱规范化、服务商白名单与密码强度由 accounts 裁定，这里只限长。 */
export const updateAccountEmailRequestSchema = z.strictObject({
  email: z.string().min(1).max(254),
});

export const resetAccountPasswordRequestSchema = z.strictObject({
  password: z.string().min(1).max(256),
});

export const adminAccountResponseSchema = z.strictObject({
  account: adminAccountSchema,
});

/** 管理端预设投影：包含已禁用条目，供管理员启用或修改。 */
export const adminAiPresetSchema = aiPresetSchema.extend({
  /** 地址修订号：baseUrl 变更或清理凭据时递增，账号侧据此丢弃旧 key。 */
  revision: z.number().int().min(1).max(Number.MAX_SAFE_INTEGER),
  createdAt: timestampSchema,
  updatedAt: timestampSchema,
  /** 非空表示已禁用：不再可选，既有配置暂时不可解析；清空后恢复。 */
  disabledAt: timestampSchema.nullable(),
});

/** 网络层只校验体积与 http(s) 绝对地址形状；私网/本机、明文 http 是否放行与元数据拦截由 accounts 裁定。 */
const aiPresetBaseUrlInput = z.string().min(1).max(MAX_AI_BASE_URL_LENGTH).refine((value) => {
  let url: URL;
  try {
    url = new URL(value);
  } catch {
    return false;
  }
  return (url.protocol === 'http:' || url.protocol === 'https:')
    && !url.username && !url.password && !url.search && !url.hash;
}, 'baseUrl must be an absolute http(s) URL without credentials, query or fragment');
/** 文档链接只展示给用户点击，允许路径、查询与锚点；仍只接受不带凭据的 http(s) 绝对地址。 */
const aiPresetDocsUrlInput = z.string().min(1).max(MAX_AI_DOCS_URL_LENGTH).refine((value) => {
  let url: URL;
  try {
    url = new URL(value);
  } catch {
    return false;
  }
  return (url.protocol === 'http:' || url.protocol === 'https:') && !url.username && !url.password;
}, 'docsUrl must be an absolute http(s) URL without credentials');
const aiPresetNameInput = z.string().min(1).max(MAX_AI_PRESET_NAME_LENGTH * 2);

export const createAiPresetRequestSchema = z.strictObject({
  name: aiPresetNameInput,
  baseUrl: aiPresetBaseUrlInput,
  docsUrl: aiPresetDocsUrlInput.nullable().optional(),
  capabilities: aiModelCapabilitiesSchema.optional(),
});

export const updateAiPresetRequestSchema = z.strictObject({
  name: aiPresetNameInput.optional(),
  baseUrl: aiPresetBaseUrlInput.optional(),
  /** 省略保持不变，null 表示清除文档链接。 */
  docsUrl: aiPresetDocsUrlInput.nullable().optional(),
  capabilities: aiModelCapabilitiesSchema.optional(),
}).refine((input) => input.name !== undefined || input.baseUrl !== undefined
  || input.docsUrl !== undefined || input.capabilities !== undefined, 'at least one field is required');

export const adminAiPresetListResponseSchema = z.strictObject({
  presets: z.array(adminAiPresetSchema),
});

export const aiPresetResponseSchema = z.strictObject({
  preset: adminAiPresetSchema,
});

export const deleteAiPresetResponseSchema = z.strictObject({ ok: z.literal(true) });

/** 管理端素材投影：包含停用条目与时间戳；名称规范化由 accounts 裁定。 */
function adminAssetSchema<T extends z.ZodRawShape>(schema: z.ZodObject<T>) {
  return schema.extend({
    createdAt: timestampSchema,
    updatedAt: timestampSchema,
    /** 非空表示停用：不再可新选，已入房冻结的 id 仍可渲染。 */
    disabledAt: timestampSchema.nullable(),
  });
}

function adminAssetListResponseSchema<K extends string, T extends z.ZodType>(key: K, schema: T) {
  return z.strictObject({ [key]: z.array(schema) } as { [P in K]: z.ZodArray<T> });
}

function adminAssetResponseSchema<K extends string, T extends z.ZodType>(key: K, schema: T) {
  return z.strictObject({ [key]: schema } as { [P in K]: T });
}

function deleteAssetResponseSchema() {
  return z.strictObject({ ok: z.literal(true) });
}

function assetNameInputSchema(maxLength: number) {
  return z.string().min(1).max(maxLength * 2);
}

function createAssetRequestSchema<TName extends z.ZodType, TImage extends z.ZodType>(name: TName, image: TImage) {
  return z.strictObject({ name, image });
}

function updateAssetRequestSchema<TName extends z.ZodType>(name: TName) {
  return z.strictObject({
    name: name.optional(),
    disabled: z.boolean().optional(),
  }).refine((input) => input.name !== undefined || input.disabled !== undefined, 'at least one field is required');
}

function replaceAssetImageRequestSchema<TImage extends z.ZodType>(image: TImage) {
  return z.strictObject({ image });
}

/** 管理端头像框投影：包含停用条目与时间戳。 */
export const adminAvatarFrameSchema = adminAssetSchema(avatarFrameSchema);

export const adminAvatarFrameListResponseSchema = adminAssetListResponseSchema('frames', adminAvatarFrameSchema);

const avatarFrameNameInput = assetNameInputSchema(MAX_AVATAR_FRAME_NAME_LENGTH);

export const createAvatarFrameRequestSchema = createAssetRequestSchema(avatarFrameNameInput, avatarDataUrlSchema);

export const updateAvatarFrameRequestSchema = updateAssetRequestSchema(avatarFrameNameInput);

export const replaceAvatarFrameImageRequestSchema = replaceAssetImageRequestSchema(avatarDataUrlSchema);

export const avatarFrameResponseSchema = adminAssetResponseSchema('frame', adminAvatarFrameSchema);

export const deleteAvatarFrameResponseSchema = deleteAssetResponseSchema();

/** 管理端气泡主题投影：几何参数与停用状态都在目录基础上补齐。 */
export const adminBubbleThemeSchema = adminAssetSchema(bubbleThemeSchema);

export const adminBubbleThemeListResponseSchema = adminAssetListResponseSchema('themes', adminBubbleThemeSchema);

const bubbleThemeNameInput = assetNameInputSchema(MAX_BUBBLE_THEME_NAME_LENGTH);
const bubbleThemeScaleInput = z.number().int().min(1).max(BUBBLE_THEME_INT4_MAX);
const bubbleThemeColorInput = z.string().regex(/^#[0-9a-fA-F]{6}$/);

export const createBubbleThemeRequestSchema = z.strictObject({
  name: bubbleThemeNameInput,
  image: bubbleThemeDataUrlSchema,
  slice: bubbleThemeSliceSchema,
  scaleBp: bubbleThemeScaleInput,
  textColor: bubbleThemeColorInput,
});

export const updateBubbleThemeRequestSchema = z.strictObject({
  name: bubbleThemeNameInput.optional(),
  slice: bubbleThemeSliceSchema.optional(),
  scaleBp: bubbleThemeScaleInput.optional(),
  textColor: bubbleThemeColorInput.optional(),
  disabled: z.boolean().optional(),
}).refine((input) => input.name !== undefined || input.slice !== undefined || input.scaleBp !== undefined
  || input.textColor !== undefined || input.disabled !== undefined, 'at least one field is required');

/** 换图可同时提交布局；不提交时按新尺寸校验旧布局。 */
export const replaceBubbleThemeImageRequestSchema = z.strictObject({
  image: bubbleThemeDataUrlSchema,
  slice: bubbleThemeSliceSchema.optional(),
  scaleBp: bubbleThemeScaleInput.optional(),
  textColor: bubbleThemeColorInput.optional(),
});

export const bubbleThemeResponseSchema = adminAssetResponseSchema('theme', adminBubbleThemeSchema);

export const deleteBubbleThemeResponseSchema = deleteAssetResponseSchema();

/** 管理端牌背投影：尺寸与停用状态都在目录基础上补齐。 */
export const adminCardBackSchema = adminAssetSchema(cardBackSchema);

export const adminCardBackListResponseSchema = adminAssetListResponseSchema('cardBacks', adminCardBackSchema);

const cardBackNameInput = assetNameInputSchema(MAX_CARD_BACK_NAME_LENGTH);

export const createCardBackRequestSchema = createAssetRequestSchema(cardBackNameInput, cardBackDataUrlSchema);

export const updateCardBackRequestSchema = updateAssetRequestSchema(cardBackNameInput);

export const replaceCardBackImageRequestSchema = replaceAssetImageRequestSchema(cardBackDataUrlSchema);

export const cardBackResponseSchema = adminAssetResponseSchema('cardBack', adminCardBackSchema);

export const deleteCardBackResponseSchema = deleteAssetResponseSchema();

const invitationAccountSchema = publicAccountProfileSchema.pick({ username: true, displayName: true });

/** 邀请码只暴露生成后的值；注册消耗与撤销后的有效性由服务端判定。 */
export const invitationKindSchema = z.enum(['usage', 'time', 'permanent']);
export const invitationCodeSchema = z.strictObject({
  id: identifierSchema,
  code: z.string().regex(/^[A-HJ-NP-Z2-9]{10}$/),
  kind: invitationKindSchema,
  maxUses: z.number().int().min(1).max(10_000).nullable(),
  usedCount: z.number().int().nonnegative().max(Number.MAX_SAFE_INTEGER),
  expiresAt: timestampSchema.nullable(),
  createdBy: identifierSchema,
  createdByProfile: invitationAccountSchema.nullable().optional(),
  createdAt: timestampSchema,
  revokedAt: timestampSchema.nullable(),
  usedAt: timestampSchema.nullable().optional(),
  usedBy: identifierSchema.nullable().optional(),
  usedByProfile: invitationAccountSchema.nullable().optional(),
});

export const createInvitationCodeRequestSchema = z.strictObject({
  kind: invitationKindSchema,
  maxUses: z.number().int().min(1).max(10_000).optional(),
  expiresAt: timestampSchema.optional(),
});

export const invitationCodeListRequestSchema = z.strictObject({
  offset: z.number().int().nonnegative().max(Number.MAX_SAFE_INTEGER).optional(),
  limit: z.number().int().min(1).max(100).optional(),
});

export const invitationCodeListResponseSchema = z.strictObject({
  invitations: z.array(invitationCodeSchema).max(100),
  total: z.number().int().nonnegative().max(Number.MAX_SAFE_INTEGER),
});

export const invitationCodeResponseSchema = z.strictObject({
  invitation: invitationCodeSchema,
});

const count = z.number().int().nonnegative();
const guestMode = z.enum(['room', 'live-storytelling']);
const guestMetrics = z.strictObject({ operated: count, sessions: count, finished: count, interrupted: count,
  starts: count.default(0), running: count.default(0) });
const guestSummary = guestMetrics.extend({
  active: count, interruptions: z.partialRecord(gameInterruptionFilterSchema, count).optional(),
});
const guestVisit = z.strictObject({
  code: z.string(), mode: guestMode, createdAt: timestampSchema, lastActionAt: timestampSchema.nullable(),
  roomId: roomCodeSchema.nullable(),
  scriptName: z.string().nullable(), seatCount: seatSchema.nullable(), phase: z.string().nullable(),
  gameId: identifierSchema.nullable(), status: z.enum(['running', 'finished', 'interrupted']).nullable(),
  interruptionReason: gameInterruptionReasonSchema.optional(),
});
export const adminGuestUsageQuerySchema = z.strictObject({
  fromDate: z.iso.date().optional(), toDate: z.iso.date().optional(),
  period: z.enum(['today', 'yesterday', 'week', 'month']).optional(),
  mode: guestMode.optional(), query: z.string().trim().max(64).optional(),
  operated: z.enum(['true', 'false']).transform(s => s === 'true').optional(),
  offset: count.default(0), limit: count.min(1).max(100).default(20),
});
export const adminGuestUsageResponseSchema = z.strictObject({
  storyRecovery: z.strictObject({ resumed: count, missing: count, failed: count }).optional(),
  guests: z.strictObject({ room: guestSummary, 'live-storytelling': guestSummary }),
  visitors: z.strictObject({ total: count, items: z.array(guestVisit).max(100) }),
  days: z.array(z.strictObject({
    day: z.string(), room: guestMetrics, 'live-storytelling': guestMetrics,
    guestRooms: count, guestJoins: count, guestGames: count, guestDeals: count,
  })),
});
export type AdminGuestUsageQuery = z.infer<typeof adminGuestUsageQuerySchema>;
export type AdminGuestUsageResponse = z.infer<typeof adminGuestUsageResponseSchema>;
const networkId = z.string().regex(/^[a-f0-9]{32}$/);
const networkSubject = z.string().max(80).regex(/^[#@][^\s]+$/);
export const adminNetworksQuerySchema = adminGuestUsageQuerySchema.omit({ mode: true, query: true, operated: true }).extend({
  limit: count.max(100).default(20),
  network: networkId.optional(), subject: networkSubject.optional(),
}).refine(q => !q.network || !q.subject, 'choose either a network or a subject');
export const adminNetworksResponseSchema = z.strictObject({
  distinct: count, guests: count, accounts: count, total: count,
  items: z.array(z.strictObject({
    network: networkId, masked: z.string().max(32).includes('*'), mode: guestMode, subject: networkSubject, at: timestampSchema,
  })).max(100),
});
export type AdminNetworksQuery = z.infer<typeof adminNetworksQuerySchema>;
export type AdminNetworksResponse = z.infer<typeof adminNetworksResponseSchema>;
export const adminUsageQuerySchema = z.strictObject({
  query: z.string().trim().max(64).optional(),
  status: z.enum(['unfinished', 'finished']).optional(),
  offset: count.default(0), limit: count.min(1).max(100).default(20),
});
const storyProgress = z.strictObject({
  phase: z.string(), seatCount: seatSchema, scriptName: z.string().nullable(),
  createdAt: timestampSchema, updatedAt: timestampSchema,
});
export const adminUsageResponseSchema = z.strictObject({
  days: z.array(z.strictObject({
    day: z.string(), guestSessions: count, guestRooms: count, guestJoins: count, guestGames: count,
    guestStories: count, guestDeals: count, accountDeals: count,
  })),
  roomGuestSessions: count,
  guestStories: z.array(storyProgress.extend({ lastSeen: timestampSchema })),
  saves: z.strictObject({
    total: count, owners: count,
    items: z.array(storyProgress.extend({
      ownerId: identifierSchema, username: z.string(), displayName: z.string(),
      id: identifierSchema, name: z.string(), finished: z.boolean(), gameId: identifierSchema.nullable(),
    })).max(100),
  }),
});
export type AdminUsageQuery = z.infer<typeof adminUsageQuerySchema>;
export type AdminUsageResponse = z.infer<typeof adminUsageResponseSchema>;

/** 后台房间投影：不含加入密钥摘要、黑名单、角色预设或成员明细。 */
export const adminRoomSchema = z.strictObject({
  id: roomCodeSchema,
  instanceId: identifierSchema.optional(),
  peakMembers: count.optional(),
  gameIds: z.array(identifierSchema).optional(),
  title: roomTitleSchema,
  status: roomStateSchema,
  hostId: identifierSchema,
  hostDisplayName: visibleTextSchema(24).nullable(),
  starterDisplayName: visibleTextSchema(24).nullish(),
  storyteller: storytellerSchema,
  storytellerDisplayName: visibleTextSchema(24).nullable(),
  seatCount: seatSchema,
  memberLimit: memberLimitSchema,
  spectatorVisibility: spectatorVisibilitySchema,
  memberCount: z.number().int().min(0).max(64),
  guestCount: count.max(64).optional(),
  aiCount: count.max(64).optional(),
  gameId: identifierSchema.nullable().optional(),
  occupiedSeats: z.number().int().min(0).max(20),
  hasActiveGame: z.boolean(),
  script: z.strictObject({
    id: z.string().min(1).max(128),
    name: visibleTextSchema(64),
  }).nullable(),
  version: sequenceSchema,
  createdAt: timestampSchema,
  updatedAt: timestampSchema,
});

export const adminRoomListRequestSchema = z.strictObject({
  query: z.string().trim().max(64).optional(),
  kind: z.enum(['guest', 'account', 'ai', 'mixed', 'guest-only']).optional(),
  status: roomStateSchema.optional(),
  offset: z.number().int().nonnegative().max(Number.MAX_SAFE_INTEGER).optional(),
  limit: z.number().int().min(1).max(100).optional(),
});

const roomOverview = z.strictObject({ guests: count, mixed: count, ai: count });
export const adminRoomListResponseSchema = z.strictObject({
  rooms: z.array(adminRoomSchema).max(100),
  total: z.number().int().nonnegative().max(Number.MAX_SAFE_INTEGER),
  overview: roomOverview.extend({ playing: count, members: count }).optional(),
});

const historyStatus = z.enum(['closed', 'interrupted', 'archived']);
export const adminRoomHistoryRequestSchema = adminRoomListRequestSchema.extend({ status: historyStatus.optional() });
export const adminRoomHistoryResponseSchema = z.strictObject({
  rooms: z.array(z.strictObject({
    instanceId: identifierSchema, roomId: roomCodeSchema, status: historyStatus,
    title: z.string().max(128).nullable(), hostDisplayName: z.string().max(48).nullable(),
    starterDisplayName: z.string().max(48).nullable(), scriptName: z.string().max(128).nullable(), seatCount: seatSchema.nullable(),
    peakMembers: count.nullable(), peakGuests: count.nullable(), peakAi: count.nullable(),
    hasGuests: z.boolean(), mixed: z.boolean().nullable(), hasAi: z.boolean(),
    createdAt: timestampSchema.nullable(), closedAt: timestampSchema.nullable(), lastSeen: timestampSchema.nullable(),
    gameIds: z.array(identifierSchema),
  })).max(100),
  total: count, overview: roomOverview.extend({ games: count }),
});
export const adminRoomCloseQuerySchema = z.strictObject({ instanceId: identifierSchema.optional() });
export type AdminRoomHistoryRequest = z.infer<typeof adminRoomHistoryRequestSchema>;
export type AdminRoomHistoryResponse = z.infer<typeof adminRoomHistoryResponseSchema>;

export const adminRoomResponseSchema = z.strictObject({
  room: adminRoomSchema,
});

/** 后台服务器指标：只暴露进程与宿主机的聚合读数，不含路径、环境变量或连接明细。 */
export const adminServerStatusSchema = z.strictObject({
  startedAt: timestampSchema,
  uptimeSeconds: z.number().int().nonnegative().max(Number.MAX_SAFE_INTEGER),
  nodeVersion: z.string().min(1).max(32),
  pid: z.number().int().positive().max(4_194_304),
  storage: z.enum(['memory', 'pglite', 'database']),
  cpu: z.strictObject({
    cores: z.number().int().positive().max(4096),
    load1: z.number().nonnegative(),
    load5: z.number().nonnegative(),
    load15: z.number().nonnegative(),
    processUserMs: z.number().int().nonnegative().max(Number.MAX_SAFE_INTEGER),
    processSystemMs: z.number().int().nonnegative().max(Number.MAX_SAFE_INTEGER),
    /** 进程自启动以来的平均占用，多核机器上可超过 100%。 */
    averagePercent: z.number().nonnegative(),
  }),
  memory: z.strictObject({
    processRssBytes: z.number().int().nonnegative().max(Number.MAX_SAFE_INTEGER),
    heapUsedBytes: z.number().int().nonnegative().max(Number.MAX_SAFE_INTEGER),
    heapTotalBytes: z.number().int().nonnegative().max(Number.MAX_SAFE_INTEGER),
    externalBytes: z.number().int().nonnegative().max(Number.MAX_SAFE_INTEGER),
    systemTotalBytes: z.number().int().nonnegative().max(Number.MAX_SAFE_INTEGER),
    systemFreeBytes: z.number().int().nonnegative().max(Number.MAX_SAFE_INTEGER),
  }),
  /** 服务工作目录所在文件系统；读取失败时为 null。 */
  disk: z.strictObject({
    totalBytes: z.number().int().nonnegative().max(Number.MAX_SAFE_INTEGER),
    freeBytes: z.number().int().nonnegative().max(Number.MAX_SAFE_INTEGER),
    availableBytes: z.number().int().nonnegative().max(Number.MAX_SAFE_INTEGER),
  }).nullable(),
  network: z.strictObject({
    interfaces: z.array(z.strictObject({
      name: z.string().min(1).max(64),
      internal: z.boolean(),
      /** 操作系统报告的接口启用状态；无法读取时为 null。 */
      up: z.boolean().nullable(),
      mac: z.string().max(32).nullable(),
      addresses: z.array(z.strictObject({
        family: z.enum(['IPv4', 'IPv6']),
        address: z.string().min(1).max(64),
        cidr: z.string().max(96).nullable(),
      })).max(16),
      /** 接口累计流量与错误计数；仅 Linux 可读，其余平台为 null。 */
      receivedBytes: z.number().int().nonnegative().max(Number.MAX_SAFE_INTEGER).nullable(),
      sentBytes: z.number().int().nonnegative().max(Number.MAX_SAFE_INTEGER).nullable(),
      receiveErrors: z.number().int().nonnegative().max(Number.MAX_SAFE_INTEGER).nullable(),
      transmitErrors: z.number().int().nonnegative().max(Number.MAX_SAFE_INTEGER).nullable(),
    })).max(32),
  }),
});

export const adminServerStatusResponseSchema = z.strictObject({
  status: adminServerStatusSchema,
});

/**
 * 后台准入插件投影：在只读描述（`fields` / `linkParam` 仅供展示）之上补版本与启停状态。
 * 白名单是后台的上界，因此 id 不接受任意字符串；未知字段仍被拒绝——strictObject 的 catchall 在 extend 后保留。
 */
export const admissionPluginStatusSchema = admissionPluginDescriptorSchema.extend({
  /** 插件实现版本，仅审计：身份语义变化应发布新插件 id，递增版本不会重置既有 subject 占用。 */
  version: z.string().min(1).max(64),
  /** false 表示被管理员禁用；禁用视同不存在，不参与注册与 /api/config。 */
  enabled: z.boolean(),
  /** 没有状态行即视为启用（默认启用），此时没有可展示的操作时间与操作人。 */
  updatedAt: timestampSchema.nullable(),
  updatedBy: identifierSchema.nullable(),
  /** 操作人的展示信息；账号已不可用时为 null。 */
  updatedByProfile: invitationAccountSchema.nullable().optional(),
});

export const adminAdmissionPluginListResponseSchema = z.strictObject({
  captchaEnabled: z.boolean().optional(),
  plugins: z.array(admissionPluginStatusSchema).max(64),
});

export const adminCaptchaSettingsSchema = z.strictObject({ enabled: z.boolean() });
export const updateAdmissionPluginRequestSchema = z.strictObject({ enabled: z.boolean() });

export const adminAdmissionPluginResponseSchema = z.strictObject({ plugin: admissionPluginStatusSchema });

export type AdminAccountDto = z.infer<typeof adminAccountSchema>;
export type AdminAccountListRequest = z.infer<typeof adminAccountListRequestSchema>;
export type AdminAccountListResponse = z.infer<typeof adminAccountListResponseSchema>;
export type UpdateAccountStatusRequest = z.infer<typeof updateAccountStatusRequestSchema>;
export type UpdateAccountEmailRequest = z.infer<typeof updateAccountEmailRequestSchema>;
export type ResetAccountPasswordRequest = z.infer<typeof resetAccountPasswordRequestSchema>;
export type AdminRoomDto = z.infer<typeof adminRoomSchema>;
export type AdminServerStatusDto = z.infer<typeof adminServerStatusSchema>;
export type AdminServerStatusResponse = z.infer<typeof adminServerStatusResponseSchema>;
export type AdminRoomListRequest = z.infer<typeof adminRoomListRequestSchema>;
export type AdminRoomListResponse = z.infer<typeof adminRoomListResponseSchema>;
export type AdminAiPresetDto = z.infer<typeof adminAiPresetSchema>;
export type CreateAiPresetRequest = z.infer<typeof createAiPresetRequestSchema>;
export type UpdateAiPresetRequest = z.infer<typeof updateAiPresetRequestSchema>;
export type AdminAiPresetListResponse = z.infer<typeof adminAiPresetListResponseSchema>;
export type AiPresetResponse = z.infer<typeof aiPresetResponseSchema>;
export type InvitationCodeDto = z.infer<typeof invitationCodeSchema>;
export type CreateInvitationCodeRequest = z.infer<typeof createInvitationCodeRequestSchema>;
export type InvitationCodeListRequest = z.infer<typeof invitationCodeListRequestSchema>;
export type InvitationCodeListResponse = z.infer<typeof invitationCodeListResponseSchema>;
export type InvitationCodeResponse = z.infer<typeof invitationCodeResponseSchema>;
export type AdminAvatarFrameDto = z.infer<typeof adminAvatarFrameSchema>;
export type AdminAvatarFrameListResponse = z.infer<typeof adminAvatarFrameListResponseSchema>;
export type CreateAvatarFrameRequest = z.infer<typeof createAvatarFrameRequestSchema>;
export type UpdateAvatarFrameRequest = z.infer<typeof updateAvatarFrameRequestSchema>;
export type ReplaceAvatarFrameImageRequest = z.infer<typeof replaceAvatarFrameImageRequestSchema>;
export type AvatarFrameResponse = z.infer<typeof avatarFrameResponseSchema>;
export type AdminBubbleThemeDto = z.infer<typeof adminBubbleThemeSchema>;
export type AdminBubbleThemeListResponse = z.infer<typeof adminBubbleThemeListResponseSchema>;
export type CreateBubbleThemeRequest = z.infer<typeof createBubbleThemeRequestSchema>;
export type UpdateBubbleThemeRequest = z.infer<typeof updateBubbleThemeRequestSchema>;
export type ReplaceBubbleThemeImageRequest = z.infer<typeof replaceBubbleThemeImageRequestSchema>;
export type BubbleThemeResponse = z.infer<typeof bubbleThemeResponseSchema>;
export type AdminCardBackDto = z.infer<typeof adminCardBackSchema>;
export type AdminCardBackListResponse = z.infer<typeof adminCardBackListResponseSchema>;
export type CreateCardBackRequest = z.infer<typeof createCardBackRequestSchema>;
export type UpdateCardBackRequest = z.infer<typeof updateCardBackRequestSchema>;
export type ReplaceCardBackImageRequest = z.infer<typeof replaceCardBackImageRequestSchema>;
export type CardBackResponse = z.infer<typeof cardBackResponseSchema>;
export type AdmissionPluginStatus = z.infer<typeof admissionPluginStatusSchema>;
export type AdminAdmissionPluginListResponse = z.infer<typeof adminAdmissionPluginListResponseSchema>;
export type UpdateAdmissionPluginRequest = z.infer<typeof updateAdmissionPluginRequestSchema>;
export type AdminAdmissionPluginResponse = z.infer<typeof adminAdmissionPluginResponseSchema>;

export const adminAiTrialConfigSchema = z.strictObject({
  enabled: z.boolean(),
  presetId: z.string().regex(AI_PRESET_ID_PATTERN).nullable(),
  presetName: visibleTextSchema(MAX_AI_PRESET_NAME_LENGTH).nullable(),
  baseUrl: z.string().min(1).max(MAX_AI_BASE_URL_LENGTH).nullable(),
  presetAvailable: z.boolean(),
  model: z.string().max(MAX_AI_MODEL_LENGTH),
  hasKey: z.boolean(),
  thinking: z.enum(AI_THINKING_MODES),
  reasoningEffort: z.enum(AI_REASONING_EFFORTS),
  maxTokens: z.number().int().min(1).max(MAX_AI_OUTPUT_TOKENS).nullable(),
  defaultAccountQuota: z.number().int().min(0).max(10_000_000),
  dailySiteLimit: z.number().int().min(0).max(10_000_000),
  maxAiSeats: z.number().int().min(0).max(10_000_000),
  updatedAt: timestampSchema.nullable(),
});

export const adminAiTrialAccountSchema = z.strictObject({
  accountId: identifierSchema,
  username: z.string().min(1).max(64),
  displayName: z.string().min(1).max(64),
  mode: z.enum(['auto', 'trial', 'personal']),
  usedRequests: z.number().int().nonnegative(),
  bonusRequests: z.number().int().min(-1_000_000).max(1_000_000),
  effectiveQuota: z.number().int().nonnegative(),
  remainingRequests: z.number().int().nonnegative(),
  disabled: z.boolean(),
  inputTokens: z.number().int().nonnegative(),
  cachedTokens: z.number().int().nonnegative(),
  outputTokens: z.number().int().nonnegative(),
  updatedAt: timestampSchema,
});

export const adminAiTrialOverviewSchema = z.strictObject({
  config: adminAiTrialConfigSchema,
  today: z.strictObject({
    periodKey: z.string().regex(/^\d{4}-\d{2}-\d{2}$/),
    nextResetAt: timestampSchema,
    usedRequests: z.number().int().nonnegative(),
    dailySiteLimit: z.number().int().nonnegative(),
    inputTokens: z.number().int().nonnegative(),
    cachedTokens: z.number().int().nonnegative(),
    outputTokens: z.number().int().nonnegative(),
  }),
  totals: z.strictObject({
    usedRequests: z.number().int().nonnegative(),
    inputTokens: z.number().int().nonnegative(),
    cachedTokens: z.number().int().nonnegative(),
    outputTokens: z.number().int().nonnegative(),
  }),
  accounts: z.array(adminAiTrialAccountSchema),
});

export const updateAdminAiTrialConfigRequestSchema = z.strictObject({
  enabled: z.boolean(),
  presetId: z.string().regex(AI_PRESET_ID_PATTERN).nullable(),
  model: z.string().max(MAX_AI_MODEL_LENGTH),
  apiKey: z.string().max(MAX_AI_API_KEY_LENGTH).optional(),
  thinking: z.enum(AI_THINKING_MODES).optional(),
  reasoningEffort: z.enum(AI_REASONING_EFFORTS).optional(),
  maxTokens: z.number().int().min(1).max(MAX_AI_OUTPUT_TOKENS).nullable().optional(),
  defaultAccountQuota: z.number().int().min(0).max(10_000_000),
  dailySiteLimit: z.number().int().min(0).max(10_000_000),
  maxAiSeats: z.number().int().min(0).max(10_000_000),
});

export const testAdminAiTrialConfigRequestSchema = z.strictObject({
  presetId: z.string().regex(AI_PRESET_ID_PATTERN),
  model: z.string().min(1).max(MAX_AI_MODEL_LENGTH),
  apiKey: z.string().max(MAX_AI_API_KEY_LENGTH).optional(),
  thinking: z.enum(AI_THINKING_MODES).optional(),
  reasoningEffort: z.enum(AI_REASONING_EFFORTS).optional(),
  maxTokens: z.number().int().min(1).max(MAX_AI_OUTPUT_TOKENS).nullable().optional(),
});

export const adjustAccountAiTrialRequestSchema = z.strictObject({
  bonusRequests: z.number().int().min(-1_000_000).max(1_000_000).optional(),
  disabled: z.boolean().optional(),
  resetUsed: z.boolean().optional(),
});

export const adjustAccountAiTrialResponseSchema = z.strictObject({
  account: adminAiTrialAccountSchema,
});

export type AdminAiTrialConfigDto = z.infer<typeof adminAiTrialConfigSchema>;
export type AdminAiTrialAccountDto = z.infer<typeof adminAiTrialAccountSchema>;
export type AdminAiTrialOverviewDto = z.infer<typeof adminAiTrialOverviewSchema>;
export type UpdateAdminAiTrialConfigRequest = z.infer<typeof updateAdminAiTrialConfigRequestSchema>;
export type TestAdminAiTrialConfigRequest = z.infer<typeof testAdminAiTrialConfigRequestSchema>;
export type AdjustAccountAiTrialRequest = z.infer<typeof adjustAccountAiTrialRequestSchema>;
export type AdjustAccountAiTrialResponse = z.infer<typeof adjustAccountAiTrialResponseSchema>;
