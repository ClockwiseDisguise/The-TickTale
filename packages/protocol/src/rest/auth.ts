import { z } from 'zod';
import { accountProfileSchema, AI_ENTRY_ID_PATTERN, AI_PRESET_ID_PATTERN, AI_THINKING_MODES, avatarDataUrlSchema, loadingAnimationSchema, MAX_AI_API_KEY_LENGTH, MAX_AI_MODEL_ENTRIES, MAX_AI_MODEL_LENGTH, recordsVisibilitySchema } from '../dto/account.js';
import { identifierSchema, timestampSchema, visibleTextSchema } from '../schemas/common.js';
import { AI_REASONING_EFFORTS, MAX_AI_OUTPUT_TOKENS } from '@ticktale/core';

// 网络层负责类型、体积和字段白名单；用户名/昵称规范化与密码强度由 accounts 裁定。
const usernameInput = z.string().min(1).max(128);
const emailInput = z.string().min(1).max(254);
const passwordInput = z.string().min(1).max(256);
const displayNameInput = z.string().min(1).max(256);
export const guestSessionRequestSchema = z.strictObject({ displayName: visibleTextSchema(24) });
// 图形验证码答案只做网络层限长；4–6 位字母数字与大小写规则由签发端裁定。
const captchaIdInput = z.string().min(1).max(64);
const captchaAnswerInput = z.string().min(1).max(16);

/**
 * 字段名会直接渲染成 `<input name>` 并当作凭据键使用，因此限成标识符形状：
 * 挡住 `__proto__`、控制符、空白与超长键；与 linkParam.param 同一字符集。
 * `constructor` 之类仍合法，但 accounts 侧只用 `Object.keys` / `Object.hasOwn` 读取，不会原型混淆。
 */
const admissionKey = z.string().regex(/^[A-Za-z][A-Za-z0-9_-]{0,63}$/);
/** 凭据键数量与 descriptor 的 fields 上限对齐，避免只靠请求体体积兜底。 */
const MAX_ADMISSION_CREDENTIALS = 8;

export const admissionFieldSchema = z.strictObject({
  name: admissionKey,
  label: z.string().min(1).max(64),
  hint: z.string().min(1).max(256).optional(),
  required: z.boolean(),
  maxLength: z.number().int().min(1).max(256),
  inputMode: z.enum(['text', 'numeric']).optional(),
});
export const admissionPluginDescriptorSchema = z.strictObject({
  id: z.string().regex(/^[a-z0-9][a-z0-9-]{1,63}$/),
  title: z.string().min(1).max(64),
  fields: z.array(admissionFieldSchema).max(8),
  linkParam: z.strictObject({
    param: z.string().regex(/^[A-Za-z][A-Za-z0-9_-]{0,63}$/),
    field: admissionKey,
  }).optional(),
});
export const admissionRequestSchema = z.strictObject({
  pluginId: z.string().regex(/^[a-z0-9][a-z0-9-]{1,63}$/),
  // 值不设 min(1)：必填与否由 accounts 按 descriptor 的 required 裁定，空串可能是合法的可选字段取值。
  credentials: z.record(admissionKey, z.string().max(256))
    .refine((credentials) => Object.keys(credentials).length <= MAX_ADMISSION_CREDENTIALS, `credentials must contain at most ${MAX_ADMISSION_CREDENTIALS} keys`),
});

export const registerRequestSchema = z.strictObject({
  username: usernameInput, email: emailInput, displayName: displayNameInput, password: passwordInput,
  admission: admissionRequestSchema,
  captchaId: captchaIdInput, captcha: captchaAnswerInput,
});
export const loginRequestSchema = z.strictObject({
  username: usernameInput, password: passwordInput, browserId: z.string().min(16).max(128).regex(/^[A-Za-z0-9_-]+$/).optional(), captchaId: captchaIdInput, captcha: captchaAnswerInput,
});
// 开关由服务端控制。关闭时也接受旧页面已填写的验证码，保留字段限长与白名单。
const captchaFields = { captchaId: true, captcha: true } as const;
export const registerWithOptionalCaptchaSchema = registerRequestSchema.partial(captchaFields);
export const loginWithOptionalCaptchaSchema = loginRequestSchema.partial(captchaFields);
export const updateDisplayNameRequestSchema = z.strictObject({ displayName: displayNameInput });
export const updateAvatarRequestSchema = z.strictObject({ avatar: avatarDataUrlSchema });

/** 素材选择只引用管理员素材 id，null 表示回退；存在性与启用状态由 accounts 裁定。 */
function assetSelectionRequestSchema<TKey extends string>(key: TKey) {
  return z.strictObject({ [key]: identifierSchema.nullable() } as { [K in TKey]: z.ZodNullable<typeof identifierSchema> });
}

/** 头像框只引用管理员素材；存在性与启用状态由 accounts 裁定。 */
export const updateMyAvatarFrameRequestSchema = assetSelectionRequestSchema('avatarFrameId');
/** 气泡主题同理；null 表示回到原生气泡。 */
export const updateMyBubbleThemeRequestSchema = assetSelectionRequestSchema('bubbleThemeId');
/** 牌背只引用管理员素材；null 表示使用内置牌背。 */
export const updateMyCardBackRequestSchema = assetSelectionRequestSchema('cardBackId');
export const updateLoadingAnimationRequestSchema = z.strictObject({ loadingAnimation: loadingAnimationSchema });
export const updateRecordsVisibilityRequestSchema = z.strictObject({ recordsVisibility: recordsVisibilitySchema });

/** 控制符与格式符（零宽、方向标记等）会导致出站请求头或模型名不可见地变形。 */
const controlOrFormat = /[\p{Cc}\p{Cf}]/u;

/** 账号配置只能引用管理员预设；地址是否有效、预设是否被禁用或删除由 accounts 裁定。 */
const aiPresetIdInput = z.string().regex(AI_PRESET_ID_PATTERN);
/** 首尾空白由 accounts 去掉；这里提前拒绝成空白或含控制/格式字符的值。 */
const aiModelInput = z.string().max(MAX_AI_MODEL_LENGTH).refine((value) => {
  const model = value.trim();
  return model.length >= 1 && !controlOrFormat.test(model);
}, `model must contain 1-${MAX_AI_MODEL_LENGTH} visible characters`);
/** 省略或空串表示沿用同 id 的旧 key（仅 presetId 未变时）；长度上限只约束新的明文。 */
const aiApiKeyInput = z.string().max(MAX_AI_API_KEY_LENGTH).refine((value) => {
  const apiKey = value.trim();
  return apiKey.length === 0 || !controlOrFormat.test(apiKey);
}, 'apiKey contains invalid characters').optional();

export const updateAiSettingsRequestSchema = z.strictObject({
  entries: z.array(z.strictObject({
    id: z.string().regex(AI_ENTRY_ID_PATTERN).optional(),
    presetId: aiPresetIdInput,
    model: aiModelInput,
    apiKey: aiApiKeyInput,
    thinking: z.enum(AI_THINKING_MODES).optional(),
    reasoningEffort: z.enum(AI_REASONING_EFFORTS).optional(),
    maxTokens: z.number().int().min(1).max(MAX_AI_OUTPUT_TOKENS).nullable().optional(),
  })).min(1).max(MAX_AI_MODEL_ENTRIES).refine((entries) => {
    const ids = entries.flatMap((entry) => (entry.id === undefined ? [] : [entry.id]));
    return new Set(ids).size === ids.length;
  }, 'entry ids must be unique'),
});
export const deleteAiSettingsResponseSchema = z.strictObject({ ok: z.literal(true) });

/** 检测当前草稿：已保存条目可省略 key（沿用同 id 且预设未变的旧 key）。 */
export const testAiSettingsRequestSchema = z.strictObject({
  id: z.string().regex(AI_ENTRY_ID_PATTERN).optional(),
  presetId: aiPresetIdInput,
  model: aiModelInput,
  apiKey: aiApiKeyInput,
  thinking: z.enum(AI_THINKING_MODES).optional(),
  reasoningEffort: z.enum(AI_REASONING_EFFORTS).optional(),
  maxTokens: z.number().int().min(1).max(MAX_AI_OUTPUT_TOKENS).nullable().optional(),
});
export const aiSettingsTestFailureSchema = z.enum([
  'invalid-request', 'timeout', 'network', 'http', 'invalid-response',
]);
export const aiSettingsTestResponseSchema = z.discriminatedUnion('ok', [
  z.strictObject({ ok: z.literal(true), latencyMs: z.number().int().nonnegative() }),
  z.strictObject({
    ok: z.literal(false),
    reason: aiSettingsTestFailureSchema,
    status: z.number().int().min(100).max(599).optional(),
  }),
]);
export const registerResponseSchema = accountProfileSchema;
export const currentAccountResponseSchema = accountProfileSchema;
/** 原始令牌由 HTTP 宿主写入安全 Cookie，JSON 响应只带资料与过期时间。 */
export const loginResponseSchema = z.strictObject({ profile: accountProfileSchema, expiresAt: timestampSchema });
export const logoutResponseSchema = z.strictObject({ ok: z.literal(true) });
/** 验证码明文只留在服务端；客户端只拿 SVG Data URL、挑战 id 与过期时间。 */
export const captchaChallengeSchema = z.strictObject({
  id: captchaIdInput,
  image: z.string().startsWith('data:image/svg+xml;base64,').max(8192),
  expiresAt: timestampSchema,
});
export const captchaResponseSchema = z.union([captchaChallengeSchema, z.strictObject({ enabled: z.literal(false) })]);

export type RegisterRequest = z.infer<typeof registerRequestSchema>;
export type RegisterWithOptionalCaptcha = z.infer<typeof registerWithOptionalCaptchaSchema>;
export type LoginRequest = z.infer<typeof loginRequestSchema>;
export type LoginResponse = z.infer<typeof loginResponseSchema>;
export type CaptchaChallenge = z.infer<typeof captchaChallengeSchema>;
export type UpdateDisplayNameRequest = z.infer<typeof updateDisplayNameRequestSchema>;
export type UpdateAvatarRequest = z.infer<typeof updateAvatarRequestSchema>;
export type UpdateMyAvatarFrameRequest = z.infer<typeof updateMyAvatarFrameRequestSchema>;
export type UpdateMyBubbleThemeRequest = z.infer<typeof updateMyBubbleThemeRequestSchema>;
export type UpdateMyCardBackRequest = z.infer<typeof updateMyCardBackRequestSchema>;
export type UpdateLoadingAnimationRequest = z.infer<typeof updateLoadingAnimationRequestSchema>;
export type UpdateRecordsVisibilityRequest = z.infer<typeof updateRecordsVisibilityRequestSchema>;
export type UpdateAiSettingsRequest = z.infer<typeof updateAiSettingsRequestSchema>;
export type TestAiSettingsRequest = z.infer<typeof testAiSettingsRequestSchema>;
export type AiSettingsTestResponse = z.infer<typeof aiSettingsTestResponseSchema>;
export type AiSettingsTestFailure = z.infer<typeof aiSettingsTestFailureSchema>;
export type AdmissionFieldDto = z.infer<typeof admissionFieldSchema>;
export type AdmissionPluginDescriptorDto = z.infer<typeof admissionPluginDescriptorSchema>;
export type AdmissionRequestDto = z.infer<typeof admissionRequestSchema>;

export const publicConfigSchema = z.strictObject({
  /** 旧版本未下发此字段时，客户端仍按开启处理。 */
  captchaEnabled: z.boolean().optional(),
  /** 只含当前生效的插件；不含版本与配置。 */
  admissionPlugins: z.array(admissionPluginDescriptorSchema),
});
export type PublicConfigDto = z.infer<typeof publicConfigSchema>;
