import { buildSeatViewpoint, disputeStatement, playerChatId } from './evidence.js';
import { hasPublicAbility, planSpeechRoles } from './role-selection.js';
import { audienceForClaims, disclosedForSpeech, fitSpeechStyle } from './disclosure.js';
import { fitRoleAdvice } from './role-advice.js';
import type { PlayerRoleAdvice, PlayerRulePacket } from './types.js';
import type { EvidenceItem, PlayerChatMessage, PlayerContext, PlayerFact, PlayerObservation, PlayerTask } from './types.js';

type AuthorizedContext = PlayerContext & {
  scriptRoles: NonNullable<PlayerContext['scriptRoles']>;
  publicFacts: PlayerFact[];
  information: PlayerObservation[];
  actions: PlayerObservation[];
  chat: (PlayerChatMessage & { interpretation: string })[];
};

export class PlayerContextBudgetError extends Error {
  constructor() { super('必要玩家信息超出上下文预算'); }
}

interface RoleCard { id: string; name: string; ruleStatus: 'full' | 'base' | 'omitted' | 'missing'; ability?: string; rulePacket?: PlayerRulePacket }
export function prepareTaskKnowledge(input: AuthorizedContext, task: PlayerTask) {
  const currentAudience = input.speechContractVersion === 2 && 'reason' in task ? audienceForClaims(task) : undefined;
  const memory = buildSeatViewpoint(input, currentAudience);
  let askedRole: string | undefined;
  if (input.speechContractVersion === 2 && 'reason' in task) {
    const peer = task.kind === 'reply' ? task.peerId : undefined;
    const last = input.chat.findLast(row => row.day === input.day && row.phase === input.phase &&
      (task.kind === 'public' ? !row.recipientId && (task.sourceSeq === undefined || row.seq === task.sourceSeq) : !!peer && row.senderId === peer && row.recipientId === input.playerId));
    if (last && last.senderId !== input.playerId && /[?？]|请.{0,8}(?:说|解释|核对)/u.test(last.body))
      askedRole = input.scriptRoles.find(role => last.body.includes(role.name) && hasPublicAbility(role))?.id;
  }
  return { memory, askedRole, speech: 'reason' in task ? planSpeechRoles(input, memory.claimedRoleId) : undefined };
}

function requiredCards(input: AuthorizedContext, task: PlayerTask, speechRoles: readonly string[]): RoleCard[] {
  const candidates = new Set(task.kind === 'chooseRole' ? task.candidates : speechRoles);
  const taskText = ['prompt' in task ? task.prompt : task.reason, ...(task.kind === 'ability' ? task.options.map(row => row.description) : [])].join('\n');
  return input.scriptRoles.map(role => {
    const { id, name, ability } = role;
    if (!hasPublicAbility(role)) return { id, name, ruleStatus: 'missing' };
    if (id === input.self.role || candidates.has(id) || taskText.includes(name) || taskText.includes(id)) return { id, name, ruleStatus: 'full', ability };
    return { id, name, ruleStatus: 'omitted' };
  });
}

function clip(value: string, limit: number) {
  if (value.length <= limit) return value;
  const end = /[\uD800-\uDBFF]/u.test(value[limit - 2] ?? '') ? limit - 2 : limit - 1;
  return value.slice(0, end) + '…';
}

function fitText(text: string, displayLimit: number, jsonRoom: number) {
  let value = clip(text, Math.min(displayLimit, jsonRoom));
  while (JSON.stringify(value).length - 2 > jsonRoom) {
    if (value.length <= 1) return '…';
    value = clip(value, Math.floor(value.length / 2));
  }
  return value;
}

/** Core state and rules are mandatory. Fill the remaining JSON budget from source-anchored rows. */
export function projectTaskContext(input: AuthorizedContext, task: PlayerTask, maxChars: number,
  knowledge = prepareTaskKnowledge(input, task), advice: readonly PlayerRoleAdvice[] = [], forcedRoleId?: string,
  rules?: ReadonlyMap<string, PlayerRulePacket | undefined>) {
  const { memory, speech } = knowledge;
  const required: string[] = [];
  if (speech && memory.claimedRoleId) required.push(memory.claimedRoleId);
  if (forcedRoleId) required.push(forcedRoleId);
  if (knowledge.askedRole) required.push(knowledge.askedRole);
  const viewpoint: { evidence: EvidenceItem[]; position?: string; claimedRoleId?: string } = { evidence: [],
    ...(speech && memory.claimedRoleId ? { claimedRoleId: memory.claimedRoleId } : {}) };
  const { speechContractVersion, strategy, speechStyle, disclosedToAudience: _marks, ...seat } = input;
  const disclosures = speechContractVersion === 2 && 'reason' in task ? disclosedForSpeech(input, task) : undefined;
  const result = { ...seat,
    ...(disclosures ? { strategy: strategy ?? { considerRoleId: null }, disclosedToAudience: [] as typeof disclosures } : {}),
    speechStyle: undefined as string | undefined, scriptRoles: requiredCards(input, task, required), viewpoint,
    coverCandidateIds: undefined as string[] | undefined,
    roleAdvice: undefined as ReturnType<typeof fitRoleAdvice> | undefined,
    information: [] as PlayerObservation[], publicFacts: [] as PlayerFact[], actions: [] as PlayerObservation[],
    chat: [] as (AuthorizedContext['chat'][number] & { sourceIds: readonly string[] })[], historyTruncated: false };
  let available = maxChars - JSON.stringify(task).length - JSON.stringify(result).length;
  if (available < 0) throw new PlayerContextBudgetError();
  let truncated = false;
  if (disclosures?.length && result.disclosedToAudience) {
    // Pin the latest complete account of each kind for each eligible audience.
    const latest = new Map<string, number>();
    disclosures.forEach((row, index) => latest.set(JSON.stringify([row.peerId, row.kind]), index));
    const selected = new Set(latest.values());
    const cost = (index: number) => JSON.stringify(disclosures[index]).length + 1;
    for (const index of selected) available -= cost(index);
    available++; // The first item occupies no comma.
    if (available < 0) throw new PlayerContextBudgetError();
    let extra = Math.floor(available / 3);
    for (let index = disclosures.length - 1; index >= 0; index--) {
      if (selected.has(index)) continue;
      const size = cost(index);
      if (size > extra) { truncated = true; continue; }
      selected.add(index); extra -= size; available -= size;
    }
    result.disclosedToAudience.push(...disclosures.filter((_row, index) => selected.has(index)));
  }
  function includeRole(index: number, reserve = 0) {
    const card = result.scriptRoles[index]!;
    if (card.ruleStatus !== 'omitted') return;
    const full = { ...card, ruleStatus: 'full' as const, ability: input.scriptRoles[index]!.ability };
    const cost = JSON.stringify(full).length - JSON.stringify(card).length;
    if (cost + reserve > available) return;
    result.scriptRoles[index] = full;
    available -= cost;
  }
  for (const id of speech?.coverCandidateIds ?? []) {
    const index = result.scriptRoles.findIndex(role => role.id === id);
    const labelCost = result.coverCandidateIds ? JSON.stringify(id).length + 1 : JSON.stringify({ coverCandidateIds: [id] }).length - 1;
    if (labelCost > available) continue;
    includeRole(index, labelCost);
    if (result.scriptRoles[index]!.ruleStatus === 'full') {
      (result.coverCandidateIds ??= []).push(id);
      available -= labelCost;
    }
  }
  function includeMentionedRoles(text: string) {
    result.scriptRoles.forEach((role, index) => { if (text.includes(role.name)) includeRole(index); });
  }
  function add<T>(section: T[], row: T) {
    const cost = JSON.stringify(row).length + (section.length ? 1 : 0);
    if (cost > available) return false;
    section.push(row); available -= cost;
    return true;
  }
  function addText<K extends 'text' | 'body', T extends Record<K, string>>(section: T[], row: T, limit: number, key: K) {
    const overhead = JSON.stringify({ ...row, [key]: '' }).length + (section.length ? 1 : 0);
    if (available - overhead < 1) return false;
    const value = fitText(row[key], limit, available - overhead);
    if (!add(section, { ...row, [key]: value })) return false;
    truncated ||= value !== row[key];
    return true;
  }
  const claims = memory.evidence.filter(row => row.kind === 'claim' && (disputeStatement.test(row.text) || row.sourceIds[0] !== row.id));
  const isNominee = (item: EvidenceItem) => task.kind === 'vote' && item.speakerId !== undefined
    && input.players.some(player => player.id === item.speakerId && player.seat === task.nominee);
  const dispute = claims.filter(row => row.sourceIds[0] === row.id);
  const nomineeMention = task.kind === 'vote' ? new RegExp(`(?:^|[^0-9])${task.nominee}号`, 'u') : undefined;
  const accused = nomineeMention ? dispute.filter(row => isNominee(row) || nomineeMention.test(row.text)) : dispute;
  const defense = [...memory.evidence].reverse().find(row => row.kind === 'claim' && row.sourceIds[0] === row.id
    && (task.kind !== 'vote' || isNominee(row)) && /退水|撤回|辩护|澄清|收回/u.test(row.text));
  const priorAccusations = new Map<string, EvidenceItem[]>();
  const counterpart = new Map<string, string>();
  const withdrawals: EvidenceItem[] = [];
  for (const item of accused) {
    if (!nomineeMention?.test(item.text) || !item.speakerId || isNominee(item)) continue;
    if (/收回|撤回|撤销/u.test(item.text)) {
      const prior = priorAccusations.get(item.speakerId);
      if (!prior?.length) continue;
      for (const accusation of prior) counterpart.set(accusation.id, item.id);
      counterpart.set(item.id, prior[0]!.id);
      withdrawals.push(item);
      priorAccusations.delete(item.speakerId);
    } else if (/指控|怀疑|坏人|邪恶|恶魔/u.test(item.text)) {
      const prior = priorAccusations.get(item.speakerId) ?? [];
      prior.push(item);
      priorAccusations.set(item.speakerId, prior);
    }
  }
  const pinned = [accused[0], defense, ...withdrawals, dispute[0], dispute.at(-1)].filter((item): item is EvidenceItem => item !== undefined);
  const index = new Map(memory.evidence.map(row => [row.id, row]));
  const retained = new Set<string>();
  function retain(item: EvidenceItem, required = false) {
    if (retained.has(item.id)) return;
    // Plan the complete set before spending its budget: an accusation travels with its withdrawal and a relay with its originals.
    const batch = new Map([[item.id, item]]);
    for (const row of batch.values()) {
      for (const id of [...row.sourceIds, counterpart.get(row.id)]) {
        if (id === undefined || retained.has(id) || batch.has(id)) continue;
        const linked = index.get(id);
        if (!linked) throw new Error('证据缺少可见来源');
        batch.set(id, linked);
      }
    }
    if (required) {
      for (const row of batch.values()) {
        if (!add(viewpoint.evidence, row)) throw new PlayerContextBudgetError();
        retained.add(row.id);
      }
      return;
    }
    let overhead = viewpoint.evidence.length ? 0 : -1;
    for (const row of batch.values()) overhead += JSON.stringify({ ...row, text: '' }).length + 1;
    const share = Math.floor((available - overhead) / batch.size);
    if (share < 1) return;
    for (const row of batch.values()) {
      const text = fitText(row.text, 750, share);
      add(viewpoint.evidence, { ...row, text });
      retained.add(row.id);
      truncated ||= text !== row.text;
    }
  }
  for (const id of task.kind === 'vote' ? task.focusEvidenceIds ?? [] : []) {
    const item = index.get(id);
    if (item?.kind !== 'claim') throw new Error('缺少本席可见的投票复核证词');
    retain(item, true);
  }
  if (task.kind === 'public' && task.sourceSeq !== undefined) {
    const source = input.chat.find(row => !row.recipientId && row.seq === task.sourceSeq);
    const item = source && index.get(playerChatId(source));
    if (item) retain(item, true);
  }
  if (memory.position) {
    const parts = memory.position.split('\n');
    const limit = Math.floor(Math.min(500, available - 20) / parts.length);
    if (limit > 0) {
      const position = parts.map(part => clip(part, limit)).join('\n');
      const cost = JSON.stringify({ position }).length - 1;
      if (cost <= available) { viewpoint.position = position; available -= cost; }
    }
    truncated ||= viewpoint.position !== memory.position;
  }
  for (const row of input.information.filter(row => row.id === 'own-resources'))
    if (!addText(result.information, row, 1000, 'text')) truncated = true;
  for (const row of input.publicFacts.filter(row => row.id === 'current-day'))
    if (!addText(result.publicFacts, row, 1400, 'text')) truncated = true;
  for (const item of pinned) retain(item);
  if (defense && retained.has(defense.id)) includeMentionedRoles(defense.text);
  for (const item of viewpoint.evidence) includeMentionedRoles(item.text);
  if (rules) {
    for (const [id, packet] of rules) {
      const card = result.scriptRoles.find(r => r.id === id && r.ruleStatus === 'full');
      if (!card || !packet) continue;
      const extra = JSON.stringify({rulePacket:packet}).length - 1;
      if (extra > available) continue;
      card.rulePacket = packet;
      available -= extra;
    }
  }
  if (speech && advice.length) {
    const compact = fitRoleAdvice(advice.filter(row => result.scriptRoles.some(card => card.id === row.roleId && card.ruleStatus === 'full')), available);
    if (compact.length) {
      result.roleAdvice = compact;
      available -= JSON.stringify({ roleAdvice: compact }).length - 1;
    }
  }
  for (const [source, target] of [[input.information, result.information], [input.actions, result.actions],
    [input.publicFacts, result.publicFacts]] as const) {
    const selected = new Set(target.map(row => row.id));
    for (const row of [...source].reverse()) {
      if (selected.has(row.id)) continue;
      if (counterpart.has(row.id) && !retained.has(row.id)) { truncated = true; continue; }
      const { statementBody, observedChatCount: _observedChatCount, ...fact } = row;
      const item = statementBody === undefined ? undefined : index.get(row.id);
      if (item) {
        for (const id of item.sourceIds) if (id !== item.id) retain(index.get(id)!);
        if (item.sourceIds.some(id => id !== item.id && !retained.has(id))) { truncated = true; continue; }
      }
      const projected = item ? { ...fact, sourceIds: item.sourceIds } : fact;
      if (!addText(target as PlayerFact[], projected, 1000, 'text')) { truncated = true; break; }
      if (row.claimantSeat !== undefined) includeMentionedRoles(target.at(-1)!.text);
    }
    target.reverse();
  }
  // Reserve room for recent conversational context when there are many substantive claims.
  const conversationReserve = Math.floor(available / 2);
  for (const item of [...claims].reverse()) {
    if (available < conversationReserve) break;
    retain(item);
    if (retained.has(item.id)) includeMentionedRoles(item.text);
  }
  for (let i = input.chat.length - 1; i >= 0; i--) {
    const row = input.chat[i]!, id = playerChatId(row), item = index.get(id)!;
    if (counterpart.has(id) && !retained.has(id)) { truncated = true; continue; }
    const cited = item.sourceIds.filter(source => source !== id);
    for (const original of cited) if (!retained.has(original)) retain(index.get(original)!);
    if (cited.some(original => !retained.has(original))) { truncated = true; continue; }
    if (!addText(result.chat, { ...row, sourceIds: item.sourceIds }, 600, 'body')) { truncated = true; break; }
    includeMentionedRoles(result.chat.at(-1)!.body);
  }
  result.chat.reverse();
  // Formal rows already have source IDs in their native sections. Index those that still fit.
  for (const item of memory.evidence) {
    if (!item.id.startsWith('chat:') && available > 0) retain(item);
  }
  if (speech && speechStyle) result.speechStyle = fitSpeechStyle(speechStyle, available);
  result.historyTruncated = truncated;
  if (rules) {
    for (const card of result.scriptRoles) if (card.ruleStatus === 'full' && !card.rulePacket) card.ruleStatus = 'base';
  }
  return result;
}
