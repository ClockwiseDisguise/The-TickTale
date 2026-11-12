import type { Role } from '../game/catalog';

export const WIKI_ORIGIN = 'https://clocktower-wiki.gstonegames.com';

/** Catalogue display names differ from the wiki page titles for exactly these ids. */
export const WIKI_TITLE_ALIASES: Record<string, string> = { Eviltwin: '镜像双子', Nodashii: '诺-达鲺' };

export const wikiTitle = (role: Pick<Role, 'id' | 'name'>) => WIKI_TITLE_ALIASES[role.id] ?? role.name;

export const wikiUrl = (role: Pick<Role, 'id' | 'name'>) => `${WIKI_ORIGIN}/index.php?title=${encodeURIComponent(wikiTitle(role))}`;

export const wikiRoleHash = (roleId: string) => `#wiki/${encodeURIComponent(roleId)}`;

export function wikiRoleIdFromHash(hash = location.hash): string | null {
  const match = /^#wiki\/([^?]+)/.exec(hash);
  if (!match?.[1]) return null;
  try { return decodeURIComponent(match[1]); } catch { return null; }
}
