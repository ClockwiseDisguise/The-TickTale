/**
 * 账号级 AI 配置的线上上限。网络层（protocol）与领域层（accounts）共用，
 * 避免两侧各写一份而逐渐漂移。
 */
export const MAX_AI_MODEL_ENTRIES = 5;
export const MAX_AI_BASE_URL_LENGTH = 2048;
export const MAX_AI_MODEL_LENGTH = 100;
export const MAX_AI_API_KEY_LENGTH = 512;
export const AI_ENTRY_ID_PATTERN = /^[A-Za-z0-9_-]{1,64}$/;
