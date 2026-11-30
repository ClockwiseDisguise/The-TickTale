import type { PersonaCard } from '@ticktale/content/personas';
import type { CardSnapshot } from '@ticktale/content/role-strategies';
import { baseSetupComposition } from '@ticktale/core';
import { buildTurnContract } from './contract.js';
import { extractOwnStatements, groupPlayerHistory, groupPlayerLog, promptSpeaker } from './history.js';
import { isLightweightDecisionTask } from './task-policy.js';
import type { PlayerAlignment, PlayerContext, PlayerTask, PublicRoleCard } from './types.js';

export interface PlayerPromptText {
  readonly protocolVersion: string;
  readonly contentVersion: string;
  readonly digest: string;
  readonly common: string;
  readonly output: string;
  readonly repair: string;
  readonly alignments: Readonly<Record<PlayerAlignment | 'unknown', string>>;
  readonly tasks: Readonly<Record<PlayerTask['kind'], string>>;
}

export interface PlayerContent {
  readonly prompts: PlayerPromptText;
  readonly strategies: CardSnapshot<string>;
  readonly personas: CardSnapshot<PersonaCard>;
  readonly rulesSource: Readonly<{ version: string; digest: string }>;
}

export interface FixedPrompt {
  readonly version: string;
  readonly key: string;
  readonly system: string;
  readonly scriptRoleIds: readonly string[];
}

export function buildFixedPrompt(content: PlayerContent, input: {
  readonly perceivedRole: string | null;
  readonly perceivedAlignment: PlayerAlignment | null;
  readonly bluffRoleId: string | null;
  readonly scriptRoleIds: readonly string[];
  readonly scriptRoles: readonly PublicRoleCard[];
}): FixedPrompt {
  const { prompts, strategies, personas, rulesSource } = content;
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
  const roleStrategies = { own: { roleId: perceivedRole, text: strategies.cards[strategyId]! }, bluff };
  const version = prompts.protocolVersion;
  const key = JSON.stringify([
    version, prompts.contentVersion, prompts.digest, strategies.version, strategies.digest, personas.version, personas.digest,
    rulesSource.version, rulesSource.digest, perceivedRole, perceivedAlignment, bluffRoleId, scriptRoleIds, scriptRoles,
  ]);
  const system = [
    '## 规则与认知边界', prompts.common,
    '## 阵营目标与策略', prompts.alignments[perceivedAlignment ?? 'unknown'],
    '## 状态与输出契约', prompts.output,
    '## 本局剧本与角色打法参考',
    JSON.stringify({ scriptRoleIds, scriptRoles, roleStrategies }),
  ].join('\n\n');
  return Object.freeze({ version, key, system, scriptRoleIds: Object.freeze(scriptRoleIds) });
}

export function buildPlayerMessages(
  content: PlayerContent, fixed: FixedPrompt, context: PlayerContext, task: PlayerTask,
  options?: { readonly repair?: boolean; readonly repairReason?: string },
): readonly [{ role: 'system'; content: string }, { role: 'user'; content: string }] {
  const { self, information, actions, log, memory, strategy, persona } = context;
  const card = content.personas.cards[persona.cardId];
  if (!card) throw Error('Missing persona card: personas/' + persona.cardId + '.json');
  const instruction = content.prompts.tasks[task.kind];
  const promptTask = task.kind === 'speech' && task.channel === 'direct' ? { ...task, to: promptSpeaker(task.to) } : task;
  const contract = buildTurnContract(task, context, {
    seats: self.table.map(seat => seat.seat), roleIds: fixed.scriptRoleIds, maxBubbles: card.maxBubbles,
  });
  const repairReason = options?.repair && options.repairReason?.replace(/[\s\u0085]+/gu, ' ').trim();
  const repair = repairReason ? `${content.prompts.repair}\n校验错误：${[...repairReason].slice(0, 160).join('')}` : content.prompts.repair;
  const { maxBubbles, summary, traits, style, stress, rewrites, avoid } = card;
  const promptPersona = isLightweightDecisionTask(task) ? { summary, traits, stress }
    : { maxBubbles, summary, traits, style, stress, rewrites, avoid };
  return [
    { role: 'system', content: fixed.system },
    { role: 'user', content: JSON.stringify({
      standardSetup: baseSetupComposition(self.table.length),
      information: groupPlayerHistory(information), actions: groupPlayerHistory(actions), log: groupPlayerLog(log),
      myPastStatements: extractOwnStatements(log, self.seat),
      self, memory, strategy, mood: persona.mood,
      persona: promptPersona,
      task: { ...promptTask, instruction, ...(options?.repair ? { repair } : {}) }, contract,
    }) },
  ];
}
