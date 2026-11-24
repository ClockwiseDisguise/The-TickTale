import type { PersonaCard } from '@ticktale/content/personas';
import type { CardSnapshot } from '@ticktale/content/role-strategies';
import { buildTurnContract } from './contract.js';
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
  readonly scriptRoleIds: readonly string[];
  readonly scriptRoles: readonly PublicRoleCard[];
}): FixedPrompt {
  const { prompts, strategies, personas, rulesSource } = content;
  const { perceivedRole, perceivedAlignment } = input;
  const strategyId = perceivedRole ?? 'unknown';
  if (perceivedRole === 'unknown' || !Object.hasOwn(strategies.cards, strategyId)) {
    throw Error('Invalid perceived role strategy: role-strategies/' + strategyId + '.md');
  }
  const scriptRoles = input.scriptRoles.map(({ id, name, ability }) => ({ id, name, ability }));
  const scriptRoleIds = [...input.scriptRoleIds];
  const scriptIds = new Set(scriptRoleIds);
  const cardIds = new Set(scriptRoles.map(role => role.id));
  if (scriptIds.size !== scriptRoleIds.length || cardIds.size !== scriptRoles.length) throw Error('Duplicate public script role ID');
  for (const id of cardIds) if (!scriptIds.has(id)) throw Error('Public role card is outside the script: ' + id);
  const version = prompts.protocolVersion;
  const key = JSON.stringify([
    version, prompts.contentVersion, prompts.digest, strategies.version, strategies.digest, personas.version, personas.digest,
    rulesSource.version, rulesSource.digest, perceivedRole, perceivedAlignment, scriptRoleIds, scriptRoles,
  ]);
  const system = [prompts.common, prompts.alignments[perceivedAlignment ?? 'unknown'], prompts.output,
    JSON.stringify({ scriptRoleIds, scriptRoles, roleStrategy: strategies.cards[strategyId] }),
  ].join('\n\n');
  return Object.freeze({ version, key, system, scriptRoleIds: Object.freeze(scriptRoleIds) });
}

export function buildPlayerMessages(
  content: PlayerContent, fixed: FixedPrompt, context: PlayerContext, task: PlayerTask, options?: { readonly repair?: boolean },
): readonly [{ role: 'system'; content: string }, { role: 'user'; content: string }] {
  const { self, information, actions, log, memory, strategy, persona } = context;
  const instruction = content.prompts.tasks[task.kind];
  const contract = buildTurnContract(task, context, { seats: self.table.map(seat => seat.seat), roleIds: fixed.scriptRoleIds });
  return [
    { role: 'system', content: fixed.system },
    { role: 'user', content: JSON.stringify({ self, information, actions, log, memory, strategy, persona,
      task: { ...task, instruction, ...(options?.repair ? { repair: content.prompts.repair } : {}) }, contract }) },
  ];
}
