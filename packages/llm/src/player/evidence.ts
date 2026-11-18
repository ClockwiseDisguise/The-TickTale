import type { EvidenceItem, PlayerChatMessage, PlayerContext, SeatViewpoint } from './types.js';

export function playerChatId(row: Pick<PlayerChatMessage, 'gameId' | 'senderId' | 'recipientId' | 'seq'>): string {
  const channel = row.recipientId === undefined ? 'public' : [row.senderId, row.recipientId].sort();
  return `chat:${JSON.stringify([row.gameId, channel, row.seq])}`;
}

// Match a complete quoted utterance or clause. Preserve polarity, targets, counts and uncertainty.
function quotationKey(body: string) {
  return body.trim().replace(/^[“「"]|[”」"]$/gu, '').replace(/[。！!，,\s]/gu, '')
    .replace(/^(?:他说|她说)/u, '').replace(/^昨晚我/u, '').replace(/(\d+)号/gu, '$1').replace(/(\d+)他是/gu, '$1是');
}
const attribution = /(?:(?:转述|复述|引用|听(?:到)?)\s*(\d+)\s*号(?:的原话|原话|说过|说)?|(\d+)\s*号(?:的原话|原话|说过|说|所说))\s*[：:，,]?\s*/u;
const selfClaim = /(?:^|[，,。！!\s])我(?:是|跳|退水|收回|撤回)/u;
const commitment = /(?:^|[，,。！!\s])我(?:承诺|保证|会投|要投|不投|支持|反对)/u;
function reportsOtherSpeech(body: string) {
  const markers = /转述|复述|引用|听说|(?:听|据)[^，,。；;！？!?]{1,28}?(?:说|的消息)|告诉我|跟我说|\d+\s*号(?:刚才)?(?:说|的?原话|的说法)/gu;
  for (const match of body.matchAll(markers)) {
    if (!/(?:不是|并非|没有|并未|并不)(?:在)?$/u.test(body.slice(0, match.index))) return true;
  }
  return false;
}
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
    const relay = reportsOtherSpeech(row.body);
    let sources: readonly string[] = [id];
    if (relay) {
      const quoted = attribution.exec(row.body);
      const cited = quoted && originals.get(JSON.stringify([Number(quoted[1] ?? quoted[2]), quotationKey(row.body.slice(quoted.index + quoted[0].length))]));
      sources = cited?.size === 1 ? [...cited] : [];
    } else if (author !== undefined) {
      // A leading role declaration can precede an entire dated reading.
      const reported = row.body.replace(/^我是[^，,。；;]{1,16}[，,](?=昨晚我(?:主动)?(?:验|查|看到|得到|得知))/u, '');
      for (const statement of new Set([row.body, reported])) {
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
    if (row.senderId === input.playerId && !relay) {
      if (selfClaim.test(row.body)) ownClaim = text;
      if (commitment.test(row.body)) promise = text;
    }
  }
  const position = [...new Set([ownClaim, promise, ballot].filter(Boolean))].join('\n');
  return { evidence, ...(position ? { position } : {}) };
}
