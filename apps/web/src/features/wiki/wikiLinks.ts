import type { Role } from '../../shared/roles/catalog';

export const WIKI_ORIGIN = 'https://clocktower-wiki.gstonegames.com';

/** Catalogue display names differ from the wiki page titles for exactly these ids. */
export const WIKI_TITLE_ALIASES: Record<string, string> = { Eviltwin: '镜像双子', Nodashii: '诺-达鲺' };

export const wikiTitle = (role: Pick<Role, 'id' | 'name'>) => WIKI_TITLE_ALIASES[role.id] ?? role.name;

export const wikiSourceUrl = (role: Pick<Role, 'id' | 'name'>) => `${WIKI_ORIGIN}/index.php?title=${encodeURIComponent(wikiTitle(role))}`;

export type WikiTab = 'roles' | 'rules' | 'details';
export type WikiRoleSection = 'rules' | 'play' | 'bluff' | 'counter';
const roleSections: readonly string[] = ['rules', 'play', 'bluff', 'counter'];

export const wikiSectionUrl = (role: Pick<Role, 'id' | 'name'>, anchor: string) => `${wikiSourceUrl(role)}#${encodeURIComponent(anchor)}`;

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
