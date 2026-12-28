import rolesIndex from '../knowledge/roles-index.json' with { type: 'json' };
import type { RoleWikiSource } from './knowledge/types.js';

export type Category = 'townsfolk' | 'outsider' | 'minion' | 'demon';
export const roleCategoryNames: Readonly<Record<Category, string>> = {
  townsfolk: '镇民', outsider: '外来者', minion: '爪牙', demon: '恶魔',
};

export interface RoleDescription {
  readonly id: string;
  readonly name: string;
  readonly category: Category;
  readonly text: string;
}

export interface RoleIndexEntry extends RoleDescription {
  readonly edition: 'base' | 'experimental' | 'huadeng-1' | 'huadeng-2' | 'custom';
  readonly englishName?: string;
  readonly source: RoleWikiSource;
}

export const allRoleIndexEntries: readonly RoleIndexEntry[] = rolesIndex as readonly RoleIndexEntry[];

const toDescription = ({ id, name, category, text }: RoleIndexEntry): RoleDescription => ({ id, name, category, text });

export const publicRoleDescriptions: readonly RoleDescription[] = allRoleIndexEntries
  .filter(entry => entry.edition === 'base')
  .map(toDescription);

export const experimentalRoleDescriptions: readonly RoleDescription[] = allRoleIndexEntries
  .filter(entry => entry.edition === 'experimental')
  .map(toDescription);

export const allRoleDescriptions: readonly RoleDescription[] = allRoleIndexEntries.map(toDescription);

const engineRoleIdOverrides = new Map([
  ['Scarletwoman', 'scarlet-woman'],
  ['Nodashii', 'no-dashii'],
  ['Lilmonsta', 'lil-monsta'],
]);
/** 自创来源用于百科展示，与游戏内注册独立。 */
export const customRoleIds: ReadonlySet<string> = new Set(
  allRoleIndexEntries.filter(entry => entry.edition === 'custom').map(entry => entry.id),
);
export const isCustomRole = (id: string): boolean => customRoleIds.has(publicRoleDescription(id)?.id ?? id);
export const canonicalRoleIds: readonly string[] = Object.freeze(allRoleIndexEntries
  .map(({ id }) => engineRoleIdOverrides.get(id) ?? id.toLowerCase()));

export { editionRoles } from './edition-roles.js';
export { baseScriptIds, builtInScripts, type BuiltInScript } from './built-in-scripts.js';
export const ROLE_CATALOGUE_VERSION = 'roles-2026-12-28.2';

/** Keep English script IDs such as mr_misfortune searchable as “Mr. Misfortune”. */
export const normalizeRoleSearch = (value: string) => value.normalize('NFC').toLowerCase().replace(/[\s._·・-]/g, '');
const byId = new Map(allRoleDescriptions.map(row => [normalizeRoleSearch(row.id), row]));
// 华灯剧本可能使用英文名，选人、查阅时仍返回同一个拼音图鉴 ID。
for (const { id, englishName } of allRoleIndexEntries) {
  if (englishName) byId.set(normalizeRoleSearch(englishName), byId.get(normalizeRoleSearch(id))!);
}
export const publicRoleDescription = (id: string) => byId.get(normalizeRoleSearch(id));
/** Resolve a registered engine spelling to the catalogue asset key without changing the engine ID. */
export const publicRoleAssetId = (id: string): string => {
  const role = publicRoleDescription(id);
  return role ? engineRoleIdOverrides.get(role.id) ?? role.id.toLowerCase() : id;
};
/** Accepted local rule names; keep the versioned source catalogue unchanged. */
export const publicRoleNameAliases = (id: string): readonly string[] => ({
  eviltwin: ['镜像双子'], nodashii: ['诺 - 达鲺'], baojunlegacy: ['暴君（旧版）'],
} as Readonly<Record<string, readonly string[]>>)[id.replaceAll('-', '').toLowerCase()] ?? [];
