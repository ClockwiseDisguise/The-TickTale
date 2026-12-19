/**
 * AI 配置的线上上限。网络层（protocol）与领域层（accounts）共用，
 * 避免两侧各写一份而逐渐漂移。
 */
export const MAX_AI_MODEL_ENTRIES = 5;
/** 管理员预设地址的最大长度；账号响应中由预设解析出的地址沿用同一上限。 */
export const MAX_AI_BASE_URL_LENGTH = 2048;
/** 管理员预设的 API 文档链接最大长度。 */
export const MAX_AI_DOCS_URL_LENGTH = 2048;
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

/** 管理员对服务预设的协议能力声明，适用于引用该预设的所有模型。 */
export interface AiModelCapabilities {
  /** 是否支持 thinking.type 开关；与 reasoning_effort 参数相互独立。 */
  readonly thinking: boolean;
  readonly reasoningEfforts: readonly Exclude<AiReasoningEffort, 'auto'>[];
  readonly maxOutputTokens?: number;
}

/** 未声明时不推断供应商能力，也不发送扩展参数。 */
export const DEFAULT_AI_MODEL_CAPABILITIES: AiModelCapabilities = { thinking: false, reasoningEfforts: [] };
