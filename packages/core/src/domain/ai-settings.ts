/**
 * AI 配置的线上上限。网络层（protocol）与领域层（accounts）共用，
 * 避免两侧各写一份而逐渐漂移。
 */
export const MAX_AI_MODEL_ENTRIES = 5;
/** 管理员预设地址的最大长度；账号响应中由预设解析出的地址沿用同一上限。 */
export const MAX_AI_BASE_URL_LENGTH = 2048;
export const MAX_AI_MODEL_LENGTH = 100;
export const MAX_AI_API_KEY_LENGTH = 512;
export const AI_ENTRY_ID_PATTERN = /^[A-Za-z0-9_-]{1,64}$/;
/** 管理员维护的 API 地址预设；账号只能引用这些条目。 */
export const MAX_AI_PRESETS = 50;
export const MAX_AI_PRESET_NAME_LENGTH = 60;
export const AI_PRESET_ID_PATTERN = /^[A-Za-z0-9_-]{1,64}$/;
/** 账号条目的思考模式；auto 表示沿用端点默认行为。 */
export const AI_THINKING_MODES = ['auto', 'enabled', 'disabled'] as const;
export type AiThinkingMode = (typeof AI_THINKING_MODES)[number];

export const AI_REASONING_EFFORTS = ['auto', 'low', 'high', 'max'] as const;
export type AiReasoningEffort = (typeof AI_REASONING_EFFORTS)[number];
/** 配置体积上限；实际请求仍受供应商模型的上下文和输出额度约束。 */
export const MAX_AI_OUTPUT_TOKENS = 393_216;

/** 只声明已核对的供应商能力；模型名相同不代表代理端点支持扩展参数。 */
export function aiModelCapabilities(baseUrl: string | null, model: string): {
  readonly reasoningEfforts: readonly Exclude<AiReasoningEffort, 'auto'>[];
  readonly maxOutputTokens?: number;
} {
  const deepseek = baseUrl !== null && /^https:\/\/api\.deepseek\.com(?::443)?(?:\/|$)/i.test(baseUrl)
    && ['deepseek-flash', 'deepseek-v4-flash', 'deepseek-v4-pro', 'deepseek-v4-flash-vision-exp'].includes(model.trim());
  return deepseek ? { reasoningEfforts: ['low', 'high', 'max'], maxOutputTokens: 393_216 } : { reasoningEfforts: [] };
}
