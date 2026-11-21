import type { Role } from '../../shared/roles/catalog';
export { WIKI_ORIGIN, WIKI_TITLE_ALIASES, wikiTitle, wikiUrl as wikiSourceUrl, wikiSectionUrl } from '@ticktale/characters/wiki-reference';

export type WikiTab = 'roles' | 'rules' | 'details';
export type WikiRoleSection = 'rules' | 'play' | 'bluff' | 'counter';
const roleSections: readonly string[] = ['rules', 'play', 'bluff', 'counter'];

export const wikiRoleHash = (roleId: string, section?: WikiRoleSection) => `#wiki/${encodeURIComponent(roleId)}${section ? `?section=${section}` : ''}`;

export const wikiUrl = (role: Pick<Role, 'id' | 'name'>) => wikiRoleHash(role.id);

export const wikiTabHash = (tab: WikiTab) => tab === 'roles' ? '#wiki' : `#wiki/${tab}`;

export function wikiTabFromHash(hash = location.hash): WikiTab | null {
  const match = /^#wiki\/([^?]+)/.exec(hash);
  if (!match?.[1]) return null;
  try {
    const id = decodeURIComponent(match[1]);
    return id === 'rules' || id === 'details' ? id : null;
  } catch { return null; }
}

export function wikiRoleIdFromHash(hash = location.hash): string | null {
  const match = /^#wiki\/([^?]+)/.exec(hash);
  if (!match?.[1]) return null;
  try {
    const id = decodeURIComponent(match[1]);
    return id === 'rules' || id === 'details' ? null : id;
  } catch { return null; }
}

export function wikiRoleSectionFromHash(hash = location.hash): WikiRoleSection | null {
  if (!wikiRoleIdFromHash(hash)) return null;
  const section = new URLSearchParams(hash.split('?')[1] ?? '').get('section');
  return section && roleSections.includes(section) ? section as WikiRoleSection : null;
}
