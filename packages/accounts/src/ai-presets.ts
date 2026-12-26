import { randomUUID } from 'node:crypto';
import {
  AI_PRESET_ID_PATTERN, MAX_AI_DOCS_URL_LENGTH, MAX_AI_PRESET_NAME_LENGTH, MAX_AI_PRESETS, MAX_AI_OUTPUT_TOKENS, AI_REASONING_EFFORTS, type AiModelCapabilities,
} from '@ticktale/core';
import { normalizeBaseUrl } from './ai/base-url.js';
import { AccountError } from './errors.js';
import type { AiPresetPatch, AiPresetRecord, AiPresetRepository, VersionedAiPreset } from './ports.js';

export { MAX_AI_PRESET_NAME_LENGTH, MAX_AI_PRESETS };

/**
 * 预设由管理员维护，可指向本机或内网模型；账号只能引用预设，不能直接提交地址。
 * 元数据与链路本地地址仍由 normalizeBaseUrl 拦截。
 * 领域视图与仓储记录形状一致，直接复用 AiPresetRecord。
 */
export type AiPreset = AiPresetRecord;

export interface AiPresetInput {
  readonly name: string;
  readonly baseUrl: string;
  readonly docsUrl?: string | null;
  readonly capabilities?: AiModelCapabilities;
}

export interface AiPresetUpdateInput {
  readonly name?: string;
  readonly baseUrl?: string;
  /** 省略保持不变，null 清除文档链接。 */
  readonly docsUrl?: string | null;
  readonly capabilities?: AiModelCapabilities;
}

export interface AiPresetServiceDeps {
  readonly repository: AiPresetRepository;
  readonly now: () => number;
  readonly presetId?: () => string;
}

export interface AiPresetService {
  /** 管理端列表，包含已禁用条目。 */
  list(): Promise<readonly AiPreset[]>;
  /** 账号配置页可选的条目；已禁用预设不再出现在这里。 */
  listAvailable(): Promise<readonly AiPreset[]>;
  create(input: AiPresetInput): Promise<AiPreset>;
  /**
   * 禁用条目也可修改；修改不会清除禁用标记。地址变更会递增修订号，
   * 既有账号条目保留但在读取时清理旧 key，避免把它发送到新地址。
   */
  update(id: string, input: AiPresetUpdateInput): Promise<AiPreset>;
  /**
   * 凭据清理入口：不改地址，仅递增修订号，让所有引用该预设的账号条目
   * 在下次读取时清空旧 key；预设本身保持可选用。
   */
  cleanup(id: string): Promise<AiPreset>;
  /**
   * 禁用：预设不再出现在可选列表，引用它的账号条目被标记为不可用，
   * 但不影响同账号其他条目；已保存的 key 保留，启用后修订号不变即可恢复。
   */
  disable(id: string): Promise<AiPreset>;
  /** 启用：清除禁用标记；重复启用幂等。 */
  enable(id: string): Promise<AiPreset>;
  /**
   * 删除：物理删除预设记录并返回删除前快照；引用它的账号条目因预设缺失
   * 标记为不可用，且无法恢复。重复删除返回 ai-preset-not-found。
   */
  delete(id: string): Promise<AiPreset>;
}

export function createAiPresetService(deps: AiPresetServiceDeps): AiPresetService {
  const presetId = deps.presetId ?? (() => randomUUID());

  async function requirePreset(id: string) {
    const preset = await deps.repository.findVersioned(id);
    if (!preset) throw new AccountError('ai-preset-not-found', 'AI preset not found');
    return preset;
  }

  function committed(value: AiPresetRecord | undefined) {
    if (!value) throw new AccountError('version-conflict', 'AI preset changed, reload before retrying');
    return value;
  }

  async function commit({ record, rowVersion }: VersionedAiPreset, patch: AiPresetPatch, at = deps.now()) {
    if ((patch.cleanup || patch.baseUrl !== undefined && patch.baseUrl !== record.baseUrl)
      && record.revision >= Number.MAX_SAFE_INTEGER) throw invalidPreset();
    return committed(await deps.repository.patch(record.id, rowVersion, patch, at));
  }

  return {
    list: () => deps.repository.list(true),

    listAvailable: () => deps.repository.list(false),

    async create(input) {
      const active = await deps.repository.list(false);
      if (active.length >= MAX_AI_PRESETS) {
        throw new AccountError('ai-preset-limit-reached', 'AI preset limit reached');
      }
      const id = presetId();
      if (!AI_PRESET_ID_PATTERN.test(id)) throw new Error('AI preset id generator returned an invalid id');
      const now = deps.now();
      const docsUrl = normalizeDocsUrl(input.docsUrl);
      const record: AiPresetRecord = {
        id,
        name: normalizePresetName(input.name),
        baseUrl: normalizeBaseUrl(input.baseUrl),
        ...(docsUrl === undefined ? {} : { docsUrl }),
        ...(input.capabilities === undefined ? {} : { capabilities: normalizeCapabilities(input.capabilities) }),
        revision: 1,
        createdAt: now,
        updatedAt: now,
        disabledAt: null,
      };
      await deps.repository.insert(record);
      return record;
    },

    async update(id, input) {
      if (input.name === undefined && input.baseUrl === undefined
        && input.docsUrl === undefined && input.capabilities === undefined) throw invalidPreset();
      const current = await requirePreset(id);
      return commit(current, {
        ...(input.name === undefined ? {} : { name: normalizePresetName(input.name) }),
        ...(input.baseUrl === undefined ? {} : { baseUrl: normalizeBaseUrl(input.baseUrl) }),
        ...(input.docsUrl === undefined ? {} : { docsUrl: normalizeDocsUrl(input.docsUrl) ?? null }),
        ...(input.capabilities === undefined ? {} : { capabilities: normalizeCapabilities(input.capabilities) }),
      });
    },

    async cleanup(id) {
      return commit(await requirePreset(id), { cleanup: true });
    },

    async disable(id) {
      const current = await requirePreset(id);
      if (current.record.disabledAt !== null) return current.record;
      const now = deps.now();
      return commit(current, { disabledAt: now }, now);
    },

    async enable(id) {
      const current = await requirePreset(id);
      if (current.record.disabledAt === null) return current.record;
      return commit(current, { disabledAt: null });
    },

    async delete(id) {
      const current = await requirePreset(id);
      return committed(await deps.repository.delete(id, current.rowVersion));
    },
  };
}

function normalizePresetName(value: string): string {
  const name = value.trim().normalize('NFC');
  if ([...name].length === 0 || [...name].length > MAX_AI_PRESET_NAME_LENGTH
    || /[\p{Cc}\p{Cf}\p{Cs}\p{Zl}\p{Zp}]/u.test(name)) {
    throw invalidPreset();
  }
  return name;
}

function invalidPreset(): AccountError {
  return new AccountError('invalid-ai-preset', 'AI preset is invalid');
}

/** 空字符串与 null 都表示未配置；只接受不带凭据的 http(s) 绝对地址。 */
function normalizeDocsUrl(value: string | null | undefined): string | undefined {
  if (value === null || value === undefined) return undefined;
  const docsUrl = value.trim();
  if (docsUrl.length === 0) return undefined;
  if (docsUrl.length > MAX_AI_DOCS_URL_LENGTH || /[\p{Cc}\p{Cf}]/u.test(docsUrl)) throw invalidPreset();
  let url: URL;
  try {
    url = new URL(docsUrl);
  } catch {
    throw invalidPreset();
  }
  if ((url.protocol !== 'http:' && url.protocol !== 'https:') || url.username || url.password) throw invalidPreset();
  return docsUrl;
}

function normalizeCapabilities(value: AiModelCapabilities): AiModelCapabilities {
  if (!value || typeof value !== 'object' || Array.isArray(value)
    || Object.keys(value).some(key => !['thinking', 'reasoningEfforts', 'maxOutputTokens'].includes(key))
    || typeof value.thinking !== 'boolean' || !Array.isArray(value.reasoningEfforts)
    || value.reasoningEfforts.length > 3 || new Set(value.reasoningEfforts).size !== value.reasoningEfforts.length
    || value.reasoningEfforts.some(level => level === 'auto' || !AI_REASONING_EFFORTS.includes(level))
    || (value.maxOutputTokens !== undefined && (!Number.isSafeInteger(value.maxOutputTokens)
      || value.maxOutputTokens < 1 || value.maxOutputTokens > MAX_AI_OUTPUT_TOKENS))) throw invalidPreset();
  return { thinking: value.thinking, reasoningEfforts: [...value.reasoningEfforts],
    ...(value.maxOutputTokens === undefined ? {} : { maxOutputTokens: value.maxOutputTokens }) };
}
