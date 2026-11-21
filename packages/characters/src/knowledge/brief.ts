import { publicRoleDescription } from '../public-role-descriptions.js';
import manifest from './manifest.json' with { type: 'json' };
import published from './brief/packets.json' with { type: 'json' };
import edition from './brief/edition.json' with { type: 'json' };
import type { AssertionPacket, Purpose, ReviewedPacket } from './types.js';

export const KNOWLEDGE_VERSION = edition.version;
export type { AssertionPacket, Purpose };
export interface BriefSelection {
  version: string; roleId: string; purpose: Purpose; packets: AssertionPacket[];
  omitted?: 'missing' | 'unreviewed' | 'budget' | 'version';
}
const publishedRoles: Readonly<Record<string, { revisionId: number; sections: Partial<Record<Purpose,string>> }>> = manifest.roles;
const rows = published as ReviewedPacket[];

/** Budget is the number of UTF-16 code units available for packet text. The caller also budgets the final envelope. */
export function selectBrief(version: string, id: string, purpose: Purpose, publicTags: readonly string[], budget: number): BriefSelection {
  const role = publicRoleDescription(id);
  const result: BriefSelection = { version, roleId: role?.id ?? id, purpose, packets: [] };
  if (version !== KNOWLEDGE_VERSION) return { ...result, omitted: 'version' };
  if (!role) return { ...result, omitted: 'missing' };
  const matches = rows.filter(row => row.roleId === role.id && row.purpose === purpose && row.tags.every(tag => publicTags.includes(tag)));
  if (!matches.length) return { ...result, omitted: purpose === 'rules' || publishedRoles[role.id]?.sections[purpose] ? 'unreviewed' : 'missing' };
  const reviewed = matches.filter(row => row.review === 'source-checked' && row.sourceRevision === publishedRoles[role.id]?.revisionId);
  if (!reviewed.length) return { ...result, omitted: 'unreviewed' };
  let left = Number.isFinite(budget) ? Math.floor(budget) : 0;
  for (const { id, text, paragraphRefs, sourceRevision } of reviewed) {
    if (text.length > left) { result.omitted = 'budget'; continue; }
    left -= text.length;
    result.packets.push({ id, text, paragraphRefs: [...paragraphRefs], sourceRevision });
  }
  return result;
}
