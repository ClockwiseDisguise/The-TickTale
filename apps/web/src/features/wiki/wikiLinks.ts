import type { Role } from '../../shared/roles/catalog';

export type WikiTab = 'roles' | 'scripts' | 'rules' | 'details' | 'guide';
export type WikiRoleSection = 'overview' | 'examples' | 'rules' | 'play' | 'bluff' | 'counter';
const roleSections: readonly string[] = ['overview', 'examples', 'rules', 'play', 'bluff', 'counter'];

export const wikiRoleHash = (roleId: string, section?: WikiRoleSection) => `#wiki/${encodeURIComponent(roleId)}${section ? `?section=${section}` : ''}`;

export const wikiUrl = (role: Pick<Role, 'id' | 'name'>) => wikiRoleHash(role.id);

export const wikiTabHash = (tab: WikiTab) => tab === 'roles' ? '#wiki' : `#wiki/${tab}`;

export const wikiScriptHash = (id: string) => `#wiki/scripts/${encodeURIComponent(id)}`;

export function wikiScriptIdFromHash(hash = location.hash): string | null {
  const id = /^#wiki\/scripts\/([^/?]+)(?:\?|$)/.exec(hash)?.[1];
  if (!id) return null;
  try { return decodeURIComponent(id); } catch { return null; }
}

export function wikiTabFromHash(hash = location.hash): WikiTab | null {
  if (/^#wiki\/scripts(?:[/?]|$)/.test(hash)) return 'scripts';
  const match = /^#wiki\/([^?]+)/.exec(hash);
  if (!match?.[1]) return null;
  try {
    const id = decodeURIComponent(match[1]);
    return id === 'rules' || id === 'details' || id === 'guide' ? id : null;
  } catch { return null; }
}

export function wikiRoleIdFromHash(hash = location.hash): string | null {
  if (wikiTabFromHash(hash)) return null;
  const match = /^#wiki\/([^?]+)/.exec(hash);
  if (!match?.[1]) return null;
  try { return decodeURIComponent(match[1]); } catch { return null; }
}

export function wikiRoleSectionFromHash(hash = location.hash): WikiRoleSection | null {
  if (!wikiRoleIdFromHash(hash)) return null;
  const section = new URLSearchParams(hash.split('?')[1] ?? '').get('section');
  return section && roleSections.includes(section) ? section as WikiRoleSection : null;
}
