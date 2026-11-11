import { randomUUID } from 'node:crypto';
import {
  AI_ENTRY_ID_PATTERN, AI_PRESET_ID_PATTERN, MAX_AI_API_KEY_LENGTH, MAX_AI_MODEL_ENTRIES, MAX_AI_MODEL_LENGTH,
  type AccountId,
} from '@ticktale/core';
import type { AiPreset } from './ai-presets.js';
import { normalizeBaseUrl } from './ai/base-url.js';
import { AccountError } from './errors.js';
import type { AiPresetRepository, AiSettingsRecord, AiSettingsRepository, CredentialCipher } from './ports.js';

export { MAX_AI_MODEL_ENTRIES };

/** 完整条目只留在服务端；对外的投影不包含 apiKey。 */
export interface AiModelEntry {
  readonly id: string;
  readonly presetId: string;
  /** 由预设解析出的当前地址；修订号变化后地址更新，但旧 key 同时被清空。 */
  readonly baseUrl: string;
  readonly model: string;
  readonly apiKey: string;
}

export interface AiModelEntryInput {
  readonly id?: string;
  readonly presetId: string;
  readonly model: string;
  /**
   * 省略或空白表示沿用同 id 的旧 key，但仅限 presetId 未变时；
   * 更换预设后旧 key 自动失效，新条目必须提供 key。
   */
  readonly apiKey?: string;
}

export interface AiModelEntrySummary {
  readonly id: string;
  readonly presetId: string;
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
  /** 账号只能引用管理员预设；地址解析在读取时完成。 */
  readonly presets: AiPresetRepository;
  /** 缺少主密钥时配置接口整体不可用；不允许退化为明文。 */
  readonly cipher?: CredentialCipher;
  readonly now: () => number;
  readonly entryId?: () => string;
}

export interface AiSettingsService {
  /** 返回脱敏配置；从未保存过时返回空列表与 null 时间。 */
  get(accountId: AccountId): Promise<AiSettingsView>;
  /** 按给定顺序整组覆盖；省略 apiKey 的已有条目仅在 presetId 未变时沿用旧 key。 */
  update(accountId: AccountId, entries: readonly AiModelEntryInput[]): Promise<AiSettingsView>;
  clear(accountId: AccountId): Promise<void>;
  /** 供说书人 provider 读取完整凭据；apiKey 为空表示该条目等待重新填写，不可用于出站请求。 */
  credentials(accountId: AccountId): Promise<readonly AiModelEntry[]>;
}

interface StoredEntry {
  readonly id: string;
  readonly presetId: string;
  /** 保存时的预设地址修订号；与当前预设不一致时旧 key 不再返回。 */
  readonly presetRevision: number;
  readonly model: string;
  readonly apiKey: string;
}

export function createAiSettingsService(deps: AiSettingsServiceDeps): AiSettingsService {
  const entryId = deps.entryId ?? (() => randomUUID());

  async function readPresets(): Promise<ReadonlyMap<string, AiPreset>> {
    return new Map((await deps.presets.list(true)).map((preset) => [preset.id, preset]));
  }

  function readEntries(
    cipher: CredentialCipher,
    accountId: AccountId,
    record: AiSettingsRecord,
    presets: ReadonlyMap<string, AiPreset>,
  ): readonly AiModelEntry[] {
    let entries: readonly StoredEntry[];
    try {
      entries = parsePayload(cipher.decrypt(accountId, record.payload));
    } catch {
      throw unreadable();
    }

    return entries.map((entry) => {
      const preset = presets.get(entry.presetId);
      const baseUrl = preset ? resolvePresetBaseUrl(preset) : undefined;
      if (!preset || baseUrl === undefined) throw unreadable();
      // 预设地址修订号变化后，旧 key 可能属于另一个服务商；这里清理它但保留条目，
      // 等待用户确认新地址后重新填写。
      return {
        id: entry.id,
        presetId: entry.presetId,
        baseUrl,
        model: entry.model,
        apiKey: entry.presetRevision === preset.revision ? entry.apiKey : '',
      };
    });
  }

  return {
    async get(accountId) {
      const cipher = requireCipher(deps.cipher);
      const record = await deps.repository.find(accountId);
      if (!record) return { entries: [], updatedAt: null };
      const entries = readEntries(cipher, accountId, record, await readPresets());
      return { entries: summarize(entries), updatedAt: record.updatedAt };
    },

    async update(accountId, inputs) {
      const cipher = requireCipher(deps.cipher);
      if (inputs.length === 0 || inputs.length > MAX_AI_MODEL_ENTRIES) throw invalidSettings();

      const presets = await readPresets();
      const record = await deps.repository.find(accountId);
      let existing: readonly AiModelEntry[] = [];
      if (record) {
        try {
          existing = readEntries(cipher, accountId, record, presets);
        } catch (error) {
          // 主密钥轮换/丢失后旧记录无法解密；整组显式提供新 key 时直接覆盖，否则提示重填或清空。
          if (!allInputsHaveKeys(inputs)) throw error;
        }
      }
      const previousById = new Map(existing.map((entry) => [entry.id, entry]));
      const seen = new Set<string>();
      const entries: StoredEntry[] = [];

      for (const input of inputs) {
        const id = normalizeEntryId(input.id, entryId);
        if (seen.has(id)) throw invalidSettings();
        seen.add(id);
        const presetId = normalizePresetId(input.presetId);
        const preset = presets.get(presetId);
        const previous = previousById.get(id);
        // 已归档预设只允许既有条目继续保留，不能再被新条目选中；强制失效的预设一律拒绝。
        if (!preset || preset.invalidatedAt !== null
          || (preset.archivedAt !== null && previous?.presetId !== presetId)) throw invalidSettings();
        const baseUrl = resolvePresetBaseUrl(preset);
        if (baseUrl === undefined) throw invalidSettings();
        const apiKey = input.apiKey?.trim();
        if (!apiKey && !previous) throw invalidSettings();
        // 旧 key 只对同一预设且修订号未变的条目有效；readEntries 已清理地址变更后的 key。
        let resolvedKey = '';
        if (apiKey) {
          resolvedKey = normalizeApiKey(apiKey);
        } else if (previous?.presetId === presetId) {
          resolvedKey = previous.apiKey;
        }
        entries.push({
          id,
          presetId,
          presetRevision: preset.revision,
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
      return { entries: summarize(entries.map((entry) => withBaseUrl(entry, presets))), updatedAt };
    },

    async clear(accountId) {
      // 删除不需要解密；主密钥缺失或轮换时仍允许用户清空失配配置。
      await deps.repository.delete(accountId);
    },

    async credentials(accountId) {
      const cipher = requireCipher(deps.cipher);
      const record = await deps.repository.find(accountId);
      if (!record) return [];
      return readEntries(cipher, accountId, record, await readPresets());
    },
  };
}

function withBaseUrl(entry: StoredEntry, presets: ReadonlyMap<string, AiPreset>): AiModelEntry {
  const preset = presets.get(entry.presetId);
  const baseUrl = preset ? resolvePresetBaseUrl(preset) : undefined;
  if (!baseUrl) throw invalidSettings();
  return { ...entry, baseUrl };
}

function requireCipher(cipher: CredentialCipher | undefined): CredentialCipher {
  if (!cipher) throw new AccountError('ai-settings-unavailable', 'AI settings are not configured');
  return cipher;
}

function resolvePresetBaseUrl(preset: AiPreset): string | undefined {
  // 失效预设不提供地址，读取与凭据解析随之失败，达到强制下线存量配置的效果。
  if (preset.invalidatedAt !== null) return undefined;
  try {
    return normalizeBaseUrl(preset.baseUrl);
  } catch {
    return undefined;
  }
}

function unreadable(): AccountError {
  return new AccountError('ai-settings-unreadable', 'stored AI settings cannot be decrypted');
}

function allInputsHaveKeys(inputs: readonly AiModelEntryInput[]): boolean {
  return inputs.every((input) => Boolean(input.apiKey?.trim()));
}

function summarize(entries: readonly AiModelEntry[]): readonly AiModelEntrySummary[] {
  return entries.map((entry) => ({
    id: entry.id,
    presetId: entry.presetId,
    baseUrl: entry.baseUrl,
    model: entry.model,
    hasKey: entry.apiKey.length > 0,
  }));
}

function parsePayload(payload: string): readonly StoredEntry[] {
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
  return parsed.map((entry): StoredEntry => {
    if (!entry || typeof entry !== 'object') throw new Error('stored AI settings are invalid');
    const candidate = entry as Record<string, unknown>;
    if (typeof candidate.id !== 'string' || !AI_ENTRY_ID_PATTERN.test(candidate.id)
      || typeof candidate.presetId !== 'string' || !AI_PRESET_ID_PATTERN.test(candidate.presetId)
      || typeof candidate.presetRevision !== 'number' || !Number.isSafeInteger(candidate.presetRevision)
      || candidate.presetRevision < 1
      || typeof candidate.model !== 'string' || typeof candidate.apiKey !== 'string') {
      throw new Error('stored AI settings are invalid');
    }
    if (seen.has(candidate.id)) throw new Error('stored AI settings contain duplicate ids');
    seen.add(candidate.id);
    return {
      id: candidate.id,
      presetId: candidate.presetId,
      presetRevision: candidate.presetRevision,
      model: normalizeModel(candidate.model),
      apiKey: normalizeStoredApiKey(candidate.apiKey),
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

function normalizePresetId(value: string): string {
  if (!AI_PRESET_ID_PATTERN.test(value)) throw invalidSettings();
  return value;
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

/** 存量 key 允许为空：端点更换后凭据已失效，保留条目以便用户重新填写。 */
function normalizeStoredApiKey(value: string): string {
  return value.length > 0 ? normalizeApiKey(value) : '';
}

function invalidSettings(): AccountError {
  return new AccountError('invalid-ai-settings', 'AI settings are invalid');
}
