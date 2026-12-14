import type { ReactNode } from 'react';
import { ROLES, type Role } from '../../shared/roles/catalog';
import { wikiTitle } from '@ticktale/content/wiki-reference';
import { wikiUrl } from './wikiLinks';

const rolesByName = new Map<string, Role>();
for (const role of ROLES) {
  rolesByName.set(role.name, role);
  rolesByName.set(wikiTitle(role), role);
}
const escape = (text: string) => text.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
const roleNames = new RegExp([...rolesByName.keys()].sort((a, b) => b.length - a.length).map(escape).join('|'), 'gu');

function roleReferences(text: string, currentRoleId?: string): ReactNode[] {
  const parts: ReactNode[] = [];
  let end = 0;
  for (const match of text.matchAll(roleNames)) {
    const role = rolesByName.get(match[0])!;
    parts.push(text.slice(end, match.index));
    const alignment = role.category === 'minion' || role.category === 'demon' ? 'evil' : 'good';
    parts.push(role.id === currentRoleId ? match[0]
      : <a key={match.index} data-role-kind={role.category} className={`wiki-role-link wiki-role-link--${alignment}`} href={wikiUrl(role)}>{match[0]}</a>);
    end = match.index + match[0].length;
  }
  parts.push(text.slice(end));
  return parts;
}

/** Render local role references as ordinary anchors; all source text stays escaped. */
export function WikiText({ text, currentRoleId }: { text: string; currentRoleId?: string }) {
  return <>{text.split('**').map((part, index) => index % 2 === 1
    ? <strong key={index}>{roleReferences(part, currentRoleId)}</strong>
    : <span key={index}>{roleReferences(part, currentRoleId)}</span>)}</>;
}
