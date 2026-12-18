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
  readonly edition: 'base' | 'experimental';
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
export const canonicalRoleIds: readonly string[] = Object.freeze(allRoleDescriptions.map(({ id }) =>
  engineRoleIdOverrides.get(id) ?? id.toLowerCase(),
));

export { editionRoles } from './edition-roles.js';
export { baseScriptIds, builtInScripts, type BuiltInScript } from './built-in-scripts.js';
export const ROLE_CATALOGUE_VERSION = 'roles-2026-12-18.2';

const byId = new Map(allRoleDescriptions.map(row => [row.id.toLowerCase(), row]));
/** The engine and illustrated catalogue use different casing and hyphenation. */
export const publicRoleDescription = (id: string) => byId.get(id.replaceAll('-', '').toLowerCase());
/** Resolve a registered engine spelling to the catalogue asset key without changing the engine ID. */
export const publicRoleAssetId = (id: string): string => {
  const role = publicRoleDescription(id);
  return role ? engineRoleIdOverrides.get(role.id) ?? role.id.toLowerCase() : id;
};
/** Accepted local rule names; keep the versioned source catalogue unchanged. */
export const publicRoleNameAliases = (id: string): readonly string[] => ({ eviltwin: ['镜像双子'], nodashii: ['诺 - 达鲺'] } as Readonly<Record<string, readonly string[]>>)[id.replaceAll('-', '').toLowerCase()] ?? [];
