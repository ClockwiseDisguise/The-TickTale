import type { PlayerContext, PlayerSpeechIntent, PlayerSpeechOpportunity } from './types.js';
import { keys, member, object, text, unique } from './validation.js';

export function prepareSpeech(context: Pick<PlayerContext, 'players' | 'playerId'>, opportunity: PlayerSpeechOpportunity) {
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

export function parseSpeech(answer: unknown, opportunity: PlayerSpeechOpportunity,
  roles: readonly { id: string; name: string; ability?: string; ruleStatus?: 'omitted' | 'missing' | 'full' }[] = [],
  perceivedRole?: string | null): PlayerSpeechIntent {
  const row = object(answer);
  if (row.kind === 'silent') { keys(row, ['kind']); return { kind: 'silent' }; }
  const body = speechText(row.body);
  let followUps: string[] | undefined;
  if (Object.hasOwn(row, 'followUps')) {
    if (!Array.isArray(row.followUps) || row.followUps.length > 2) throw new Error('followUps 必须是至多两项的文本数组');
    followUps = row.followUps.map(speechText);
  }
  if ([body, ...(followUps ?? [])].reduce((total, bubble) => total + [...bubble].length, 0) > 300) {
    throw new Error('整组发言不能超过 300 个码点');
  }
  const batch = { body, ...(followUps === undefined ? {} : { followUps }) };
  // A catalogue name alone cannot support a new affirmative first-person role claim.
  for (const bubble of [body, ...(followUps ?? [])]) {
    const ownWords = bubble.replace(/“[^”]*”|「[^」]*」|"[^"]*"/gu, '');
    for (const match of ownWords.matchAll(/(?:^|[。！!，,；;]\s*)我(?:其实|真的|现在|本来|就|才)?(?:是|跳(?:一个|个)?)([^，,。！？!?；;\s]+?)(?:啊|呀|呢|啦|哦)?(?=$|[，,。！!；;])/gu)) {
      const role = roles.find(role => role.name === match[1]);
      if (role && role.id !== perceivedRole && (!role.ability || role.ruleStatus === 'missing')) throw new Error('自称角色需要本次提供的公开能力卡');
    }
  }
  if (opportunity.kind === 'public' && row.kind === 'public') {
    keys(row, ['kind', 'body', 'followUps']); return { kind: 'public', ...batch };
  }
  if (opportunity.kind !== 'public' && row.kind === 'direct') {
    keys(row, ['kind', 'peerId', 'body', 'followUps']);
    const peerId = member(row.peerId, opportunity.kind === 'reply' ? [opportunity.peerId] : opportunity.peerIds);
    return { kind: 'direct', peerId, ...batch };
  }
  throw new Error('发言频道或收件人不在本次允许范围');
}

function speechText(value: unknown): string {
  const body = text(value, 600);
  if (body !== body.trim() || body !== body.normalize('NFC') || [...body].length > 300 || /[\p{Cc}\p{Cf}\p{Cs}\p{Zl}\p{Zp}]/u.test(body)) {
    throw new Error('每段必须是 1–300 个码点的单行 NFC 可见文本');
  }
  return body;
}

export function speechContract(opportunity: PlayerSpeechOpportunity) {
  const silent = { kind: 'silent' };
  if (opportunity.kind === 'public') return { alternatives: [{ kind: 'public', body: '一条公聊', followUps: [] }, silent] };
  return { alternatives: [{ kind: 'direct', peerId: opportunity.kind === 'reply' ? opportunity.peerId : opportunity.peerIds[0], body: '一条私聊', followUps: [] }, silent],
    peerIds: opportunity.kind === 'reply' ? [opportunity.peerId] : opportunity.peerIds };
}
