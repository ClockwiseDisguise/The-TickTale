import type { EvidenceItem, PlayerChatMessage, PlayerContext, SeatViewpoint } from './types.js';
import { claimedRoleNames, reportedPassage, speakerText } from './speech-text.js';

export function playerChatId(row: Pick<PlayerChatMessage, 'gameId' | 'senderId' | 'recipientId' | 'seq'>): string {
  const channel = row.recipientId === undefined ? 'public' : [row.senderId, row.recipientId].sort();
  return `chat:${JSON.stringify([row.gameId, channel, row.seq])}`;
}

// Match a complete quoted utterance or clause. Preserve polarity, targets, counts and uncertainty.
function quotationKey(body: string) {
  return body.trim().replace(/^[“「"]|[”」"]$/gu, '').replace(/[。！!，,\s]/gu, '')
    .replace(/^(?:他说|她说)/u, '').replace(/^昨晚我/u, '').replace(/(\d+)号/gu, '$1').replace(/(\d+)他是/gu, '$1是');
}
const retraction = /(?:^|[，,。！？!?\s])我(?:退水|收回|撤回)/u;
const commitment = /(?:^|[，,。！!\s])我(?:承诺|保证|会投|要投|不投|支持|反对)/u;
function reportedSource(body: string, words: string) {
  // Match an attributed seat and its speech verb together, including ordinary unquoted reports.
  const numbered = /(?:(?:转述|复述|引用|听(?:到)?|据)\s*(\d+)\s*号(?:刚才|之前)?(?:的?原话|说过|所说|说|表示)?|(\d+)\s*号(?:刚才|之前)?(?:的?原话|说过|所说|说|表示|的说法))/gu;
  const unnamed = /转述|复述|引用(?![^，,。；;！？!?]{0,6}规则)|听说|(?:听|据)[^，,。；;！？!?]{1,28}?(?:说|表示|的消息)|告诉我|跟我说/gu;
  const denied = (match: RegExpExecArray) => /(?:不是|并非|没有|并未|并不)(?:在)?$/u.test(words.slice(0, match.index));
  for (const pattern of [numbered, unnamed]) {
    for (const match of words.matchAll(pattern)) {
      if (denied(match)) continue;
      const tail = body.slice(match.index + match[0].length).replace(/^\s*[：:，,]?\s*/u, '');
      const { length, statement } = reportedPassage(tail);
      const seat = match[1] ?? match[2];
      return { at: match.index, end: body.length - tail.length + length,
        key: seat === undefined ? undefined : JSON.stringify([Number(seat), quotationKey(statement)]) };
    }
  }
}
function authoredParts(body: string, report: ReturnType<typeof reportedSource>) {
  return report ? [body.slice(0, report.at), body.slice(report.end)] : [body];
}

/** The speaker's language outside attributed passages and embedded quotations. */
export function ownPlayerClaimText(body: string) {
  return authoredParts(body, reportedSource(body, speakerText(body))).map(part => speakerText(part)).join('；');
}

const firstPersonEvidence = /(?:^|[，,。！？!?；;]\s*)我(?:(?:亲自|亲眼|昨晚|昨夜|首夜|当晚|自己|真的|确实|也|实际))*(?:验到|验出|查到|查出|得知|得到|看到|澄清|辩护|退水|收回|撤回)[^，,。！？!?；;]*/gu;
export const disputeStatement = /退水|撤回|收回|调查员|我是|我跳|我查|我验|我昨晚|我亲眼|我得到|我得知|我看到|怀疑|指控|坏人|有恶魔|邪恶|不是恶魔|转述|复述|原话|旁证/u;

/** Build from seat-visible raw events, never from a passed-in derived viewpoint. */
export function buildSeatViewpoint(input: PlayerContext): SeatViewpoint {
  const evidence: EvidenceItem[] = [];
  let ownClaim: string | undefined, promise: string | undefined, ballot: string | undefined;
  function append(id: string, kind: EvidenceItem['kind'], text: string, speakerId?: string, sourceIds: readonly string[] = [id]) {
    evidence.push({ id, kind, text, sourceIds, ...(speakerId === undefined ? {} : { speakerId }),
      ...(kind === 'claim' ? { interpretation: 'unverified-player-claim' as const } : {}) });
  }
  for (const row of input.information ?? []) {
    if (row.playerId === input.playerId && row.id !== 'own-resources') append(row.id, 'reading', row.text);
  }
  for (const row of input.publicFacts ?? []) {
    if (row.id === 'current-day') continue;
    const speaker = input.players.find(player => player.seat === row.claimantSeat);
    append(row.id, row.claimantSeat === undefined ? 'public-event' : 'claim', row.text, speaker?.id);
    if (row.claimantSeat === input.seat) ownClaim = row.text;
  }
  for (const row of input.actions ?? []) {
    if (row.playerId !== input.playerId) continue;
    append(row.id, 'action', row.text);
    if (row.id.startsWith('vote:')) ballot = row.text;
  }
  const speakers = new Map(input.players.map(row => [row.id, row.seat]));
  const originals = new Map<string, Set<string>>();
  const visible = new Map<string, PlayerChatMessage>();
  for (const row of input.chat ?? []) {
    if (row.gameId === input.gameId && (row.recipientId === undefined || row.senderId === input.playerId || row.recipientId === input.playerId))
      visible.set(playerChatId(row), row);
  }
  for (const [id, row] of visible) {
    const author = speakers.get(row.senderId);
    const words = speakerText(row.body);
    const report = reportedSource(row.body, words);
    const authored = authoredParts(row.body, report);
    const roleClaims = authored.filter(part => claimedRoleNames(part, input.scriptRoles ?? []).length > 0);
    const authoredWords = report ? authored.map(part => speakerText(part)) : [words];
    const ownClauses = report ? authoredWords.flatMap(part => [...part.matchAll(firstPersonEvidence)]
      .map(match => match[0].replace(/^[，,。！？!?；;]\s*/u, ''))) : [];
    const hasOwnSource = !report || ownClauses.length > 0 || roleClaims.length > 0;
    const sources = hasOwnSource ? [id] : [];
    const cited = report?.key ? originals.get(report.key) : undefined;
    if (cited?.size === 1) sources.push(...cited);
    if (hasOwnSource && author !== undefined) {
      // A leading role declaration can precede an entire dated reading.
      const reported = row.body.replace(/^我是[^，,。；;]{1,16}[，,](?=昨晚我(?:主动)?(?:验|查|看到|得到|得知))/u, '');
      for (const statement of new Set(report ? [...roleClaims, ...ownClauses] : [row.body, reported])) {
        const body = quotationKey(statement);
        if (!body) continue;
        const key = JSON.stringify([author, body]);
        const ids = originals.get(key) ?? new Set<string>();
        ids.add(id); originals.set(key, ids);
      }
    }
    const channel = row.recipientId === undefined ? '公聊' : `私聊给${speakers.get(row.recipientId) ?? row.recipientId}号`;
    const text = `${author === undefined ? row.senderId : `${author}号`}（${channel}）：${row.body}`;
    append(id, 'claim', text, row.senderId, sources);
    if (row.senderId === input.playerId && hasOwnSource) {
      if (roleClaims.length || authoredWords.some(part => retraction.test(part))) ownClaim = text;
      if (authoredWords.some(part => commitment.test(part))) promise = text;
    }
  }
  const position = [...new Set([ownClaim, promise, ballot].filter(Boolean))].join('\n');
  return { evidence, ...(position ? { position } : {}) };
}
