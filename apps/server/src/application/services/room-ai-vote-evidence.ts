import type { JournalEntry } from '@ticktale/core';
import { ownPlayerClaimText, playerChatId, type PlayerContext } from '@ticktale/llm';

export interface VoteEvidence {
  readonly id: string;
  readonly sourceKey: string;
  readonly kind: 'withdrawal' | 'witness';
  readonly pending: boolean;
}

const withdrawal = /(?:^|[，,。！!；;]\s*)(?:我(?:现在|先|正式|决定)?(?:退水|撤回|收回)|退水(?:了|(?=$|[，,。！!；;])))/u;
const falseClaimExplanation = /(?:我是|我跳)圣徒[^？?]*(?:刚才|之前)(?:我)?(?:假跳|跳)[^？?]*(?:挡刀|吃夜刀)/u;
const firsthand = /(?:我(?:亲眼|亲耳|亲自|确实)?(?:见到|看到|听见|听到|查到|验到|可以作证)|(?:向|对|跟)我(?:报过|报了|报|说过|说了|亮过|承认过)|我可以旁证)/u;
const testimony = /(?:报过|报了|亮过|圣徒|调查员|退水|收回|撤回|假跳|挡刀|夜刀|恶魔|邪恶|善良|坏人|好人|验到|查到|旁证|作证)/u;
const numberedSeat = /\d+\s*号/u;

export function voteEvidence(input: PlayerContext, nominee: number, journal: readonly JournalEntry[],
  groupByMessage: ReadonlyMap<string, string>, groupPending: (groupId: string) => boolean): readonly VoteEvidence[] {
  const nomineeId = input.players.find(player => player.seat === nominee)?.id;
  const claims = new Map(input.viewpoint?.evidence.filter(item => item.kind === 'claim' && item.sourceIds.includes(item.id)).map(item => [item.id, item]));
  const rows = [
    ...journal.flatMap(entry => {
      if (entry.day !== input.day || entry.audience.kind !== 'public' || entry.event.type !== 'public.claim') return [];
      const claim = entry.event.claim;
      const body = claim.type === 'statement' || claim.type === 'custom' ? claim.text : undefined;
      if (body !== undefined) return [{ id: entry.id, body }];
      return [];
    }),
    ...(input.chat ?? []).filter(row => row.day === input.day && row.phase === 'day').map(row => ({ id: playerChatId(row), body: row.body })),
  ].flatMap(row => {
    const speakerId = claims.get(row.id)?.speakerId;
    if (!speakerId || speakerId === input.playerId) return [];
    return [{ ...row, speakerId, words: ownPlayerClaimText(row.body).trim() }];
  });
  const nomineeClaimsSaint = rows.some(row => row.speakerId === nomineeId && /(?:我是|我跳)圣徒/u.test(row.words));
  const seatMention = new RegExp(`(?:^|[^0-9])${nominee}\\s*号`, 'u');
  const results: VoteEvidence[] = [];
  const seen = new Set<string>(), grouped = new Set<string>();
  for (const row of rows) {
    const assertion = row.words.split(/(?<=[。！？!?；;])/u).filter(part => !/[？?]$/u.test(part)).join('');
    const defends = row.speakerId === nomineeId && (withdrawal.test(assertion) || falseClaimExplanation.test(assertion));
    const corroborates = row.speakerId !== nomineeId && assertion.split(/[，,。！!；;]/u).some(part =>
      firsthand.test(part) && testimony.test(part)
      && (seatMention.test(part) || (nomineeClaimsSaint && !numberedSeat.test(part) && /[他她].*圣徒/u.test(part))));
    if (!defends && !corroborates) continue;
    const content = JSON.stringify([row.speakerId, assertion.replace(/[\p{P}\s]/gu, '')]);
    if (seen.has(content)) continue;
    seen.add(content);
    const group = groupByMessage.get(row.id);
    if (group && grouped.has(group)) continue;
    if (group) grouped.add(group);
    results.push({ id: row.id, sourceKey: content, kind: defends ? 'withdrawal' : 'witness', pending: group !== undefined && groupPending(group) });
  }
  return results;
}
