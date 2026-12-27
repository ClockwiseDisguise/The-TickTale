import {
  createCustomScriptRequestSchema, customScriptRoleIdSchema, customScriptSchema,
  type CreateCustomScriptRequest, type CustomScriptDto,
} from '@ticktale/protocol';

// 一份剧本一个键。未完成的输入与开局可选的版本分开存放，不随登录状态变化。
const savedPrefix = 'ticktale.workshop.local.v1.';
const draftPrefix = 'ticktale.workshop.draft.v1.';
const unavailable = '浏览器无法保存本机剧本。请检查存储权限和剩余空间，或导出 JSON 备份。';
export type LocalDraft = { id: string; name: string; roles: string[]; minPlayers: string; updatedAt: number };
export function newLocalId() {
  return 'local-' + Array.from(crypto.getRandomValues(new Uint8Array(16)), byte => byte.toString(16).padStart(2, '0')).join('');
}

function read<T>(prefix: string, parse: (raw: unknown, id: string) => T | undefined) {
  const list: T[] = [];
  for (let i = 0; i < localStorage.length; i++) {
    const key = localStorage.key(i);
    if (!key?.startsWith(prefix)) continue;
    const raw = localStorage.getItem(key);
    if (!raw) continue;
    try {
      const item = parse(JSON.parse(raw), key.slice(prefix.length));
      if (item) list.push(item);
    } catch { /* 隔离损坏的条目，不清空其他本机剧本。 */ }
  }
  return list;
}
function newest(a: { updatedAt: number }, b: { updatedAt: number }) { return b.updatedAt - a.updatedAt; }
export function localScripts(): CustomScriptDto[] {
  return read(savedPrefix, (raw, id) => {
    const script = customScriptSchema.parse(raw);
    if (script.id === id && id.startsWith('local-') && !script.derivedFromId && script.refCount === 1) return script;
  }).sort(newest);
}
export function localDrafts(): LocalDraft[] {
  return read(draftPrefix, (raw, id) => {
    const entry = raw as LocalDraft;
    if (entry.id === id && id.startsWith('local-') && typeof entry.name === 'string' &&
      typeof entry.minPlayers === 'string' && Number.isFinite(entry.updatedAt) &&
      Array.isArray(entry.roles) && entry.roles.every(role => customScriptRoleIdSchema.safeParse(role).success)) return entry;
  }).sort(newest);
}
function write(key: string, data?: unknown) {
  try {
    if (data === undefined) localStorage.removeItem(key);
    else localStorage.setItem(key, JSON.stringify(data));
  } catch { throw new Error(unavailable); }
}
export function saveDraft(draft: LocalDraft) { write(draftPrefix + draft.id, draft); }
export function discardDraft(id: string) { write(draftPrefix + id); }

export function saveLocalScript(input: CreateCustomScriptRequest, previous?: CustomScriptDto): CustomScriptDto {
  const now = Date.now();
  const script = customScriptSchema.parse({
    id: previous?.id ?? newLocalId(), ...createCustomScriptRequestSchema.parse(input),
    creatorId: 'local', creatorDisplayName: null, refCount: 1, derivedFromId: null, held: true,
    createdAt: previous?.createdAt ?? now, updatedAt: Math.max(now, (previous?.updatedAt ?? 0) + 1),
  });
  if (previous) {
    const latest = localScripts().find(item => item.id === previous.id);
    if (latest?.updatedAt !== previous.updatedAt) throw new Error('本机剧本已在其他页面更改，请另存为新剧本。');
  }
  write(savedPrefix + script.id, script);
  return script;
}
export function removeLocalScript(id: string) {
  write(savedPrefix + id);
  discardDraft(id);
}
