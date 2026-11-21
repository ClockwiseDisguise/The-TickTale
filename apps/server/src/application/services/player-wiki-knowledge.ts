import { publicRoleDescription } from '@ticktale/characters/reference';
import { KNOWLEDGE_VERSION, selectBrief } from '@ticktale/characters/knowledge/brief';
import { wikiSectionUrl, wikiTitle } from '@ticktale/characters/wiki-reference';
import type { AbortSignalLike } from '@ticktale/llm/client';
import type { PlayerRulePacket } from '@ticktale/llm';

export type RoleAdviceKind = 'play' | 'bluff';
export interface WikiAdviceQuery { readonly roleId: string; readonly kind: RoleAdviceKind }
export interface WikiRoleAdvice extends WikiAdviceQuery {
  readonly format?: 'assertion-packages';
  readonly paragraphs: readonly string[];
  readonly paragraphRefs?: readonly string[];
  readonly source?: { readonly url: string; readonly revisionId: number };
  readonly knowledgeVersion?: string;
}
interface Options { now?: () => number; version?: string }
interface Call { signal: AbortSignalLike; deadlineAt: number }

export interface PlayerWikiKnowledge {
  load(queries: readonly WikiAdviceQuery[], call: Call): Promise<readonly WikiRoleAdvice[]>;
  rules?(roleId: string): PlayerRulePacket | undefined;
  dispose(): void;
}
export function createPlayerWikiKnowledge({ now = Date.now, version = KNOWLEDGE_VERSION }: Options = {}): PlayerWikiKnowledge {
  let disposed = false;
  async function load(queries: readonly WikiAdviceQuery[], {signal, deadlineAt}: Call): Promise<readonly WikiRoleAdvice[]> {
    if (disposed || signal.aborted || now() >= deadlineAt) return [];
    const rows: WikiRoleAdvice[] = [];
    const seen = new Set<string>();
    for (const query of queries) {
      if (seen.size >= 4) break;
      if (typeof query?.roleId !== 'string' || (query.kind !== 'play' && query.kind !== 'bluff')) continue;
      const role = publicRoleDescription(query.roleId);
      if (!role) continue;
      const key = role.id + '.' + query.kind;
      if (seen.has(key)) continue;
      seen.add(key);
      const { packets } = selectBrief(version, role.id, query.kind, [], 600);
      if (!packets[0]) continue;
      const anchor = query.kind === 'play' ? '提示与技巧' : '伪装成' + wikiTitle(role);
      rows.push({ ...query, format: 'assertion-packages', paragraphs: packets.map(p => p.text),
        paragraphRefs: packets.flatMap(p => p.paragraphRefs), knowledgeVersion: version,
        source: { url: wikiSectionUrl(role, anchor, packets[0].sourceRevision), revisionId: packets[0].sourceRevision } });
    }
    return rows;
  }
  function rules(roleId: string): PlayerRulePacket | undefined {
    if (disposed) return;
    const packet = selectBrief(version, roleId, 'rules', [], 600).packets[0];
    if (packet) return {id:packet.id, version, sourceRevision:packet.sourceRevision, text:packet.text};
  }
  return { load, rules, dispose() { disposed = true; } };
}
