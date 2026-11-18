import { buildSeatViewpoint, disputeStatement } from './evidence.js';
import type { EvidenceItem, PlayerChatMessage, PlayerContext, PlayerFact, PlayerObservation, PlayerTask } from './types.js';

type AuthorizedContext = PlayerContext & {
  scriptRoles: NonNullable<PlayerContext['scriptRoles']>;
  publicFacts: PlayerFact[];
  information: PlayerObservation[];
  actions: PlayerObservation[];
  chat: (PlayerChatMessage & { interpretation: string })[];
};

function roleCards(input: AuthorizedContext, task: PlayerTask) {
  const candidates = new Set(task.kind === 'chooseRole' ? task.candidates : []);
  const taskText = 'prompt' in task ? task.prompt : task.reason;
  const terms = [taskText,
    ...(task.kind === 'ability' ? task.options.map(row => row.description) : []),
    ...input.chat.map(row => row.body), ...input.publicFacts.filter(row => row.claimantSeat !== undefined).map(row => row.text)].join('\n');
  // Select one initial cover from the public script, independent of assignments and private information.
  const cover = 'reason' in task
    ? input.scriptRoles.find(row => row.id !== input.self.role && /^(镇民|外来者)。/u.test(row.ability)) : undefined;
  return input.scriptRoles.map(row => row.id === input.self.role || row === cover || candidates.has(row.id) || terms.includes(row.name)
    || taskText.includes(row.id) ? row : { id: row.id, name: row.name });
}

function clip(value: string, limit: number) {
  if (value.length <= limit) return value;
  const end = /[\uD800-\uDBFF]/u.test(value[limit - 2] ?? '') ? limit - 2 : limit - 1;
  return value.slice(0, end) + '…';
}

/** Core state and rules are mandatory. Fill the remaining JSON budget from source-anchored rows. */
export function projectTaskContext(input: AuthorizedContext, task: PlayerTask, maxChars: number) {
  const memory = buildSeatViewpoint(input);
  const viewpoint = { evidence: [] as EvidenceItem[], ...(memory.position ? { position: clip(memory.position, 500) } : {}) };
  const result = { ...input, scriptRoles: roleCards(input, task), viewpoint,
    information: [] as PlayerObservation[], publicFacts: [] as PlayerFact[], actions: [] as PlayerObservation[],
    chat: [] as AuthorizedContext['chat'], historyTruncated: false };
  let available = maxChars - JSON.stringify(task).length - JSON.stringify(result).length;
  if (available < 0) throw new Error('必要玩家信息超出上下文预算');
  let truncated = viewpoint.position !== memory.position;
  function add<T>(section: T[], row: T) {
    const cost = JSON.stringify(row).length + (section.length ? 1 : 0);
    if (cost > available) return false;
    section.push(row); available -= cost;
    return true;
  }
  function addText<T extends { readonly text: string }>(section: T[], row: T, limit: number) {
    const overhead = JSON.stringify({ ...row, text: '' }).length + (section.length ? 1 : 0);
    const size = Math.min(limit, available - overhead);
    if (size < 1) return false;
    let value = clip(row.text, size);
    // JSON escaping may consume more than one character per displayed character.
    while (!add(section, { ...row, text: value })) {
      if (value.length <= 1) return false;
      value = clip(value, Math.floor(value.length / 2));
    }
    truncated ||= value !== row.text;
    return true;
  }
  for (const row of input.information.filter(row => row.id === 'own-resources'))
    if (!addText(result.information, row, 1000)) truncated = true;
  for (const row of input.publicFacts.filter(row => row.id === 'current-day'))
    if (!addText(result.publicFacts, row, 1400)) truncated = true;

  const claims = memory.evidence.filter(row => row.kind === 'claim' && disputeStatement.test(row.text));
  const isNominee = (item: EvidenceItem) => task.kind === 'vote' && item.speakerId !== undefined
    && input.players.some(player => player.id === item.speakerId && player.seat === task.nominee);
  const dispute = claims.filter(row => row.sourceIds[0] === row.id);
  const accused = task.kind === 'vote' ? dispute.filter(row => isNominee(row) || new RegExp(`(?:^|[^0-9])${task.nominee}号`, 'u').test(row.text)) : dispute;
  const defense = [...accused].reverse().find(row => /退水|撤回|辩护|澄清|收回/u.test(row.text));
  const pinned = [accused[0], defense, dispute[0], dispute.at(-1)].filter((item): item is EvidenceItem => item !== undefined);
  const index = new Map(memory.evidence.map(row => [row.id, row]));
  const retained = new Set<string>();
  function retain(item: EvidenceItem) {
    if (retained.has(item.id)) return;
    for (const id of item.sourceIds) {
      if (id === item.id || retained.has(id)) continue;
      const original = index.get(id);
      if (original) retain(original);
      if (!retained.has(id)) return;
    }
    if (addText(viewpoint.evidence, item, 750)) retained.add(item.id);
  }
  pinned.forEach(retain);
  for (const [source, target] of [[input.information, result.information], [input.actions, result.actions],
    [input.publicFacts, result.publicFacts]] as const) {
    const selected = new Set(target.map(row => row.id));
    for (const row of [...source].reverse()) {
      if (selected.has(row.id)) continue;
      if (!addText(target as PlayerFact[], row, 1000)) { truncated = true; break; }
    }
    target.reverse();
  }
  // Reserve room for recent conversational context when there are many substantive claims.
  const conversationReserve = Math.floor(available / 2);
  for (const item of [...claims].reverse()) {
    if (available < conversationReserve) break;
    retain(item);
  }
  for (let i = input.chat.length - 1; i >= 0; i--) {
    if (!add(result.chat, input.chat[i]!)) { truncated = true; break; }
  }
  result.chat.reverse();
  // Formal rows already have source IDs in their native sections. Index those that still fit.
  for (const item of memory.evidence) {
    if (!item.speakerId && available > 0) retain(item);
  }
  result.historyTruncated = truncated;
  return result;
}
