import type { MouseEvent, ReactNode } from 'react';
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

function roleReferences(text: string, currentRoleId?: string, onOpenRole?: (roleId: string) => void): ReactNode[] {
  const parts: ReactNode[] = [];
  let end = 0;
  for (const match of text.matchAll(roleNames)) {
    const role = rolesByName.get(match[0])!;
    parts.push(text.slice(end, match.index));
    const alignment = role.category === 'minion' || role.category === 'demon' ? 'evil' : 'good';
    parts.push(role.id === currentRoleId ? match[0]
      : <a
        key={match.index}
        data-role-kind={role.category}
        className={`wiki-role-link wiki-role-link--${alignment}`}
        href={wikiUrl(role)}
        onClick={onOpenRole ? (event: MouseEvent<HTMLAnchorElement>) => {
          if (event.button !== 0 || event.metaKey || event.ctrlKey || event.shiftKey || event.altKey) return;
          event.preventDefault();
          onOpenRole(role.id);
        } : undefined}
      >{match[0]}</a>);
    end = match.index + match[0].length;
  }
  parts.push(text.slice(end));
  return parts;
}

/** Render local role references as ordinary anchors; all source text stays escaped. */
export function WikiText({ text, currentRoleId, onOpenRole }: { text: string; currentRoleId?: string; onOpenRole?: (roleId: string) => void }) {
  return <>{text.split('**').map((part, index) => index % 2 === 1
    ? <strong key={index}>{roleReferences(part, currentRoleId, onOpenRole)}</strong>
    : <span key={index}>{roleReferences(part, currentRoleId, onOpenRole)}</span>)}</>;
}
