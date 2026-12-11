import { AccountError } from '../errors.js';
import type { AdmissionPlugin } from './ports.js';

export interface AdmissionRegistry {
  get(pluginId: string): AdmissionPlugin | undefined;
  list(): readonly AdmissionPlugin[];
}

/** 与 protocol 的 admissionPluginDescriptorSchema 保持一致；宿主白名单解析复用同一份。 */
export const ADMISSION_PLUGIN_ID_PATTERN = /^[a-z0-9][a-z0-9-]{1,63}$/;

/** 字段名与链接参数名既是前端渲染键也是请求体键，边界与 protocol 的 zod 约束逐条对齐。 */
const FIELD_NAME_PATTERN = /^[A-Za-z][A-Za-z0-9_-]{0,63}$/;
const LINK_PARAM_PATTERN = /^[A-Za-z][A-Za-z0-9_-]{0,63}$/;
const MAX_TITLE_LENGTH = 64;
const MAX_VERSION_LENGTH = 64;
const MAX_FIELDS = 8;
const MAX_FIELD_TEXT_LENGTH = 64;
const MAX_HINT_LENGTH = 256;
const MAX_FIELD_VALUE_LENGTH = 256;
const MAX_PLUGINS = 64;

function invalidConfiguration(message: string): AccountError {
  return new AccountError('invalid-configuration', message);
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

/**
 * 静态注册表：宿主只按接口消费。构造时把 id 格式/唯一性、版本、字段名与
 * linkParam 的跨字段问题一并暴露在组合根，而不是等到第一次注册请求。
 * 描述边界与 protocol 的 admissionPluginDescriptorSchema 逐条对齐，版本长度与插件数量对齐后台列表的
 * admissionPluginStatusSchema 与 adminAdmissionPluginListResponseSchema：任一越界都会让对应接口在
 * schema.parse 处抛 500，必须在装配期就失败。
 */
export function createAdmissionRegistry(plugins: readonly AdmissionPlugin[]): AdmissionRegistry {
  if (plugins.length > MAX_PLUGINS) {
    throw invalidConfiguration(`at most ${MAX_PLUGINS} admission plugins can be registered`);
  }
  const byId = new Map<string, AdmissionPlugin>();
  for (const plugin of plugins) {
    const descriptor: unknown = plugin.descriptor;
    if (!isRecord(descriptor)) throw invalidConfiguration('admission plugin descriptor must be an object');
    const { id, version, title, fields, linkParam } = descriptor;
    if (typeof id !== 'string' || !ADMISSION_PLUGIN_ID_PATTERN.test(id)) {
      throw invalidConfiguration(`invalid admission plugin id: ${String(id)}`);
    }
    if (byId.has(id)) {
      throw invalidConfiguration(`duplicate admission plugin id: ${id}`);
    }
    if (typeof version !== 'string' || version.trim().length === 0) {
      throw invalidConfiguration(`admission plugin ${id} requires a non-empty version`);
    }
    if (version.length > MAX_VERSION_LENGTH) {
      throw invalidConfiguration(`admission plugin ${id} version must be at most ${MAX_VERSION_LENGTH} characters`);
    }
    if (typeof title !== 'string' || title.length < 1 || title.length > MAX_TITLE_LENGTH) {
      throw invalidConfiguration(`admission plugin ${id} title must be 1-${MAX_TITLE_LENGTH} characters`);
    }
    if (!Array.isArray(fields) || fields.length > MAX_FIELDS) {
      throw invalidConfiguration(`admission plugin ${id} declares at most ${MAX_FIELDS} fields`);
    }
    const fieldNames = new Set<string>();
    for (const candidate of fields as readonly unknown[]) {
      const name = validateField(id, candidate);
      if (fieldNames.has(name)) {
        throw invalidConfiguration(`admission plugin ${id} declares duplicate field ${name}`);
      }
      fieldNames.add(name);
    }
    if (linkParam !== undefined) {
      if (!isRecord(linkParam) || typeof linkParam.param !== 'string' || !LINK_PARAM_PATTERN.test(linkParam.param)) {
        throw invalidConfiguration(`admission plugin ${id} linkParam param must match ${LINK_PARAM_PATTERN.source}`);
      }
      if (typeof linkParam.field !== 'string' || !fieldNames.has(linkParam.field)) {
        throw invalidConfiguration(`admission plugin ${id} linkParam references unknown field ${String(linkParam.field)}`);
      }
    }
    byId.set(id, plugin);
  }
  return {
    get: (pluginId) => byId.get(pluginId),
    list: () => [...byId.values()],
  };
}

/** 返回已校验的字段名，供重名与 linkParam 的跨字段检查复用。 */
function validateField(pluginId: string, candidate: unknown): string {
  if (!isRecord(candidate)) {
    throw invalidConfiguration(`admission plugin ${pluginId} declares a field that is not an object`);
  }
  const { name, label, hint, required, maxLength, inputMode } = candidate;
  if (typeof name !== 'string' || !FIELD_NAME_PATTERN.test(name)) {
    throw invalidConfiguration(`admission plugin ${pluginId} field name must match ${FIELD_NAME_PATTERN.source}`);
  }
  if (typeof label !== 'string' || label.length < 1 || label.length > MAX_FIELD_TEXT_LENGTH) {
    throw invalidConfiguration(`admission plugin ${pluginId} field ${name} label must be 1-${MAX_FIELD_TEXT_LENGTH} characters`);
  }
  if (hint !== undefined && (typeof hint !== 'string' || hint.length < 1 || hint.length > MAX_HINT_LENGTH)) {
    throw invalidConfiguration(`admission plugin ${pluginId} field ${name} hint must be 1-${MAX_HINT_LENGTH} characters`);
  }
  if (typeof required !== 'boolean') {
    throw invalidConfiguration(`admission plugin ${pluginId} field ${name} requires a boolean required flag`);
  }
  if (typeof maxLength !== 'number' || !Number.isInteger(maxLength) || maxLength < 1 || maxLength > MAX_FIELD_VALUE_LENGTH) {
    throw invalidConfiguration(`admission plugin ${pluginId} field ${name} maxLength must be an integer in 1-${MAX_FIELD_VALUE_LENGTH}`);
  }
  if (inputMode !== undefined && inputMode !== 'text' && inputMode !== 'numeric') {
    throw invalidConfiguration(`admission plugin ${pluginId} field ${name} inputMode must be text or numeric`);
  }
  return name;
}
