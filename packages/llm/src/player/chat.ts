import type { PlayerContext, PlayerSpeechIntent, PlayerSpeechOpportunity } from './types.js';
import { keys, member, object, text, unique } from './validation.js';

export function prepareSpeech(context: PlayerContext, opportunity: PlayerSpeechOpportunity) {
  const base = { id: text(opportunity.id, 200), reason: text(opportunity.reason) };
  const peers = context.players.map(player => player.id).filter(id => id !== context.playerId);
  switch (opportunity.kind) {
    case 'public': return { ...base, kind: 'public' as const };
    case 'reply': return { ...base, kind: 'reply' as const, peerId: member(opportunity.peerId, peers) };
    case 'direct': {
      const peerIds = unique(opportunity.peerIds).map(id => member(id, peers));
      if (!peerIds.length) throw new Error('主动私聊需要至少一位可联络成员');
      return { ...base, kind: 'direct' as const, peerIds };
    }
    default: throw new Error('未知发言机会');
  }
}

export function parseSpeech(answer: unknown, opportunity: PlayerSpeechOpportunity): PlayerSpeechIntent {
  const row = object(answer);
  if (row.kind === 'silent') { keys(row, ['kind']); return { kind: 'silent' }; }
  const body = text(row.body, 600);
  if (body !== body.trim() || body !== body.normalize('NFC') || [...body].length > 300 || /[\p{Cc}\p{Cf}\p{Cs}\p{Zl}\p{Zp}]/u.test(body)) {
    throw new Error('正文必须是 1–300 个码点的单行 NFC 可见文本');
  }
  if (opportunity.kind === 'public' && row.kind === 'public') {
    keys(row, ['kind', 'body']); return { kind: 'public', body };
  }
  if (opportunity.kind !== 'public' && row.kind === 'direct') {
    keys(row, ['kind', 'peerId', 'body']);
    const peerId = member(row.peerId, opportunity.kind === 'reply' ? [opportunity.peerId] : opportunity.peerIds);
    return { kind: 'direct', peerId, body };
  }
  throw new Error('发言频道或收件人不在本次允许范围');
}

export function speechContract(opportunity: PlayerSpeechOpportunity) {
  const silent = { kind: 'silent' };
  if (opportunity.kind === 'public') return { alternatives: [{ kind: 'public', body: '一条公聊' }, silent] };
  return { alternatives: [{ kind: 'direct', peerId: opportunity.kind === 'reply' ? opportunity.peerId : opportunity.peerIds[0], body: '一条私聊' }, silent],
    peerIds: opportunity.kind === 'reply' ? [opportunity.peerId] : opportunity.peerIds };
}
