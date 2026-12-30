import { randomUUID } from 'node:crypto';
import type { AccountId, RoleId } from '@ticktale/core';
import { AccountError } from './errors.js';
import type {
  AccountRepository, CustomScriptRecord, CustomScriptRepository, CustomScriptSummary, ScriptPreferencesRecord,
} from './ports.js';

/** 单账号最多持有的剧本引用数（创建与导入都计入）；写时复制净引用数不变。 */
export const MAX_CUSTOM_SCRIPTS = 50;
export const MAX_CUSTOM_SCRIPT_NAME_CODE_POINTS = 64;
export const MAX_CUSTOM_SCRIPT_ROLES = 100;
export const CUSTOM_SCRIPT_MIN_PLAYERS = 5;
export const CUSTOM_SCRIPT_MAX_PLAYERS = 15;

const ROLE_ID_PATTERN = /^[A-Za-z0-9_-]{1,64}$/;
/** 与房间 normalizeScript 的可见字符规则一致，避免保存成功却在选剧本时被拒。 */
const UNSAFE_TEXT = /[\p{Cc}\p{Cf}\p{Cs}\p{Zl}\p{Zp}]/u;

export interface CustomScriptCreateInput {
  readonly name: string;
  readonly roles: readonly string[];
  readonly minPlayers: number;
  readonly maxPlayers: number;
}

export type CustomScriptEditInput = Partial<CustomScriptCreateInput>;

export interface CustomScriptListInput {
  readonly offset?: number;
  readonly limit?: number;
}

/** 对外投影；held 表示当前账号是否持有引用，持有即可编辑、删除与房间选用。 */
export interface CustomScriptView {
  readonly origin?: CustomScriptRecord['origin'];
  readonly publication?: CustomScriptSummary['publication'];
  readonly id: string;
  readonly name: string;
  readonly roles: readonly RoleId[];
  readonly minPlayers: number;
  readonly maxPlayers: number;
  readonly creatorId: AccountId;
  readonly creatorDisplayName: string | null;
  readonly refCount: number;
  readonly derivedFromId: string | null;
  readonly createdAt: number;
  readonly updatedAt: number;
  readonly held: boolean;
}

export interface CustomScriptListPage {
  readonly items: readonly CustomScriptView[];
}

export interface CustomScriptServiceDeps {
  readonly repository: CustomScriptRepository;
  readonly accounts: AccountRepository;
  readonly now: () => number;
  readonly scriptId?: () => string;
}

export interface CustomScriptService {
  getPreferences(accountId: AccountId, baseIds: readonly string[]): Promise<ScriptPreferencesRecord>;
  savePreferences(
    accountId: AccountId, preferences: ScriptPreferencesRecord, builtInIds: ReadonlySet<string>, previous?: ScriptPreferencesRecord,
  ): Promise<ScriptPreferencesRecord>;
  /** 当前账号持有引用的剧本，按更新时间倒序。 */
  listMine(accountId: AccountId, input?: CustomScriptListInput): Promise<CustomScriptListPage>;
  /** 任意登录账号可按 id 查看，不要求持有引用。 */
  get(accountId: AccountId, scriptId: string): Promise<CustomScriptView>;
  create(accountId: AccountId, input: CustomScriptCreateInput): Promise<CustomScriptView>;
  /** 引用量为 1 时就地修改；大于 1 时写时复制。 */
  update(accountId: AccountId, scriptId: string, input: CustomScriptEditInput): Promise<CustomScriptView>;
  importRef(accountId: AccountId, scriptId: string): Promise<{ readonly script: CustomScriptView; readonly imported: boolean }>;
  /** 只移除自己的引用；没有引用时幂等。 */
  removeRef(accountId: AccountId, scriptId: string): Promise<void>;
}

/**
 * 保存路径只做结构约束：名称（去首尾空白后 1–64 个可见字符）、角色 id 形状、
 * 角色去重、5–15 人数。配比是否可达、角色是否仍注册均不检查，由编辑器提示与
 * 开局校验处理。
 */
export function createCustomScriptService(deps: CustomScriptServiceDeps): CustomScriptService {
  const newId = deps.scriptId ?? (() => randomUUID());

  async function decorate(rows: readonly CustomScriptSummary[], held: boolean | ReadonlySet<string>): Promise<CustomScriptView[]> {
    const creatorIds = [...new Set(rows.map(row => row.script.creatorId))];
    const creators = creatorIds.length > 0 ? await deps.accounts.findMany(creatorIds) : [];
    const names = new Map(creators.map(account => [account.id, account.displayName]));
    return rows.map(({ script, refCount, publication }) => ({
      ...(script.origin && { origin: script.origin }),
      ...(publication && { publication }),
      id: script.id,
      name: script.name,
      roles: script.roles,
      minPlayers: script.minPlayers,
      maxPlayers: script.maxPlayers,
      creatorId: script.creatorId,
      creatorDisplayName: names.get(script.creatorId) ?? null,
      refCount,
      derivedFromId: script.derivedFromId,
      createdAt: script.createdAt,
      updatedAt: script.updatedAt,
      held: typeof held === 'boolean' ? held : held.has(script.id),
    }));
  }

  async function viewOf(summary: CustomScriptSummary, accountId: AccountId): Promise<CustomScriptView> {
    const held = await deps.repository.hasRef(summary.script.id, accountId);
    return (await decorate([summary], held))[0]!;
  }

  return {
    async getPreferences(accountId, baseIds) {
      return await deps.repository.getPreferences(accountId) ?? { favorites: [...baseIds], pinned: [...baseIds] };
    },

    async savePreferences(accountId, input, builtInIds, previous) {
      const favorites = [...input.favorites];
      const pinned = [...input.pinned];
      const ids = new Set(favorites);
      if (ids.size !== favorites.length || pinned.length > 6 || new Set(pinned).size !== pinned.length
        || !pinned.every(id => ids.has(id))) throw invalidScript();
      const status = await deps.repository.savePreferences(accountId, { favorites, pinned }, builtInIds, previous);
      if (status === 'conflict') throw new AccountError('version-conflict', 'script preferences changed');
      if (status === 'forbidden') throw new AccountError('script-forbidden', 'not holding this script');
      return { favorites, pinned };
    },

    async listMine(accountId, input = {}) {
      const offset = input.offset ?? 0;
      const limit = input.limit ?? 20;
      if (!Number.isSafeInteger(offset) || offset < 0
        || !Number.isSafeInteger(limit) || limit < 1 || limit > MAX_CUSTOM_SCRIPTS) {
        throw new AccountError('invalid-request', 'invalid script list range');
      }
      const rows = await deps.repository.listMine(accountId, { offset, limit });
      return { items: await decorate(rows, true) };
    },

    async get(accountId, scriptId) {
      const summary = await deps.repository.find(scriptId);
      if (!summary) throw scriptNotFound();
      return viewOf(summary, accountId);
    },

    async create(accountId, input) {
      const content = normalizeContent(input);
      const now = deps.now();
      const record: CustomScriptRecord = {
        id: newId(),
        creatorId: accountId,
        name: content.name,
        roles: content.roles,
        minPlayers: content.minPlayers,
        maxPlayers: content.maxPlayers,
        derivedFromId: null,
        createdAt: now,
        updatedAt: now,
      };
      const status = await deps.repository.create(record, MAX_CUSTOM_SCRIPTS);
      if (status === 'limit-reached') throw scriptLimitReached();
      return (await decorate([{ script: record, refCount: 1 }], true))[0]!;
    },

    async update(accountId, scriptId, input) {
      if (Object.values(input).every(field => field === undefined)) throw invalidScript();
      const current = await deps.repository.find(scriptId);
      if (!current) throw scriptNotFound();
      // 权限先于结构校验：未持有引用时统一报 forbidden，不因请求体细节改变错误码。
      if (!(await deps.repository.hasRef(scriptId, accountId))) {
        throw new AccountError('script-forbidden', 'not holding this script');
      }
      // PATCH 允许部分字段；合并后统一复检，避免在旧内容上绕过结构约束。
      const content = normalizeContent({
        name: input.name ?? current.script.name,
        roles: input.roles ?? current.script.roles,
        minPlayers: input.minPlayers ?? current.script.minPlayers,
        maxPlayers: input.maxPlayers ?? current.script.maxPlayers,
      });
      const result = await deps.repository.update({
        scriptId,
        accountId,
        ...content,
        updatedAt: deps.now(),
        copyId: newId(),
      });
      if (result.status === 'not-found') throw scriptNotFound();
      if (result.status === 'forbidden') throw new AccountError('script-forbidden', 'not holding this script');
      return (await decorate([{ script: result.script, refCount: result.refCount }], true))[0]!;
    },

    async importRef(accountId, scriptId) {
      const status = await deps.repository.importRef(scriptId, accountId, deps.now(), MAX_CUSTOM_SCRIPTS);
      if (status === 'not-found') throw scriptNotFound();
      if (status === 'limit-reached') throw scriptLimitReached();
      const summary = await deps.repository.find(scriptId);
      // 导入成功与查询之间剧本可能被最后一个引用者删除；按已删除处理。
      if (!summary) throw scriptNotFound();
      return { script: (await decorate([summary], true))[0]!, imported: status === 'imported' };
    },

    async removeRef(accountId, scriptId) {
      const status = await deps.repository.removeRef(scriptId, accountId);
      if (status === 'not-found') throw scriptNotFound();
    },
  };
}

function normalizeContent(input: CustomScriptCreateInput): {
  readonly name: string;
  readonly roles: readonly RoleId[];
  readonly minPlayers: number;
  readonly maxPlayers: number;
} {
  const name = input.name.trim();
  const nameLength = [...name].length;
  if (nameLength < 1 || nameLength > MAX_CUSTOM_SCRIPT_NAME_CODE_POINTS || UNSAFE_TEXT.test(name)) throw invalidScript();

  const { roles, minPlayers, maxPlayers } = input;
  if (roles.length < 1 || roles.length > MAX_CUSTOM_SCRIPT_ROLES) throw invalidScript();
  if (!roles.every(role => ROLE_ID_PATTERN.test(role))) throw invalidScript();
  if (new Set(roles).size !== roles.length) throw invalidScript();

  if (!Number.isInteger(minPlayers) || !Number.isInteger(maxPlayers)
    || minPlayers < CUSTOM_SCRIPT_MIN_PLAYERS || maxPlayers > CUSTOM_SCRIPT_MAX_PLAYERS
    || minPlayers > maxPlayers) throw invalidScript();

  return { name, roles: [...roles], minPlayers, maxPlayers };
}

function invalidScript(): AccountError {
  return new AccountError('invalid-script', 'script is invalid');
}

function scriptNotFound(): AccountError {
  return new AccountError('script-not-found', 'script not found');
}

function scriptLimitReached(): AccountError {
  return new AccountError('script-limit-reached', 'script reference limit reached');
}
