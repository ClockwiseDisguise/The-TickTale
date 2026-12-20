import {
  AI_ENTRY_ID_PATTERN, AI_PRESET_ID_PATTERN, AI_THINKING_MODES, AI_REASONING_EFFORTS, MAX_AI_OUTPUT_TOKENS, DEFAULT_AI_MODEL_CAPABILITIES, BUBBLE_THEME_INT4_MAX, CARD_BACK_INT4_MAX,
  MAX_AI_API_KEY_LENGTH,
  MAX_AI_BASE_URL_LENGTH, MAX_AI_DOCS_URL_LENGTH, MAX_AI_MODEL_ENTRIES, MAX_AI_MODEL_LENGTH, MAX_AI_PRESET_NAME_LENGTH, MAX_AI_PRESETS,
  MAX_AVATAR_FRAME_NAME_LENGTH, MAX_BUBBLE_THEME_NAME_LENGTH, MAX_CARD_BACK_NAME_LENGTH,
} from '@ticktale/core';
import { z } from 'zod';
import { identifierSchema, identifierSource, timestampSchema, visibleTextSchema } from '../schemas/common.js';

/** 解码上限 2MB 的 base64 再加前缀后的长度；只做网络层体积兜底，格式与文件头由 accounts 裁定。 */
export const AVATAR_DATA_URL_MAX_LENGTH = 2_800_000;
export const avatarDataUrlSchema = z.string().max(AVATAR_DATA_URL_MAX_LENGTH)
  .regex(/^data:image\/(?:png|jpeg|gif|webp);base64,[A-Za-z0-9+/]+={0,2}$/);

/** 气泡主题只收带透明的 PNG / WebP；动画素材不会播放，由 accounts 拒绝。 */
export const bubbleThemeDataUrlSchema = z.string().max(AVATAR_DATA_URL_MAX_LENGTH)
  .regex(/^data:image\/(?:png|webp);base64,[A-Za-z0-9+/]+={0,2}$/);

/**
 * 头像只以独立 HTTP 资源出现：路径带内容版本，客户端可长期缓存；
 * 资料与房间投影不再内联 base64 图片。
 */
export const avatarUrlSchema = z.string().max(192)
  .regex(new RegExp(`^/api/avatars/${identifierSource}/[0-9a-f]{16}\\.(?:png|jpg|gif|webp)$`));

/** 头像框素材与头像同构：独立资源 URL，版本即内容摘要。 */
export const avatarFrameUrlSchema = z.string().max(192)
  .regex(new RegExp(`^/api/avatar-frames/${identifierSource}/[0-9a-f]{16}\\.(?:png|jpg|gif|webp)$`));

/** 目录条目：停用素材仍返回，供已入房成员继续按冻结 id 渲染。 */
export const avatarFrameSchema = z.strictObject({
  id: identifierSchema,
  name: visibleTextSchema(MAX_AVATAR_FRAME_NAME_LENGTH),
  url: avatarFrameUrlSchema,
  disabled: z.boolean(),
});

export const avatarFrameListResponseSchema = z.strictObject({
  frames: z.array(avatarFrameSchema),
});

/** 气泡主题素材：目录只引用版本化图片，几何参数随条目下发。 */
export const bubbleThemeUrlSchema = z.string().max(192)
  .regex(new RegExp(`^/api/bubble-themes/${identifierSource}/[0-9a-f]{16}\\.(?:png|webp)$`));

/** `border-image-slice` 四条切线，源图坐标；受存储列 int4 约束。 */
export const bubbleThemeSliceSchema = z.strictObject({
  top: z.number().int().nonnegative().max(BUBBLE_THEME_INT4_MAX),
  right: z.number().int().nonnegative().max(BUBBLE_THEME_INT4_MAX),
  bottom: z.number().int().nonnegative().max(BUBBLE_THEME_INT4_MAX),
  left: z.number().int().nonnegative().max(BUBBLE_THEME_INT4_MAX),
});

export const bubbleThemeSchema = z.strictObject({
  id: identifierSchema,
  name: visibleTextSchema(MAX_BUBBLE_THEME_NAME_LENGTH),
  url: bubbleThemeUrlSchema,
  /** 源图像素尺寸；渲染端据此保证极短消息也不会塌陷。 */
  width: z.number().int().positive().max(BUBBLE_THEME_INT4_MAX),
  height: z.number().int().positive().max(BUBBLE_THEME_INT4_MAX),
  slice: bubbleThemeSliceSchema,
  /** 渲染缩放，整数千分比（620 = 0.62）；受存储列 int4 约束。 */
  scaleBp: z.number().int().positive().max(BUBBLE_THEME_INT4_MAX),
  /** 文字色，规范化为小写 #rrggbb。 */
  textColor: z.string().regex(/^#[0-9a-f]{6}$/),
  disabled: z.boolean(),
});

export const bubbleThemeListResponseSchema = z.strictObject({
  themes: z.array(bubbleThemeSchema),
});

/** 牌背与气泡主题共享图片格式约束：PNG / WebP，尺寸由 accounts 解析文件头。 */
export const cardBackDataUrlSchema = bubbleThemeDataUrlSchema;

/** 牌背素材：目录只引用版本化图片，宽高供客户端等比自适应。 */
export const cardBackUrlSchema = z.string().max(192)
  .regex(new RegExp(`^/api/card-backs/${identifierSource}/[0-9a-f]{16}\\.(?:png|webp)$`));

export const cardBackSchema = z.strictObject({
  id: identifierSchema,
  name: visibleTextSchema(MAX_CARD_BACK_NAME_LENGTH),
  url: cardBackUrlSchema,
  /** 源图像素尺寸；发牌动画据此等比显示。 */
  width: z.number().int().positive().max(CARD_BACK_INT4_MAX),
  height: z.number().int().positive().max(CARD_BACK_INT4_MAX),
  disabled: z.boolean(),
});

export const cardBackListResponseSchema = z.strictObject({
  cardBacks: z.array(cardBackSchema),
});

/** 严格白名单：误把 Account 直接交给网络层时，密码摘要等额外字段会使校验失败。 */
export const accountRoleSchema = z.enum(['user', 'admin']);
export const accountStatusSchema = z.enum(['active', 'disabled']);
/** 汇总统计的可见范围；基本信息不受它影响。 */
export const recordsVisibilitySchema = z.enum(['public', 'friends', 'private']);
export const accountProfileSchema = z.strictObject({
  id: identifierSchema,
  /** 只由联机会话签发，不能据此访问账号接口。 */
  guest: z.literal(true).optional(),
  username: z.string().regex(/^[a-z][a-z0-9_]{2,31}$/),
  email: z.string().min(3).max(254),
  displayName: visibleTextSchema(24),
  avatar: avatarUrlSchema.nullable(),
  /** 选中的头像框素材 id；null 表示无框。服务端总是输出该键。 */
  avatarFrameId: identifierSchema.nullable().default(null),
  /** 选中的聊天气泡主题 id；null 表示原生气泡。服务端总是输出该键。 */
  bubbleThemeId: identifierSchema.nullable().default(null),
  /** 选中的牌背素材 id；null 表示使用内置牌背。服务端总是输出该键。 */
  cardBackId: identifierSchema.nullable().default(null),
  createdAt: timestampSchema,
  recordsVisibility: recordsVisibilitySchema,
  /** 是否已完成首次新手教程；false 时客户端会自动进入欢迎页。 */
  tutorialSeen: z.boolean(),
  role: accountRoleSchema,
});

/** 他人主页：邮箱、密码摘要与隐私设置本身都不进入该投影。 */
export const publicAccountProfileSchema = z.strictObject({
  id: identifierSchema,
  username: z.string().regex(/^[a-z][a-z0-9_]{2,31}$/),
  displayName: visibleTextSchema(24),
  avatar: avatarUrlSchema.nullable(),
  /** 选中的头像框素材 id；null 表示无框。 */
  avatarFrameId: identifierSchema.nullable().default(null),
  /** 选中的聊天气泡主题 id；null 表示原生气泡。 */
  bubbleThemeId: identifierSchema.nullable().default(null),
  createdAt: timestampSchema,
});

/**
 * 账号不存在或停用时统一返回 visible:false，不区分原因。
 * `recordsHidden` 是“当前查看者”是否被挡在汇总统计之外，基本信息始终可见。
 */
export const publicAccountProfileResponseSchema = z.discriminatedUnion('visible', [
  z.strictObject({
    visible: z.literal(true), profile: publicAccountProfileSchema, recordsHidden: z.boolean(),
  }),
  z.strictObject({ visible: z.literal(false) }),
]);

/** 上限常量与领域层共用，从 core 转出以保持 protocol 的公开面不变。 */
export {
  AI_ENTRY_ID_PATTERN, AI_PRESET_ID_PATTERN, AI_THINKING_MODES, AI_REASONING_EFFORTS, MAX_AI_OUTPUT_TOKENS, DEFAULT_AI_MODEL_CAPABILITIES, BUBBLE_THEME_INT4_MAX, CARD_BACK_INT4_MAX,
  MAX_AI_API_KEY_LENGTH,
  MAX_AI_BASE_URL_LENGTH, MAX_AI_DOCS_URL_LENGTH, MAX_AI_MODEL_ENTRIES, MAX_AI_MODEL_LENGTH, MAX_AI_PRESET_NAME_LENGTH, MAX_AI_PRESETS,
  MAX_AVATAR_FRAME_NAME_LENGTH, MAX_BUBBLE_THEME_NAME_LENGTH, MAX_CARD_BACK_NAME_LENGTH,
};

export const aiModelCapabilitiesSchema = z.strictObject({
  thinking: z.boolean(),
  reasoningEfforts: z.array(z.enum(AI_REASONING_EFFORTS).exclude(['auto'])).max(3)
    .refine(values => new Set(values).size === values.length, 'reasoning efforts must be unique'),
  maxOutputTokens: z.number().int().min(1).max(MAX_AI_OUTPUT_TOKENS).optional(),
});

/** 管理员预设的公开投影；不含任何凭据。 */
export const aiPresetSchema = z.strictObject({
  id: z.string().regex(AI_PRESET_ID_PATTERN),
  name: visibleTextSchema(MAX_AI_PRESET_NAME_LENGTH),
  baseUrl: z.string().min(1).max(MAX_AI_BASE_URL_LENGTH),
  /** 管理员填写的 API 文档链接；未填写时省略。 */
  docsUrl: z.string().min(1).max(MAX_AI_DOCS_URL_LENGTH).optional(),
  capabilities: aiModelCapabilitiesSchema.optional(),
});
export const aiPresetListResponseSchema = z.strictObject({
  presets: z.array(aiPresetSchema),
});

/** AI 模型条目的对外投影：永远不包含 apiKey，只报告是否已保存。 */
export const aiModelEntrySummarySchema = z.strictObject({
  id: z.string().regex(AI_ENTRY_ID_PATTERN),
  presetId: z.string().regex(AI_PRESET_ID_PATTERN),
  /** 由预设解析出的当前地址；预设不可用时为 null，其余条目不受影响。 */
  baseUrl: z.string().min(1).max(MAX_AI_BASE_URL_LENGTH).nullable(),
  model: z.string().min(1).max(MAX_AI_MODEL_LENGTH),
  hasKey: z.boolean(),
  /** 仅表示该条引用的预设是否可用；整份配置仍可正常读取。 */
  available: z.boolean(),
  thinking: z.enum(AI_THINKING_MODES),
  reasoningEffort: z.enum(AI_REASONING_EFFORTS).exclude(['auto']).optional(),
  maxTokens: z.number().int().min(1).max(MAX_AI_OUTPUT_TOKENS).optional(),
});
export const aiTrialUnavailableReasonSchema = z.enum([
  'disabled', 'unconfigured', 'account-disabled', 'account-exhausted', 'site-daily-exhausted', 'seat-limit',
]);

export const accountAiTrialViewSchema = z.strictObject({
  enabled: z.boolean(),
  available: z.boolean(),
  mode: z.enum(['trial', 'personal']),
  explicitMode: z.enum(['auto', 'trial', 'personal']),
  eligible: z.boolean(),
  accountQuota: z.number().int().nonnegative(),
  accountUsed: z.number().int().nonnegative(),
  accountRemaining: z.number().int().nonnegative(),
  siteDailyLimit: z.number().int().nonnegative(),
  siteDailyUsed: z.number().int().nonnegative(),
  siteDailyRemaining: z.number().int().nonnegative(),
  nextResetAt: timestampSchema,
  maxAiSeats: z.number().int().nonnegative(),
  modelLabel: z.string().min(1).max(MAX_AI_PRESET_NAME_LENGTH + MAX_AI_MODEL_LENGTH + 8).nullable(),
  unavailableReason: aiTrialUnavailableReasonSchema.nullable(),
});

export const updateAiTrialModeRequestSchema = z.strictObject({
  mode: z.enum(['trial', 'personal']),
});

export const updateAiTrialModeResponseSchema = z.strictObject({
  trial: accountAiTrialViewSchema,
});

export const aiSettingsResponseSchema = z.strictObject({
  entries: z.array(aiModelEntrySummarySchema).max(MAX_AI_MODEL_ENTRIES),
  /** 从未保存过配置时为 null。 */
  updatedAt: timestampSchema.nullable(),
  /** 平台免费体验额度与当前账号所选来源；未下发时前端按仅个人模式处理。 */
  trial: accountAiTrialViewSchema.optional(),
});

export type AiTrialUnavailableReasonDto = z.infer<typeof aiTrialUnavailableReasonSchema>;
export type AccountAiTrialViewDto = z.infer<typeof accountAiTrialViewSchema>;
export type UpdateAiTrialModeRequest = z.infer<typeof updateAiTrialModeRequestSchema>;
export type UpdateAiTrialModeResponse = z.infer<typeof updateAiTrialModeResponseSchema>;

export type AiPresetDto = z.infer<typeof aiPresetSchema>;
export type AiPresetListResponseDto = z.infer<typeof aiPresetListResponseSchema>;
export type AiModelEntrySummaryDto = z.infer<typeof aiModelEntrySummarySchema>;
export type AiSettingsResponseDto = z.infer<typeof aiSettingsResponseSchema>;
export type AccountProfileDto = z.infer<typeof accountProfileSchema>;
export type AccountRoleDto = z.infer<typeof accountRoleSchema>;
export type AccountStatusDto = z.infer<typeof accountStatusSchema>;
export type RecordsVisibilityDto = z.infer<typeof recordsVisibilitySchema>;
export type PublicAccountProfileDto = z.infer<typeof publicAccountProfileSchema>;
export type PublicAccountProfileResponseDto = z.infer<typeof publicAccountProfileResponseSchema>;
export type AvatarFrameDto = z.infer<typeof avatarFrameSchema>;
export type AvatarFrameListResponseDto = z.infer<typeof avatarFrameListResponseSchema>;
export type BubbleThemeDto = z.infer<typeof bubbleThemeSchema>;
export type BubbleThemeListResponseDto = z.infer<typeof bubbleThemeListResponseSchema>;
export type CardBackDto = z.infer<typeof cardBackSchema>;
export type CardBackListResponseDto = z.infer<typeof cardBackListResponseSchema>;
export type BubbleThemeSliceDto = z.infer<typeof bubbleThemeSliceSchema>;

export type { AiReasoningEffort, AiModelCapabilities } from '@ticktale/core';
