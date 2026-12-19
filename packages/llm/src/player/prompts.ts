import type { PersonaCard } from '@ticktale/content/personas';
import type { CardSnapshot } from '@ticktale/content/role-strategies';
import { baseSetupComposition } from '@ticktale/core';
import { buildActionCandidateHints } from './candidate-hints.js';
import { buildDynamicTurnContract, turnContractOutline } from './contract.js';
import { DecisionCandidateError } from './decision.js';
import { extractOwnStatements, groupPlayerHistory, promptSpeaker, splitPlayerLog } from './history.js';
import type { PlayerActionTask, PlayerAlignment, PlayerContext, PlayerTask, PublicRoleCard } from './types.js';

export interface PlayerPromptText {
  readonly protocolVersion: string;
  readonly contentVersion: string;
  readonly digest: string;
  readonly shared: Readonly<{
    common: string;
    output: string;
    repair: string;
    alignments: Readonly<Record<PlayerAlignment | 'unknown', string>>;
  }>;
  readonly speech: Readonly<{ guide: string }>;
  readonly action: Readonly<{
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
  readonly playerCount: number;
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
  const standardSetup = baseSetupComposition(input.playerCount);
  const version = prompts.protocolVersion;
  const key = JSON.stringify([
    version, prompts.contentVersion, prompts.digest, strategies.version, strategies.digest, personas.version, personas.digest,
    roleActions.version, roleActions.digest,
    rulesSource.version, rulesSource.digest, perceivedRole, perceivedAlignment, bluffRoleId, scriptRoleIds, scriptRoles, standardSetup,
  ]);
  const system = [
    '## 规则与认知边界', prompts.shared.common,
    '## 通用发言与行动思路',
    '### 发言思路（task.kind 为 speech 时）', prompts.speech.guide,
    '### 行动通则（非 speech 行动任务时）', prompts.action.commonRules,
    '## 本局公开剧本', JSON.stringify({ scriptRoleIds, scriptRoles, standardSetup }),
    '## 输出规范与工作流', turnContractOutline, prompts.shared.output,
  ].join('\n\n');
  const alignmentGuide = prompts.shared.alignments[perceivedAlignment ?? 'unknown'];
  return Object.freeze({ version, key, system, alignmentGuide, scriptRoleIds: Object.freeze(scriptRoleIds), roleStrategies });
}

export function buildPlayerMessages(
  content: PlayerContent, fixed: FixedPrompt, context: PlayerContext, task: PlayerTask,
  options?: { readonly repair?: boolean; readonly repairReason?: string | DecisionCandidateError },
): readonly [{ role: 'system'; content: string }, { role: 'user'; content: string }] {
  const { self, information, actions, log, memory, strategy, persona } = context;
  // 第 3 天起自动丢弃更早的旧聊天文本，只保留昨天+今天的聊天，所有天数的死亡/提名/处决硬事件永久保留。
  const minChatDay = self.day >= 3 ? self.day - 1 : 0;
  const { publicLog, privateLog } = splitPlayerLog(log, minChatDay);
  const card = content.personas.cards[persona.cardId];
  if (!card) throw Error('Missing persona card: personas/' + persona.cardId + '.json');
  const { shared, action } = content.prompts;
  const isSpeech = task.kind === 'speech';
  const includeOwnStatements = isSpeech || task.kind === 'vote' || task.kind === 'nominate';
  const promptTask = task.kind === 'speech' && task.channel === 'direct' ? { ...task, to: promptSpeaker(task.to) } : task;
  const seats = self.table.map(seat => seat.seat);
  const ineligibleSeats = task.kind === 'nominate' ? seats.filter(seat => !task.candidates.includes(seat)) : [];
  const repairReason = options?.repair ? options.repairReason : undefined;
  let diagnostic: string | undefined;
  if (repairReason instanceof DecisionCandidateError) diagnostic = repairReason.message;
  else if (typeof repairReason === 'string') {
    diagnostic = [...repairReason.replace(/[\s\u0085]+/gu, ' ').trim()].slice(0, 160).join('');
  }
  const repair = diagnostic ? `${shared.repair}\n校验错误：${diagnostic}` : shared.repair;
  const { maxBubbles, summary, traits, style, stress, rewrites, avoid } = card;
  const granted = (task.kind === 'choosePlayers' || task.kind === 'chooseRole') && task.grantedByOther;
  const roleAction = !isSpeech && task.kind !== 'teamGuess' && !granted && self.role !== null && Object.hasOwn(content.roleActions.cards, self.role)
    ? { roleId: self.role, text: content.roleActions.cards[self.role]! } : undefined;
  const candidateHints = task.kind === 'choosePlayers' || task.kind === 'ability' ? buildActionCandidateHints(context, task) : [];
  const personaPayload = isSpeech
    ? { maxBubbles, summary, traits, style, stress, rewrites, avoid }
    : undefined;
  const thinkingBudgetHint = isSpeech && self.day >= 3
    ? '当前已进入中后期（第 3 天及以后），早期旧聊天已自动折叠：请优先核对 memory.board 座位账本与近两天硬冲突，同步更新有变化的座位与投票意愿，留足输出预算写出完整合法的 JSON。'
    : undefined;
  return [
    { role: 'system', content: fixed.system },
    { role: 'user', content: JSON.stringify({
      alignmentGuide: fixed.alignmentGuide,
      publicLog,
      self,
      information: groupPlayerHistory(information),
      ...(isSpeech ? { roleStrategies: fixed.roleStrategies } : roleAction ? { roleAction } : {}),
      actions: groupPlayerHistory(actions),
      privateLog,
      ...(includeOwnStatements && { myPastStatements: extractOwnStatements(log, self.seat, minChatDay) }),
      memory,
      strategy,
      mood: persona.mood,
      ...(personaPayload && { persona: personaPayload }),
      ...(!isSpeech && { taskGuide: action.tasks[task.kind] }),
      task: { ...promptTask, ...(candidateHints.length > 0 && { candidateHints }),
        ...(ineligibleSeats.length > 0 && { ineligibleSeats }),
        ...(thinkingBudgetHint && { thinkingBudgetHint }) },
      contract: buildDynamicTurnContract(task, context, maxBubbles),
      ...(!isSpeech && options?.repair && { repair }),
    }) },
  ];
}
