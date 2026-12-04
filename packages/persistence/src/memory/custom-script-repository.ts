import type {
  CreateCustomScriptResult, CustomScriptRecord, CustomScriptRepository, CustomScriptSummary,
  ImportCustomScriptResult, RemoveCustomScriptRefResult, UpdateCustomScriptInput, UpdateCustomScriptResult,
} from '@ticktale/accounts';
import type { AccountId } from '@ticktale/core';

const keyOf = (scriptId: string, accountId: AccountId): string => `${scriptId}\u0000${accountId}`;
const clone = (script: CustomScriptRecord): CustomScriptRecord => ({ ...script, roles: [...script.roles] });

/**
 * 单进程内存实现。每个方法在同步段落内完成判重、计数与写入，
 * 因此不需要额外锁；语义与 PostgreSQL 适配器一致。
 */
export function createInMemoryCustomScriptRepository(): CustomScriptRepository {
  const scripts = new Map<string, CustomScriptRecord>();
  const refs = new Map<string, { scriptId: string; accountId: AccountId; createdAt: number }>();

  const countRefs = (scriptId: string): number => {
    let count = 0;
    for (const ref of refs.values()) if (ref.scriptId === scriptId) count += 1;
    return count;
  };
  const countAccountRefs = (accountId: AccountId): number => {
    let count = 0;
    for (const ref of refs.values()) if (ref.accountId === accountId) count += 1;
    return count;
  };
  const summary = (script: CustomScriptRecord): CustomScriptSummary =>
    ({ script: clone(script), refCount: countRefs(script.id) });

  return {
    async listMine(accountId, options) {
      return [...refs.values()]
        .filter((ref) => ref.accountId === accountId)
        .flatMap((ref) => {
          const script = scripts.get(ref.scriptId);
          return script ? [summary(script)] : [];
        })
        .sort((left, right) => right.script.updatedAt - left.script.updatedAt || right.script.id.localeCompare(left.script.id))
        .slice(options.offset, options.offset + options.limit);
    },
    async find(scriptId) {
      const script = scripts.get(scriptId);
      return script && summary(script);
    },
    async create(script, limit): Promise<CreateCustomScriptResult> {
      if (countAccountRefs(script.creatorId) >= limit) return 'limit-reached';
      if (scripts.has(script.id)) throw new Error('custom script already exists');
      scripts.set(script.id, clone(script));
      refs.set(keyOf(script.id, script.creatorId), { scriptId: script.id, accountId: script.creatorId, createdAt: script.createdAt });
      return 'created';
    },
    async importRef(scriptId, accountId, createdAt, limit): Promise<ImportCustomScriptResult> {
      if (!scripts.has(scriptId)) return 'not-found';
      if (refs.has(keyOf(scriptId, accountId))) return 'already-held';
      if (countAccountRefs(accountId) >= limit) return 'limit-reached';
      refs.set(keyOf(scriptId, accountId), { scriptId, accountId, createdAt });
      return 'imported';
    },
    async removeRef(scriptId, accountId): Promise<RemoveCustomScriptRefResult> {
      if (!scripts.has(scriptId)) return 'not-found';
      if (!refs.delete(keyOf(scriptId, accountId))) return 'absent';
      if (countRefs(scriptId) === 0) scripts.delete(scriptId);
      return 'removed';
    },
    async update(input: UpdateCustomScriptInput): Promise<UpdateCustomScriptResult> {
      const script = scripts.get(input.scriptId);
      if (!script) return { status: 'not-found' };
      if (!refs.has(keyOf(input.scriptId, input.accountId))) return { status: 'forbidden' };

      if (countRefs(input.scriptId) === 1) {
        const next: CustomScriptRecord = {
          ...script,
          name: input.name,
          roles: [...input.roles],
          minPlayers: input.minPlayers,
          maxPlayers: input.maxPlayers,
          updatedAt: input.updatedAt,
        };
        scripts.set(input.scriptId, next);
        return { status: 'updated', script: clone(next), refCount: 1 };
      }

      if (scripts.has(input.copyId)) throw new Error('custom script already exists');
      const copy: CustomScriptRecord = {
        id: input.copyId,
        creatorId: input.accountId,
        name: input.name,
        roles: [...input.roles],
        minPlayers: input.minPlayers,
        maxPlayers: input.maxPlayers,
        derivedFromId: input.scriptId,
        createdAt: input.updatedAt,
        updatedAt: input.updatedAt,
      };
      scripts.set(copy.id, copy);
      refs.delete(keyOf(input.scriptId, input.accountId));
      refs.set(keyOf(copy.id, input.accountId), { scriptId: copy.id, accountId: input.accountId, createdAt: input.updatedAt });
      return { status: 'copied', script: clone(copy), refCount: 1 };
    },
    async hasRef(scriptId, accountId) {
      return refs.has(keyOf(scriptId, accountId));
    },
  };
}
