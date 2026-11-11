import { randomUUID } from 'node:crypto';
import {
  AI_PRESET_ID_PATTERN, MAX_AI_PRESET_NAME_LENGTH, MAX_AI_PRESETS,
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
}

export interface AiPresetUpdateInput {
  readonly name?: string;
  readonly baseUrl?: string;
}

export interface AiPresetServiceDeps {
  readonly repository: AiPresetRepository;
  readonly now: () => number;
  readonly presetId?: () => string;
}

export interface AiPresetService {
  /** 管理端列表，包含已归档与已失效条目。 */
  list(): Promise<readonly AiPreset[]>;
  /** 账号配置页可选的条目；已归档或已失效预设不再出现在这里。 */
  listAvailable(): Promise<readonly AiPreset[]>;
  create(input: AiPresetInput): Promise<AiPreset>;
  /**
   * 归档或失效条目也可修改；修改不会清除标记。地址变更会递增修订号，
   * 既有账号条目保留但在读取时清理旧 key，避免把它发送到新地址。
   */
  update(id: string, input: AiPresetUpdateInput): Promise<AiPreset>;
  /**
   * 凭据清理入口：不改地址，仅递增修订号，让所有引用该预设的账号条目
   * 在下次读取时清空旧 key；预设本身保持可选用。
   */
  cleanup(id: string): Promise<AiPreset>;
  /** 删除采用归档语义：既有账号配置继续可解析，但不能再被新配置选中。 */
  archive(id: string): Promise<AiPreset>;
  /**
   * 强制失效：预设自动归档，既有账号配置立即不可解析，
   * 需要账号重新选择预设并填写 key；标记不可由更新清除，重复失效幂等。
   */
  invalidate(id: string): Promise<AiPreset>;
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
      const record: AiPresetRecord = {
        id,
        name: normalizePresetName(input.name),
        baseUrl: normalizeBaseUrl(input.baseUrl),
        revision: 1,
        createdAt: now,
        updatedAt: now,
        archivedAt: null,
        invalidatedAt: null,
      };
      await deps.repository.insert(record);
      return record;
    },

    async update(id, input) {
      if (input.name === undefined && input.baseUrl === undefined) throw invalidPreset();
      const current = await requirePreset(id);
      // 归档或失效后仍允许修正名称与地址，但标记原样保留，避免条目借修改重新回到账号可选列表或恢复可用。
      const baseUrl = input.baseUrl === undefined ? current.baseUrl : normalizeBaseUrl(input.baseUrl);
      const record: AiPresetRecord = {
        ...current,
        name: input.name === undefined ? current.name : normalizePresetName(input.name),
        baseUrl,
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

    async archive(id) {
      const current = await requirePreset(id);
      if (current.archivedAt !== null) return current;
      const now = deps.now();
      const record: AiPresetRecord = { ...current, archivedAt: now, updatedAt: now };
      await deps.repository.update(record);
      return record;
    },

    async invalidate(id) {
      const current = await requirePreset(id);
      if (current.invalidatedAt !== null) return current;
      const now = deps.now();
      const record: AiPresetRecord = {
        ...current,
        archivedAt: current.archivedAt ?? now,
        invalidatedAt: now,
        updatedAt: now,
      };
      await deps.repository.update(record);
      return record;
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
