import { useCopy } from '../../shared/i18n';
import type { MouseEvent, ReactNode } from 'react';
import { ROLES, type Role } from '../../shared/roles/catalog';
import { wikiTitle } from '@ticktale/content/wiki-reference';
import { wikiUrl } from './wikiLinks';

const escape = (text: string) => text.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
const indexes = new WeakMap<(text: string) => string, { roles: Map<string, Role>; pattern: RegExp }>();
function roleIndex({ label, english }: ReturnType<typeof useCopy>) {
  const cached = indexes.get(label);
  if (cached) return cached;
  const roles = new Map<string, Role>();
  for (const role of ROLES) {
    roles.set(label(role.name), role);
    if (!english) roles.set(label(wikiTitle(role)), role);
  }
  const names = [...roles.keys()].sort((a, b) => b.length - a.length).map(escape).join('|');
  const pattern = new RegExp(english ? '\\b(?:' + names + ')\\b' : names, 'gu');
  const result = { roles, pattern };
  indexes.set(label, result);
  return result;
}

function roleReferences({ roles: rolesByName, pattern: roleNames }: ReturnType<typeof roleIndex>, text: string, currentRoleId?: string, onOpenRole?: (roleId: string) => void): ReactNode[] {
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
  const copy = useCopy();
  const indexData = roleIndex(copy);
  const body = copy.english ? text : copy.label(text);
  return <>{body.split('**').map((part, index) => index % 2 === 1
    ? <strong key={index}>{roleReferences(indexData, part, currentRoleId, onOpenRole)}</strong>
    : <span key={index}>{roleReferences(indexData, part, currentRoleId, onOpenRole)}</span>)}</>;
}
