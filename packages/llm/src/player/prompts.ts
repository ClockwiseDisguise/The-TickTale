import type { PersonaCard } from '@ticktale/content/personas';
import type { CardSnapshot } from '@ticktale/content/role-strategies';
import { baseSetupComposition } from '@ticktale/core';
import { buildActionCandidateHints } from './candidate-hints.js';
import { buildTurnContract } from './contract.js';
import { DecisionCandidateError } from './decision.js';
import { extractOwnStatements, groupPlayerHistory, promptSpeaker, splitPlayerLog } from './history.js';
import type { PlayerActionTask, PlayerAlignment, PlayerContext, PlayerTask, PublicRoleCard } from './types.js';

export interface PlayerPromptText {
  readonly protocolVersion: string;
  readonly contentVersion: string;
  readonly digest: string;
  readonly shared: Readonly<{
    common: string;
    repair: string;
    alignments: Readonly<Record<PlayerAlignment | 'unknown', string>>;
  }>;
  readonly speech: Readonly<{ output: string; guide: string }>;
  readonly action: Readonly<{
    output: string;
    commonRules: string;
    tasks: Readonly<Record<PlayerActionTask['kind'], string>>;
  }>;
}

export interface PlayerContent {
  readonly prompts: PlayerPromptText;
  readonly strategies: CardSnapshot<string>;
  readonly roleActions: CardSnapshot<string>;
  readonly personas: CardSnapshot<PersonaCard>;
  readonly rulesSource: Readonly<{ version: string; digest: string }>;
}

export interface FixedPrompt {
  readonly version: string;
  readonly key: string;
  readonly system: string;
  readonly alignmentGuide: string;
  readonly scriptRoleIds: readonly string[];
  readonly roleStrategies: Readonly<{
    own: Readonly<{ roleId: string | null; text: string }>;
    bluff: Readonly<{ roleId: string; text: string }> | null;
  }>;
}

export function buildFixedPrompt(content: PlayerContent, input: {
  readonly perceivedRole: string | null;
  readonly perceivedAlignment: PlayerAlignment | null;
  readonly bluffRoleId: string | null;
  readonly scriptRoleIds: readonly string[];
  readonly scriptRoles: readonly PublicRoleCard[];
}): FixedPrompt {
  const { prompts, strategies, personas, roleActions, rulesSource } = content;
  const { perceivedRole, perceivedAlignment } = input;
  const strategyId = perceivedRole ?? 'unknown';
  if (perceivedRole === 'unknown' || !Object.hasOwn(strategies.cards, strategyId)) {
    throw Error('Invalid perceived role strategy: role-strategies/' + strategyId + '.md');
  }
  const scriptRoles = input.scriptRoles.map(({ id, name, ability, category }) => ({
    id, name, category,
    ability: ability.replaceAll('每个夜晚*', '在每个除了首夜的其他夜晚')
      .replaceAll('在夜晚*', '在除了首夜的其他夜晚'),
  }));
  const scriptRoleIds = [...input.scriptRoleIds];
  const scriptIds = new Set(scriptRoleIds);
  const cardIds = new Set(scriptRoles.map(role => role.id));
  if (scriptIds.size !== scriptRoleIds.length || cardIds.size !== scriptRoles.length) throw Error('Duplicate public script role ID');
  for (const id of cardIds) if (!scriptIds.has(id)) throw Error('Public role card is outside the script: ' + id);
  const bluffRoleId = input.bluffRoleId === perceivedRole ? null : input.bluffRoleId;
  let bluff: { roleId: string; text: string } | null = null;
  if (bluffRoleId !== null) {
    if (!scriptIds.has(bluffRoleId)) throw Error('Invalid bluff role outside public script: ' + bluffRoleId);
    if (!Object.hasOwn(strategies.cards, bluffRoleId)) {
      throw Error('Missing bluff role strategy: role-strategies/' + bluffRoleId + '.md');
    }
    bluff = { roleId: bluffRoleId, text: strategies.cards[bluffRoleId]! };
  }
  const roleStrategies = Object.freeze({ own: Object.freeze({ roleId: perceivedRole, text: strategies.cards[strategyId]! }),
    bluff: bluff && Object.freeze(bluff) });
  const version = prompts.protocolVersion;
  const key = JSON.stringify([
    version, prompts.contentVersion, prompts.digest, strategies.version, strategies.digest, personas.version, personas.digest,
    roleActions.version, roleActions.digest,
    rulesSource.version, rulesSource.digest, perceivedRole, perceivedAlignment, bluffRoleId, scriptRoleIds, scriptRoles,
  ]);
  const system = [
    '## 规则与认知边界', prompts.shared.common,
    '## 本局公开剧本', JSON.stringify({ scriptRoleIds, scriptRoles }),
  ].join('\n\n');
  const alignmentGuide = prompts.shared.alignments[perceivedAlignment ?? 'unknown'];
  return Object.freeze({ version, key, system, alignmentGuide, scriptRoleIds: Object.freeze(scriptRoleIds), roleStrategies });
}

export function buildPlayerMessages(
  content: PlayerContent, fixed: FixedPrompt, context: PlayerContext, task: PlayerTask,
  options?: { readonly repair?: boolean; readonly repairReason?: string | DecisionCandidateError },
): readonly [{ role: 'system'; content: string }, { role: 'user'; content: string }] {
  const { self, information, actions, log, memory, strategy, persona } = context;
  const { publicLog, privateLog } = splitPlayerLog(log);
  const card = content.personas.cards[persona.cardId];
  if (!card) throw Error('Missing persona card: personas/' + persona.cardId + '.json');
  const { shared, speech, action } = content.prompts;
  const isSpeech = task.kind === 'speech';
  const instruction = isSpeech ? speech.guide : action.tasks[task.kind];
  const promptTask = task.kind === 'speech' && task.channel === 'direct' ? { ...task, to: promptSpeaker(task.to) } : task;
  const seats = self.table.map(seat => seat.seat);
  const ineligibleSeats = task.kind === 'nominate' ? seats.filter(seat => !task.candidates.includes(seat)) : [];
  const contract = buildTurnContract(task, context, {
    seats, roleIds: fixed.scriptRoleIds, maxBubbles: card.maxBubbles,
  });
  const repairReason = options?.repair ? options.repairReason : undefined;
  let diagnostic: string | undefined;
  if (repairReason instanceof DecisionCandidateError) diagnostic = repairReason.message;
  else if (typeof repairReason === 'string') {
    diagnostic = [...repairReason.replace(/[\s\u0085]+/gu, ' ').trim()].slice(0, 160).join('');
  }
  const repair = diagnostic ? `${shared.repair}\n校验错误：${diagnostic}` : shared.repair;
  const { maxBubbles, summary, traits, style, stress, rewrites, avoid } = card;
  const granted = (task.kind === 'choosePlayers' || task.kind === 'chooseRole') && task.grantedByOther;
  const roleAction = !isSpeech && !granted && self.role !== null && Object.hasOwn(content.roleActions.cards, self.role)
    ? { roleId: self.role, text: content.roleActions.cards[self.role]! } : undefined;
  const candidateHints = task.kind === 'choosePlayers' || task.kind === 'ability' ? buildActionCandidateHints(context, task) : [];
  const output = isSpeech ? speech.output : action.output;
  const guidance = isSpeech ? {
    persona: { maxBubbles, summary, traits, style, stress, rewrites, avoid },
    roleStrategies: fixed.roleStrategies,
  } : {
    persona: { summary, traits },
    actionGuide: { ...(roleAction && { roleAction }) },
  };
  return [
    { role: 'system', content: fixed.system },
    { role: 'user', content: JSON.stringify({
      standardSetup: baseSetupComposition(self.table.length),
      output,
      ...(!isSpeech && { actionCommonRules: action.commonRules }),
      publicLog,
      alignmentGuide: fixed.alignmentGuide,
      ...guidance,
      privateLog,
      information: groupPlayerHistory(information),
      actions: groupPlayerHistory(actions),
      self, memory, strategy, mood: persona.mood,
      ...(isSpeech && { myPastStatements: extractOwnStatements(log, self.seat) }),
      contract,
      task: { ...promptTask, instruction, ...(candidateHints.length > 0 && { candidateHints }),
        ...(ineligibleSeats.length > 0 && { ineligibleSeats }) },
      ...(options?.repair && { repair }),
    }) },
  ];
}
