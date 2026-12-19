import { randomUUID } from 'node:crypto';
import {
  AI_PRESET_ID_PATTERN, MAX_AI_DOCS_URL_LENGTH, MAX_AI_PRESET_NAME_LENGTH, MAX_AI_PRESETS, MAX_AI_OUTPUT_TOKENS, AI_REASONING_EFFORTS, type AiModelCapabilities,
} from '@ticktale/core';
import { normalizeBaseUrl } from './ai/base-url.js';
import { AccountError } from './errors.js';
import type { AiPresetRecord, AiPresetRepository } from './ports.js';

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

  async function requirePreset(id: string): Promise<AiPresetRecord> {
    const preset = await deps.repository.find(id);
    if (!preset) throw new AccountError('ai-preset-not-found', 'AI preset not found');
    return preset;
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
      // 禁用后仍允许修正名称与地址，但禁用标记原样保留，避免条目借修改重新回到账号可选列表。
      const baseUrl = input.baseUrl === undefined ? current.baseUrl : normalizeBaseUrl(input.baseUrl);
      const {
        docsUrl: currentDocsUrl,
        capabilities: currentCapabilities,
        ...rest
      } = current;
      const docsUrl = input.docsUrl === undefined ? currentDocsUrl : normalizeDocsUrl(input.docsUrl);
      const capabilities = input.capabilities === undefined ? currentCapabilities : normalizeCapabilities(input.capabilities);
      const record: AiPresetRecord = {
        ...rest,
        name: input.name === undefined ? current.name : normalizePresetName(input.name),
        baseUrl,
        ...(docsUrl === undefined ? {} : { docsUrl }),
        ...(capabilities === undefined ? {} : { capabilities }),
        // 地址变化代表旧的第三方凭据不再可信：递增修订号，账号侧读取时据此清理旧 key。
        revision: baseUrl === current.baseUrl ? current.revision : nextRevision(current.revision),
        updatedAt: deps.now(),
      };
      await deps.repository.update(record);
      return record;
    },

    async cleanup(id) {
      const current = await requirePreset(id);
      // 只清理凭据，不改地址与状态：既可以让管理员在怀疑 key 泄露时强制重填。
      const record: AiPresetRecord = {
        ...current,
        revision: nextRevision(current.revision),
        updatedAt: deps.now(),
      };
      await deps.repository.update(record);
      return record;
    },

    async disable(id) {
      const current = await requirePreset(id);
      if (current.disabledAt !== null) return current;
      const now = deps.now();
      const record: AiPresetRecord = { ...current, disabledAt: now, updatedAt: now };
      await deps.repository.update(record);
      return record;
    },

    async enable(id) {
      const current = await requirePreset(id);
      if (current.disabledAt === null) return current;
      const record: AiPresetRecord = { ...current, disabledAt: null, updatedAt: deps.now() };
      await deps.repository.update(record);
      return record;
    },

    async delete(id) {
      const current = await requirePreset(id);
      await deps.repository.delete(id);
      return current;
    },
  };
}

function nextRevision(current: number): number {
  if (current >= Number.MAX_SAFE_INTEGER) throw invalidPreset();
  return current + 1;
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
