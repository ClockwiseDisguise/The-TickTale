import { randomUUID } from 'node:crypto';
import {
  AI_ENTRY_ID_PATTERN, AI_PRESET_ID_PATTERN, MAX_AI_API_KEY_LENGTH, MAX_AI_MODEL_ENTRIES, MAX_AI_MODEL_LENGTH,
  AI_REASONING_EFFORTS, MAX_AI_OUTPUT_TOKENS, type AiReasoningEffort, type AccountId, type AiThinkingMode, type AiModelCapabilities,
} from '@ticktale/core';
import type { AiPreset } from './ai-presets.js';
import { normalizeBaseUrl } from './ai/base-url.js';
import { AccountError } from './errors.js';
import type { AiPresetRepository, AiSettingsRecord, AiSettingsRepository, CredentialCipher } from './ports.js';

export { MAX_AI_MODEL_ENTRIES };

/** auto 不落盘也不同步给 provider；只有显式开关才带值。 */
type ExplicitThinkingMode = Exclude<AiThinkingMode, 'auto'>;

interface GenerationControls {
  readonly reasoningEffort?: Exclude<AiReasoningEffort, 'auto'>;
  readonly maxTokens?: number;
}

function generationControls(entry: GenerationControls): GenerationControls {
  return {
    ...(entry.reasoningEffort === undefined ? {} : { reasoningEffort: entry.reasoningEffort }),
    ...(entry.maxTokens === undefined ? {} : { maxTokens: entry.maxTokens }),
  };
}

/** 完整条目只留在服务端；对外的投影不包含 apiKey。 */
export interface AiModelEntry extends GenerationControls {
  readonly id: string;
  readonly presetId: string;
  /** 预设名称，便于在调试日志中区分同模型名下的不同服务来源。 */
  readonly provider?: string;
  /** 由预设解析出的当前地址；修订号变化后地址更新，但旧 key 同时被清空。 */
  readonly baseUrl: string;
  readonly model: string;
  readonly apiKey: string;
  readonly thinking?: ExplicitThinkingMode;
  readonly capabilities?: AiModelCapabilities;
}

export interface AiModelEntryInput {
  readonly id?: string;
  readonly presetId: string;
  readonly model: string;
  /** 省略时沿用同 id 旧条目的值；auto 表示跟随默认；enabled / disabled 显式覆盖。 */
  readonly thinking?: AiThinkingMode;
  /** 省略沿用旧值，auto 恢复默认；仅支持该能力的模型会发送该参数。 */
  readonly reasoningEffort?: AiReasoningEffort;
  /** 思考与答案共享的总输出上限；省略沿用旧值，null 恢复默认。 */
  readonly maxTokens?: number | null;
  /**
   * 省略或空白表示沿用同 id 的旧 key，但仅限 presetId 未变时；
   * 更换预设后旧 key 自动失效，新条目必须提供 key。
   */
  readonly apiKey?: string;
}

export interface AiModelEntrySummary extends GenerationControls {
  readonly id: string;
  readonly presetId: string;
  /** 预设被禁用、删除或地址失效时为 null；其余条目不受影响。 */
  readonly baseUrl: string | null;
  readonly model: string;
  /** 已保存的 key 是否存在；预设不可用时 key 仍保留，启用后可恢复。 */
  readonly hasKey: boolean;
  /** 仅标记本条目引用的预设是否可用，不影响整份配置读取。 */
  readonly available: boolean;
  readonly thinking: AiThinkingMode;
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
  /** 返回脱敏配置；不可用预设逐条标记，不会让整份配置读取失败。 */
  get(accountId: AccountId): Promise<AiSettingsView>;
  /** 按给定顺序整组覆盖；省略 apiKey 的已有条目仅在 presetId 未变时沿用旧 key。 */
  update(accountId: AccountId, entries: readonly AiModelEntryInput[]): Promise<AiSettingsView>;
  clear(accountId: AccountId): Promise<void>;
  /** 供说书人 provider 读取完整凭据；不可用预设的条目会被跳过，apiKey 为空表示等待重新填写。 */
  credentials(accountId: AccountId): Promise<readonly AiModelEntry[]>;
}

interface StoredEntry extends GenerationControls {
  readonly id: string;
  readonly presetId: string;
  /** 保存时的预设地址修订号；与当前预设不一致时旧 key 不再返回。 */
  readonly presetRevision: number;
  readonly model: string;
  readonly apiKey: string;
  readonly thinking?: ExplicitThinkingMode;
}

interface ResolvedEntry extends StoredEntry {
  /** 预设不可用时为 null，条目的其余信息仍保留。 */
  readonly baseUrl: string | null;
  readonly provider?: string;
  readonly available: boolean;
  readonly capabilities?: AiModelCapabilities;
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
  ): readonly ResolvedEntry[] {
    let entries: readonly StoredEntry[];
    try {
      entries = parsePayload(cipher.decrypt(accountId, record.payload));
    } catch {
      throw unreadable();
    }

    return entries.map((entry) => {
      const preset = presets.get(entry.presetId);
      const baseUrl = preset ? resolvePresetBaseUrl(preset) : undefined;
      if (!preset || baseUrl === undefined) {
        // 预设被禁用、删除或地址失效只影响这一条：保留条目与已存 key 并标记不可用，
        // 不能让整份配置（包括其他可用条目）一起不可读。删除后预设查找失败，
        // 该条目无法再解析出地址，直到用户改选其他预设。
        return { ...entry, baseUrl: null, available: false };
      }
      // 预设地址修订号变化后，旧 key 可能属于另一个服务商；这里清理它但保留条目，
      // 等待用户确认新地址后重新填写。
      return {
        ...entry,
        baseUrl,
        provider: preset.name,
        apiKey: entry.presetRevision === preset.revision ? entry.apiKey : '',
        available: true,
        ...(preset.capabilities === undefined ? {} : { capabilities: structuredClone(preset.capabilities) }),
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
      let existing: readonly ResolvedEntry[] = [];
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
        // 已禁用预设不可选；物理删除后预设缺失，同样不可引用。
        if (!preset || preset.disabledAt !== null) throw invalidSettings();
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
        // 省略沿用同 id 条目的旧值（与 apiKey 一致）；显式 auto 才恢复跟随默认。
        const thinking = input.thinking === undefined ? previous?.thinking : normalizeThinking(input.thinking);
        const reasoningEffort = input.reasoningEffort === undefined ? previous?.reasoningEffort : normalizeEffort(input.reasoningEffort);
        const maxTokens = input.maxTokens === undefined ? previous?.maxTokens
          : input.maxTokens === null ? undefined : normalizeMaxTokens(input.maxTokens);
        entries.push({
          id,
          presetId,
          presetRevision: preset.revision,
          model: normalizeModel(input.model),
          apiKey: resolvedKey,
          ...(thinking === undefined ? {} : { thinking }),
          ...generationControls({ reasoningEffort, maxTokens }),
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
      // 不可用预设的条目直接跳过，其余条目照常供 provider 使用。
      return readEntries(cipher, accountId, record, await readPresets())
        .flatMap((entry) => entry.available && entry.baseUrl !== null
          ? [{
            id: entry.id,
            presetId: entry.presetId,
            ...(entry.provider === undefined ? {} : { provider: entry.provider }),
            baseUrl: entry.baseUrl,
            model: entry.model,
            apiKey: entry.apiKey,
            ...(entry.thinking === undefined ? {} : { thinking: entry.thinking }),
            ...generationControls(entry),
            ...(entry.capabilities === undefined ? {} : { capabilities: entry.capabilities }),
          }]
          : []);
    },
  };
}

function withBaseUrl(entry: StoredEntry, presets: ReadonlyMap<string, AiPreset>): ResolvedEntry {
  const preset = presets.get(entry.presetId);
  const baseUrl = preset ? resolvePresetBaseUrl(preset) : undefined;
  if (!baseUrl) throw invalidSettings();
  return { ...entry, baseUrl, available: true };
}

function requireCipher(cipher: CredentialCipher | undefined): CredentialCipher {
  if (!cipher) throw new AccountError('ai-settings-unavailable', 'AI settings are not configured');
  return cipher;
}

function resolvePresetBaseUrl(preset: AiPreset): string | undefined {
  // 禁用预设不提供地址；删除后预设缺失，引用它的条目同样标记为不可用。启用后恢复读取。
  if (preset.disabledAt !== null) return undefined;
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

function summarize(entries: readonly ResolvedEntry[]): readonly AiModelEntrySummary[] {
  return entries.map((entry) => ({
    id: entry.id,
    presetId: entry.presetId,
    baseUrl: entry.baseUrl,
    model: entry.model,
    hasKey: entry.apiKey.length > 0,
    available: entry.available,
    thinking: entry.thinking ?? 'auto',
    ...generationControls(entry),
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
    if (candidate.thinking !== undefined
      && candidate.thinking !== 'enabled' && candidate.thinking !== 'disabled') {
      throw new Error('stored AI settings are invalid');
    }
    if (candidate.reasoningEffort !== undefined && (typeof candidate.reasoningEffort !== 'string'
      || !['low', 'high', 'max'].includes(candidate.reasoningEffort))) {
      throw new Error('stored AI settings are invalid');
    }
    const maxTokens = candidate.maxTokens === undefined ? undefined : normalizeMaxTokens(candidate.maxTokens);
    seen.add(candidate.id);
    return {
      id: candidate.id,
      presetId: candidate.presetId,
      presetRevision: candidate.presetRevision,
      model: normalizeModel(candidate.model),
      apiKey: normalizeStoredApiKey(candidate.apiKey),
      ...(candidate.thinking === undefined ? {} : { thinking: candidate.thinking }),
      ...generationControls({ reasoningEffort: candidate.reasoningEffort as GenerationControls['reasoningEffort'], maxTokens }),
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

/** auto 不写入载荷；只有显式开关才持久化。 */
function normalizeThinking(value: AiThinkingMode): ExplicitThinkingMode | undefined {
  return value === 'auto' ? undefined : value;
}

function normalizeEffort(value: AiReasoningEffort): GenerationControls['reasoningEffort'] {
  if (!AI_REASONING_EFFORTS.includes(value)) throw invalidSettings();
  return value === 'auto' ? undefined : value;
}

function normalizeMaxTokens(value: unknown): number {
  if (typeof value !== 'number' || !Number.isSafeInteger(value) || value < 1 || value > MAX_AI_OUTPUT_TOKENS) throw invalidSettings();
  return value;
}

/** 存量 key 允许为空：端点更换后凭据已失效，保留条目以便用户重新填写。 */
function normalizeStoredApiKey(value: string): string {
  return value.length > 0 ? normalizeApiKey(value) : '';
}

function invalidSettings(): AccountError {
  return new AccountError('invalid-ai-settings', 'AI settings are invalid');
}
