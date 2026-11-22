import {
  AI_ENTRY_ID_PATTERN, AI_PRESET_ID_PATTERN, MAX_AI_API_KEY_LENGTH, MAX_AI_BASE_URL_LENGTH, MAX_AI_MODEL_ENTRIES,
  MAX_AI_MODEL_LENGTH, MAX_AI_PRESET_NAME_LENGTH, MAX_AI_PRESETS, MAX_AVATAR_FRAME_NAME_LENGTH,
} from '@ticktale/core';
import { z } from 'zod';
import { identifierSchema, identifierSource, timestampSchema, visibleTextSchema } from '../schemas/common.js';

/** 解码上限 2MB 的 base64 再加前缀后的长度；只做网络层体积兜底，格式与文件头由 accounts 裁定。 */
export const AVATAR_DATA_URL_MAX_LENGTH = 2_800_000;
export const avatarDataUrlSchema = z.string().max(AVATAR_DATA_URL_MAX_LENGTH)
  .regex(/^data:image\/(?:png|jpeg|gif|webp);base64,[A-Za-z0-9+/]+={0,2}$/);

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

/** 严格白名单：误把 Account 直接交给网络层时，密码摘要等额外字段会使校验失败。 */
export const accountRoleSchema = z.enum(['user', 'admin']);
export const accountStatusSchema = z.enum(['active', 'disabled']);
/** 对局记录与胜率统计的可见范围；基本信息不受它影响。 */
export const recordsVisibilitySchema = z.enum(['public', 'friends', 'private']);
export const accountProfileSchema = z.strictObject({
  id: identifierSchema,
  username: z.string().regex(/^[a-z][a-z0-9_]{2,31}$/),
  email: z.string().min(3).max(254),
  displayName: visibleTextSchema(24),
  avatar: avatarUrlSchema.nullable(),
  /** 选中的头像框素材 id；null 表示无框。服务端总是输出该键。 */
  avatarFrameId: identifierSchema.nullable().default(null),
  createdAt: timestampSchema,
  recordsVisibility: recordsVisibilitySchema,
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
  createdAt: timestampSchema,
});

/**
 * 账号不存在或停用时统一返回 visible:false，不区分原因。
 * `recordsHidden` 是“当前查看者”是否被挡在对局记录与统计之外，基本信息始终可见。
 */
export const publicAccountProfileResponseSchema = z.discriminatedUnion('visible', [
  z.strictObject({
    visible: z.literal(true), profile: publicAccountProfileSchema, recordsHidden: z.boolean(),
  }),
  z.strictObject({ visible: z.literal(false) }),
]);

/** 上限常量与领域层共用，从 core 转出以保持 protocol 的公开面不变。 */
export {
  AI_ENTRY_ID_PATTERN, AI_PRESET_ID_PATTERN, MAX_AI_API_KEY_LENGTH, MAX_AI_BASE_URL_LENGTH, MAX_AI_MODEL_ENTRIES,
  MAX_AI_MODEL_LENGTH, MAX_AI_PRESET_NAME_LENGTH, MAX_AI_PRESETS, MAX_AVATAR_FRAME_NAME_LENGTH,
};

/** 管理员预设的公开投影；不含任何凭据。 */
export const aiPresetSchema = z.strictObject({
  id: z.string().regex(AI_PRESET_ID_PATTERN),
  name: visibleTextSchema(MAX_AI_PRESET_NAME_LENGTH),
  baseUrl: z.string().min(1).max(MAX_AI_BASE_URL_LENGTH),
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
});
export const aiSettingsResponseSchema = z.strictObject({
  entries: z.array(aiModelEntrySummarySchema).max(MAX_AI_MODEL_ENTRIES),
  /** 从未保存过配置时为 null。 */
  updatedAt: timestampSchema.nullable(),
});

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
