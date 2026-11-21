import type { EvidenceItem, PlayerChatMessage, PlayerContext, SeatViewpoint } from './types.js';
import { distinctSpeechRoles } from './role-selection.js';
import { roleStatements, reportedPassage, speakerText } from './speech-text.js';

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
  const unnamed = /转述|复述|引用(?![^，,。；;！？!?]{0,6}规则)|听说|(?:听|据)[^，,。；;！？!?]{1,28}?(?:说|表示|的消息)|(?<!我的技能|我的能力)告诉我|跟我说/gu;
  const denied = (match: RegExpExecArray) => /(?:不是|并非|没有|并未|并不)(?:在)?$/u.test(words.slice(0, match.index));
  let first: RegExpExecArray | undefined;
  for (const pattern of [numbered, unnamed]) {
    for (const match of words.matchAll(pattern)) {
      if (denied(match)) continue;
      if (!first || match.index < first.index) first = match;
      break;
    }
  }
  if (!first) return;
  const tail = body.slice(first.index + first[0].length).replace(/^\s*[：:，,]?\s*/u, '');
  const { length, statement } = reportedPassage(tail);
  const seat = first[1] ?? first[2];
  return { at: first.index, end: body.length - tail.length + length,
    key: seat === undefined ? undefined : JSON.stringify([Number(seat), quotationKey(statement)]) };
}
function speechAttribution(body: string) {
  const authored: string[] = [];
  const sourceKeys: (string | undefined)[] = [];
  let tail = body;
  for (let report = reportedSource(tail, speakerText(tail)); report; report = reportedSource(tail, speakerText(tail))) {
    authored.push(tail.slice(0, report.at));
    sourceKeys.push(report.key);
    tail = tail.slice(report.end);
  }
  authored.push(tail);
  return { authored, sourceKeys };
}

/** The speaker's language outside attributed passages and embedded quotations. */
export function ownPlayerClaimText(body: string, roles: readonly { name: string }[] = []) {
  return speechAttribution(body).authored.map(part => speakerText(part, roles)).join('；');
}

/** Undefined means no update, null means the speaker explicitly withdrew their role claim. */
export function ownRoleChange(words: string, roles: readonly { name: string; id: string }[]) {
  let change: string | null | undefined;
  for (const name of roleStatements(words, roles)) {
    if (name === null) change = null;
    else {
      const role = roles.find(row => row.name === name);
      if (role) change = role.id;
    }
  }
  return change;
}

const firstPersonEvidence = /(?:^|[，,。！？!?；;]\s*)我(?:(?:亲自|亲眼|昨晚|昨夜|首夜|当晚|自己|真的|确实|也|实际))*(?:验到|验出|查到|查出|得知|得到|看到|澄清|辩护|退水|收回|撤回)[^，,。！？!?；;]*/gu;
export const disputeStatement = /退水|撤回|收回|调查员|我是|我跳|我查|我验|我昨晚|我亲眼|我得到|我得知|我看到|怀疑|指控|坏人|有恶魔|邪恶|不是恶魔|转述|复述|原话|旁证/u;

/** Build from seat-visible raw events, never from a passed-in derived viewpoint. */
export function buildSeatViewpoint(input: PlayerContext, audience?: string | null): SeatViewpoint {
  const evidence: EvidenceItem[] = [];
  const roles = distinctSpeechRoles(input.scriptRoles ?? [], input.self.role);
  let claimedRoleId: string | undefined;
  let ownClaim: string | undefined, promise: string | undefined, ballot: string | undefined;
  function append(id: string, kind: EvidenceItem['kind'], text: string, speakerId?: string, sourceIds: readonly string[] = [id]) {
    evidence.push({ id, kind, text, sourceIds, ...(speakerId === undefined ? {} : { speakerId }),
      ...(kind === 'claim' ? { interpretation: 'unverified-player-claim' as const } : {}) });
  }
  type Turn = { id: string; body: string; text: string; author?: number; speakerId?: string;
    period: number; chatCount?: number; formal: boolean; recipientId?: string };
  const turns: Turn[] = [];
  const periodOf = (row: Pick<PlayerChatMessage, 'day' | 'phase'>) => row.day * 3 + { setup: 0, day: 1, night: 2 }[row.phase];
  const originals = new Map<string, Set<Turn>>();
  function appendClaim(turn: Turn) {
    const { id, body, text, author, speakerId } = turn;
    const { authored, sourceKeys } = speechAttribution(body);
    const hasReports = sourceKeys.length > 0;
    const roleClaims = authored.filter(part => [...roleStatements(part, roles)].some(name => name !== null));
    const authoredWords = authored.map(part => speakerText(part));
    const ownClauses = hasReports ? authoredWords.flatMap(part => [...part.matchAll(firstPersonEvidence)]
      .map(match => match[0].replace(/^[，,。！？!?；;]\s*/u, ''))) : [];
    const hasOwnSource = !hasReports || ownClauses.length > 0 || roleClaims.length > 0 ||
      authoredWords.some(part => retraction.test(part) || commitment.test(part));
    const sources = hasOwnSource ? [id] : [];
    for (const key of new Set(sourceKeys)) {
      if (!key) continue;
      // Across streams in the same phase, both rows need a known delivery order.
      const matches = [...originals.get(key) ?? []].filter(origin => origin.period < turn.period ||
        origin.formal === turn.formal || (origin.chatCount !== undefined && turn.chatCount !== undefined));
      if (matches.length === 1 && !sources.includes(matches[0]!.id)) sources.push(matches[0]!.id);
    }
    if (hasOwnSource && author !== undefined) {
      // A leading role declaration can precede an entire dated reading.
      const reported = body.replace(/^我是[^，,。；;]{1,16}[，,](?=昨晚我(?:主动)?(?:验|查|看到|得到|得知))/u, '');
      for (const statement of new Set(hasReports ? [...roleClaims, ...ownClauses] : [body, reported])) {
        const normalized = quotationKey(statement);
        if (!normalized) continue;
        const key = JSON.stringify([author, normalized]);
        const matches = originals.get(key) ?? new Set<Turn>();
        matches.add(turn); originals.set(key, matches);
      }
    }
    append(id, 'claim', text, speakerId, sources);
    if (speakerId === input.playerId && hasOwnSource) {
      const roleChange = ownRoleChange(authored.map(part => speakerText(part, roles)).join('；'), roles);
      if (roleChange !== undefined && (audience === undefined || !turn.recipientId || audience === turn.recipientId)) claimedRoleId = roleChange ?? undefined;
      if (roleClaims.length || authoredWords.some(part => retraction.test(part))) ownClaim = text;
      if (authoredWords.some(part => commitment.test(part))) promise = text;
    }
  }
  for (const row of input.information ?? []) {
    if (row.playerId === input.playerId && row.id !== 'own-resources') append(row.id, 'reading', row.text);
  }
  for (const row of input.publicFacts ?? []) {
    if (row.id === 'current-day') continue;
    const speaker = input.players.find(player => player.seat === row.claimantSeat);
    if (row.claimantSeat !== undefined && row.statementBody !== undefined) {
      turns.push({ id: row.id, body: row.statementBody, text: row.text, author: speaker?.seat, speakerId: speaker?.id,
        period: periodOf(row), formal: true, chatCount: row.observedChatCount });
    } else {
      append(row.id, row.claimantSeat === undefined ? 'public-event' : 'claim', row.text, speaker?.id);
      if (row.claimantSeat === input.seat) ownClaim = row.text;
    }
  }
  for (const row of input.actions ?? []) {
    if (row.playerId !== input.playerId) continue;
    append(row.id, 'action', row.text);
    if (row.id.startsWith('vote:')) ballot = row.text;
  }
  const speakers = new Map(input.players.map(row => [row.id, row.seat]));
  const visible = new Map<string, PlayerChatMessage>();
  for (const row of input.chat ?? []) {
    if (row.gameId === input.gameId && (row.recipientId === undefined || row.senderId === input.playerId || row.recipientId === input.playerId))
      visible.set(playerChatId(row), row);
  }
  let chatCount = 0;
  for (const [id, row] of visible) {
    const author = speakers.get(row.senderId);
    const channel = row.recipientId === undefined ? '公聊' : `私聊给${speakers.get(row.recipientId) ?? row.recipientId}号`;
    const text = `${author === undefined ? row.senderId : `${author}号`}（${channel}）：${row.body}`;
    turns.push({ id, body: row.body, text, author, speakerId: row.senderId, period: periodOf(row), formal: false, recipientId: row.recipientId, chatCount: ++chatCount });
  }
  // The host records how many chats this seat had seen when a statement arrived.
  // At an equal count, the chat precedes the formal statement and journal order breaks any remaining tie.
  turns.sort((a, b) => a.period - b.period || (a.chatCount ?? Infinity) - (b.chatCount ?? Infinity) || Number(a.formal) - Number(b.formal));
  turns.forEach(appendClaim);
  const position = [...new Set([ownClaim, promise, ballot].filter(Boolean))].join('\n');
  return { evidence, ...(claimedRoleId === undefined ? {} : { claimedRoleId }), ...(position ? { position } : {}) };
}
