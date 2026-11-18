import { publicRoleDescription } from './public-role-descriptions.js';

export { ROLE_WIKI_DETAILS, type RoleWikiBlock, type RoleWikiDetail } from './role-wiki-details.js';

export const WIKI_ORIGIN = 'https://clocktower-wiki.gstonegames.com';

/** Catalogue display names differ from the Wiki page titles for exactly these IDs. */
export const WIKI_TITLE_ALIASES: Readonly<Record<string, string>> = { Eviltwin: '镜像双子', Nodashii: '诺-达鲺' };

type WikiRole = { readonly id: string; readonly name: string };

export function wikiTitle(role: WikiRole): string {
  const canonicalId = publicRoleDescription(role.id)?.id;
  return (canonicalId && WIKI_TITLE_ALIASES[canonicalId]) ?? role.name;
}

export const wikiUrl = (role: WikiRole) => `${WIKI_ORIGIN}/index.php?title=${encodeURIComponent(wikiTitle(role))}`;

export const wikiSectionUrl = (role: WikiRole, anchor: string) => `${wikiUrl(role)}#${encodeURIComponent(anchor)}`;
