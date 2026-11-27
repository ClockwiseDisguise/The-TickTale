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
