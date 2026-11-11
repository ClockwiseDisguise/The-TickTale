import { randomUUID } from 'node:crypto';
import {
  AI_ENTRY_ID_PATTERN, MAX_AI_API_KEY_LENGTH, MAX_AI_MODEL_ENTRIES, MAX_AI_MODEL_LENGTH,
  type AccountId,
} from '@ticktale/core';
import { normalizeBaseUrl, type BaseUrlPolicy } from './ai/base-url.js';
import { AccountError } from './errors.js';
import type { AiSettingsRecord, AiSettingsRepository, CredentialCipher } from './ports.js';

export { MAX_AI_MODEL_ENTRIES };

/** 完整条目只留在服务端；对外的投影不包含 apiKey。 */
export interface AiModelEntry {
  readonly id: string;
  readonly baseUrl: string;
  readonly model: string;
  readonly apiKey: string;
}

export interface AiModelEntryInput {
  readonly id?: string;
  readonly baseUrl: string;
  readonly model: string;
  /**
   * 省略或空白表示沿用同 id 的旧 key，但仅限 baseUrl 未变时；
   * 更换 baseUrl 后旧 key 自动失效，新条目必须提供 key。
   */
  readonly apiKey?: string;
}

export interface AiModelEntrySummary {
  readonly id: string;
  readonly baseUrl: string;
  readonly model: string;
  readonly hasKey: boolean;
}

export interface AiSettingsView {
  readonly entries: readonly AiModelEntrySummary[];
  readonly updatedAt: number | null;
}

export interface AiSettingsServiceDeps {
  readonly repository: AiSettingsRepository;
  /** 缺少主密钥时配置接口整体不可用；不允许退化为明文。 */
  readonly cipher?: CredentialCipher;
  readonly now: () => number;
  readonly entryId?: () => string;
}

export interface AiSettingsService {
  /** 返回脱敏配置；从未保存过时返回空列表与 null 时间。 */
  get(accountId: AccountId): Promise<AiSettingsView>;
  /** 按给定顺序整组覆盖；省略 apiKey 的已有条目仅在 baseUrl 未变时沿用旧 key。 */
  update(accountId: AccountId, entries: readonly AiModelEntryInput[]): Promise<AiSettingsView>;
  clear(accountId: AccountId): Promise<void>;
  /** 供说书人 provider 读取完整凭据；apiKey 为空表示该条目等待重新填写，不可用于出站请求。 */
  credentials(accountId: AccountId): Promise<readonly AiModelEntry[]>;
}

/** 账号配置只接受公网 https 域名；本机/内网模型由部署方预置，不走账号配置。 */
const USER_BASE_URL_POLICY: BaseUrlPolicy = { allowPrivate: false, allowIpLiteral: false };

export function createAiSettingsService(deps: AiSettingsServiceDeps): AiSettingsService {
  const entryId = deps.entryId ?? (() => randomUUID());

  async function readEntries(accountId: AccountId): Promise<readonly AiModelEntry[]> {
    const cipher = requireCipher(deps.cipher);
    const record = await deps.repository.find(accountId);
    if (!record) return [];
    return readStoredEntries(cipher, accountId, record);
  }

  return {
    async get(accountId) {
      const cipher = requireCipher(deps.cipher);
      const record = await deps.repository.find(accountId);
      if (!record) return { entries: [], updatedAt: null };
      return { entries: summarize(readStoredEntries(cipher, accountId, record)), updatedAt: record.updatedAt };
    },

    async update(accountId, inputs) {
      const cipher = requireCipher(deps.cipher);
      if (inputs.length === 0 || inputs.length > MAX_AI_MODEL_ENTRIES) throw invalidSettings();

      const record = await deps.repository.find(accountId);
      let existing: readonly AiModelEntry[] = [];
      if (record) {
        try {
          existing = readStoredEntries(cipher, accountId, record);
        } catch (error) {
          // 主密钥轮换/丢失后旧记录无法解密；整组显式提供新 key 时直接覆盖，否则提示重填或清空。
          if (!allInputsHaveKeys(inputs)) throw error;
        }
      }
      const previousById = new Map(existing.map((entry) => [entry.id, entry]));
      const seen = new Set<string>();
      const entries: AiModelEntry[] = [];

      for (const input of inputs) {
        const id = normalizeEntryId(input.id, entryId);
        if (seen.has(id)) throw invalidSettings();
        seen.add(id);
        const baseUrl = normalizeBaseUrl(input.baseUrl, USER_BASE_URL_POLICY);
        const apiKey = input.apiKey?.trim();
        const previous = previousById.get(id);
        if (!apiKey && !previous) throw invalidSettings();
        // 旧 key 只对原端点有效：更换 baseUrl 后自动失效，等待重新填写。
        let resolvedKey = '';
        if (apiKey) {
          resolvedKey = normalizeApiKey(apiKey);
        } else if (previous?.baseUrl === baseUrl) {
          resolvedKey = previous.apiKey;
        }
        entries.push({
          id,
          baseUrl,
          model: normalizeModel(input.model),
          apiKey: resolvedKey,
        });
      }

      const updatedAt = deps.now();
      await deps.repository.upsert({
        accountId,
        payload: cipher.encrypt(accountId, JSON.stringify(entries)),
        updatedAt,
      });
      return { entries: summarize(entries), updatedAt };
    },

    async clear(accountId) {
      // 删除不需要解密；主密钥缺失或轮换时仍允许用户清空失配配置。
      await deps.repository.delete(accountId);
    },

    credentials: readEntries,
  };
}

function requireCipher(cipher: CredentialCipher | undefined): CredentialCipher {
  if (!cipher) throw new AccountError('ai-settings-unavailable', 'AI settings are not configured');
  return cipher;
}

/** 解密或解析失败都说明存量配置已无法使用（如主密钥轮换/丢失），映射为稳定错误码。 */
function readStoredEntries(
  cipher: CredentialCipher,
  accountId: AccountId,
  record: AiSettingsRecord,
): readonly AiModelEntry[] {
  try {
    return parsePayload(cipher.decrypt(accountId, record.payload));
  } catch {
    throw new AccountError('ai-settings-unreadable', 'stored AI settings cannot be decrypted');
  }
}

function allInputsHaveKeys(inputs: readonly AiModelEntryInput[]): boolean {
  return inputs.every((input) => Boolean(input.apiKey?.trim()));
}

function summarize(entries: readonly AiModelEntry[]): readonly AiModelEntrySummary[] {
  return entries.map((entry) => ({
    id: entry.id,
    baseUrl: entry.baseUrl,
    model: entry.model,
    hasKey: entry.apiKey.length > 0,
  }));
}

function parsePayload(payload: string): readonly AiModelEntry[] {
  let parsed: unknown;
  try {
    parsed = JSON.parse(payload);
  } catch {
    throw new Error('stored AI settings are not valid JSON');
  }
  if (!Array.isArray(parsed) || parsed.length === 0 || parsed.length > MAX_AI_MODEL_ENTRIES) {
    throw new Error('stored AI settings are invalid');
  }
  const seen = new Set<string>();
  return parsed.map((entry) => {
    if (!entry || typeof entry !== 'object') throw new Error('stored AI settings are invalid');
    const candidate = entry as Record<string, unknown>;
    if (typeof candidate.id !== 'string' || !AI_ENTRY_ID_PATTERN.test(candidate.id)
      || typeof candidate.baseUrl !== 'string' || typeof candidate.model !== 'string'
      || typeof candidate.apiKey !== 'string') {
      throw new Error('stored AI settings are invalid');
    }
    if (seen.has(candidate.id)) throw new Error('stored AI settings contain duplicate ids');
    seen.add(candidate.id);
    // 存量数据也按当前策略复核，规则收紧后旧记录不能继续作为出站目标。
    return {
      id: candidate.id,
      baseUrl: normalizeBaseUrl(candidate.baseUrl, USER_BASE_URL_POLICY),
      model: normalizeModel(candidate.model),
      // 空 key 表示端点更换后凭据已失效，保留条目以便用户重新填写。
      apiKey: candidate.apiKey.length > 0 ? normalizeApiKey(candidate.apiKey) : '',
    };
  });
}

function normalizeEntryId(id: string | undefined, generate: () => string): string {
  if (id === undefined) {
    const generated = generate();
    if (!AI_ENTRY_ID_PATTERN.test(generated)) throw new Error('AI entry id generator returned an invalid id');
    return generated;
  }
  if (!AI_ENTRY_ID_PATTERN.test(id)) throw invalidSettings();
  return id;
}

function normalizeModel(value: string): string {
  const model = value.trim();
  if (model.length === 0 || model.length > MAX_AI_MODEL_LENGTH || /[\p{Cc}\p{Cf}]/u.test(model)) {
    throw invalidSettings();
  }
  return model;
}

function normalizeApiKey(value: string): string {
  if (value.length === 0 || value.length > MAX_AI_API_KEY_LENGTH || /[\p{Cc}\p{Cf}]/u.test(value)) {
    throw invalidSettings();
  }
  return value;
}

function invalidSettings(): AccountError {
  return new AccountError('invalid-ai-settings', 'AI settings are invalid');
}
