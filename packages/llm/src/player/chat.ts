import type { PlayerContext, PlayerSpeechIntent, PlayerSpeechOpportunity } from './types.js';
import { keys, member, object, text, unique } from './validation.js';
import { roleStatements } from './speech-text.js';
import { ownPlayerClaimText, ownRoleChange } from './evidence.js';
import { reportsSpecificReading, validateSkillReport, type SpeechRoleCard } from './role-mechanics.js';

export class MissingSpeechCardError extends Error {
  constructor(readonly roleId: string, reason = '自称角色的公开能力卡此前未装入，请依据补充的能力核对声明') { super(reason); }
}

export function prepareSpeech(context: Pick<PlayerContext, 'gameId' | 'players' | 'playerId' | 'chat'>, opportunity: PlayerSpeechOpportunity) {
  const base = { id: text(opportunity.id, 200), reason: text(opportunity.reason) };
  const peers = context.players.map(player => player.id).filter(id => id !== context.playerId);
  switch (opportunity.kind) {
    case 'public': {
      const seq = opportunity.sourceSeq;
      if (seq !== undefined && !context.chat?.some(row => row.gameId === context.gameId && !row.recipientId && row.seq === seq))
        throw new Error('提问来源已离开本席可见公聊');
      return { ...base, kind: 'public' as const, ...(seq !== undefined && { sourceSeq: seq }) };
    }
    case 'reply': {
      const peer = opportunity.peerId;
      const inbound = peer !== context.playerId && context.chat?.some(row =>
        row.gameId === context.gameId && row.senderId === peer && row.recipientId === context.playerId);
      return { ...base, kind: 'reply' as const, peerId: inbound ? text(peer, 200) : member(peer, peers) };
    }
    case 'direct': {
      const peerIds = unique(opportunity.peerIds).map(id => member(id, peers));
      if (!peerIds.length) throw new Error('主动私聊需要至少一位可联络成员');
      return { ...base, kind: 'direct' as const, peerIds };
    }
    default: throw new Error('未知发言机会');
  }
}

export function parseSpeech(answer: unknown, opportunity: PlayerSpeechOpportunity,
  roles: readonly SpeechRoleCard[] = [], perceivedRole?: string | null, claimedRoleId?: string, playerNames: readonly string[] = []): PlayerSpeechIntent {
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
  let intent: PlayerSpeechIntent;
  if (opportunity.kind === 'public' && row.kind === 'public') {
    keys(row, ['kind', 'body', 'followUps']);
    intent = { kind: 'public', ...batch };
  } else if (opportunity.kind !== 'public' && row.kind === 'direct') {
    keys(row, ['kind', 'peerId', 'body', 'followUps']);
    const peerId = member(row.peerId, opportunity.kind === 'reply' ? [opportunity.peerId] : opportunity.peerIds);
    intent = { kind: 'direct', peerId, ...batch };
  } else throw new Error('发言频道或收件人不在本次允许范围');

  const bubbles = [body, ...(followUps ?? [])].map(bubble => ownPlayerClaimText(bubble, roles));
  for (const words of bubbles) {
    for (const name of roleStatements(words, roles)) {
      const role = roles.find(card => card.name === name);
      if (role?.ruleStatus === 'omitted') throw new MissingSpeechCardError(role.id);
      if (role && role.id !== perceivedRole && (!role.ability || role.ruleStatus === 'missing')) throw new Error('自称角色需要本次提供的公开能力卡');
    }
  }
  const changes = bubbles.map(words => ownRoleChange(words, roles));
  let activeRole: string | null | undefined = claimedRoleId ?? changes.find(id => id !== undefined);
  for (const [index, words] of bubbles.entries()) {
    if (changes[index] !== undefined) activeRole = changes[index];
    const role = roles.find(card => card.id === activeRole);
    const readingRole = role ?? roles.find(card => card.id === perceivedRole);
    if (readingRole?.ruleStatus === 'base' && reportsSpecificReading(words)) throw new MissingSpeechCardError(readingRole.id);
    if (readingRole?.ruleStatus === 'missing' && reportsSpecificReading(words)) throw new Error('所报角色缺少可核对的机制资料，请暂缓具体读数');
    if (role) {
      try { validateSkillReport(words, role, roles, playerNames); }
      catch (error) {
        if (role.ruleStatus === 'base' && error instanceof Error) throw new MissingSpeechCardError(role.id, error.message);
        throw error;
      }
    }
  }
  return intent;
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
