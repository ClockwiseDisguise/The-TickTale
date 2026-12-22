import { EngineContextError } from '../context.js';
import type { Alignment, Team } from '../../domain/alignment.js';
import type { GameState } from '../../domain/game-state.js';
import type { PlayerRef } from '../../domain/player-ref.js';
import { isAliveForRules } from '../../domain/player.js';
import type { Role, RoleId } from '../../domain/role.js';
import type { ChoosePlayerOptions } from '../../plugin/plugin-context.js';
import type { CharacterRegistry } from '../../plugin/plugin-registry.js';
import type { PluginState } from '../../plugin/plugin-state.js';
import type {
  CandidateFilter,
  IdentityReading,
  RegistrationOption,
  RegistrationPurpose,
} from '../../registration/registration-context.js';
import type {
  PlayerCountRange,
  StorytellerQuestion,
} from '../../storyteller/decision-point.js';
import { allowsPlayerCount } from '../../storyteller/decision-point.js';

export const TEAMS: readonly Team[] = [
  'townsfolk',
  'outsider',
  'minion',
  'demon',
  'traveler',
  'fabled',
];

/** Read a bound memory path without creating it; only transaction drafts use create. */
export function nestedState(root: PluginState, path: readonly string[], create = false): PluginState {
  let current = root;
  for (const key of path) {
    const value = current[key];
    if (value === undefined) {
      const created: PluginState = {};
      if (create) current[key] = created;
      current = created;
    } else if (value !== null && typeof value === 'object' && !Array.isArray(value)) {
      current = value as PluginState;
    } else {
      throw new EngineContextError(`simulated state path ${path.join('.')} must contain objects`);
    }
  }
  return current;
}

export async function findCandidates(
  state: GameState,
  filter: CandidateFilter,
  identity: (
    target: PlayerRef,
    reading: IdentityReading,
    purpose?: RegistrationPurpose,
  ) => Promise<{
    role: RoleId;
    team: Team;
    alignment: Alignment;
  }>,
): Promise<readonly PlayerRef[]> {
  const needsRole = filter.role !== undefined || filter.team !== undefined;
  const needsAlignment = filter.alignment !== undefined;

  const result: PlayerRef[] = [];
  for (const player of state.players) {
    if (!filter.includeDead && !isAliveForRules(player)) {
      continue;
    }
    if (filter.exclude?.includes(player.seat)) {
      continue;
    }
    const ref = { seat: player.seat, alive: isAliveForRules(player) };
    // 没有任何维度要过滤时，不必触发登记裁定（例如"只要座位列表"）。
    if (!needsRole && !needsAlignment) {
      result.push(ref);
      continue;
    }
    const roleIdentity = needsRole
      ? await identity(ref, 'role', filter.purpose)
      : undefined;
    const alignment = needsAlignment
      ? (await identity(ref, 'alignment', filter.purpose)).alignment
      : undefined;
    if (filter.role !== undefined && roleIdentity?.role !== filter.role) {
      continue;
    }
    if (filter.team !== undefined && roleIdentity?.team !== filter.team) {
      continue;
    }
    if (filter.alignment !== undefined && alignment !== filter.alignment) {
      continue;
    }
    result.push(ref);
  }
  return result;
}

export async function observePlayerChoice(
  options: ChoosePlayerOptions,
  targets: readonly PlayerRef[],
  notify: (targets: readonly PlayerRef[], options: ChoosePlayerOptions) => Promise<readonly PlayerRef[] | void>,
): Promise<readonly PlayerRef[]> {
  if (!targets.length || options.onChosenWhen && !await options.onChosenWhen(targets)) return targets;
  return (await notify(targets, options)) ?? targets;
}

export function parsePlayerChoices(
  answer: unknown,
  candidates: readonly PlayerRef[],
  count: PlayerCountRange,
): readonly PlayerRef[] {
  if (!Array.isArray(answer)) {
    throw new EngineContextError('player choice must be an array of seats');
  }
  if (!allowsPlayerCount(count, answer.length)) {
    throw new EngineContextError(
      `player choice takes ${count.allowedCounts?.join(' or ') ?? `${count.min}..${count.max}`} players, got ${answer.length}`,
    );
  }
  const picked = answer.map((entry) => canonicalPlayer(entry, candidates));
  if (new Set(picked.map((player) => player.seat)).size !== picked.length) {
    throw new EngineContextError('player choice contains duplicate seats');
  }
  return picked;
}

export function canonicalPlayer(answer: unknown, candidates: readonly PlayerRef[]): PlayerRef {
  const seat =
    typeof answer === 'number'
      ? answer
      : typeof answer === 'object' && answer !== null && 'seat' in answer
        ? (answer as { seat: unknown }).seat
        : undefined;
  if (typeof seat !== 'number') {
    throw new EngineContextError('player choice entries must be seat numbers or PlayerRefs');
  }
  const found = candidates.find((candidate) => candidate.seat === seat);
  if (!found) {
    throw new EngineContextError(`seat ${seat} is not among the candidates`);
  }
  return found;
}

export function canonicalRole(answer: unknown, candidates: readonly Role[]): Role {
  const id =
    typeof answer === 'string'
      ? answer
      : typeof answer === 'object' && answer !== null && 'id' in answer
        ? (answer as { id: unknown }).id
        : undefined;
  if (typeof id !== 'string') {
    throw new EngineContextError('role choice must be a role id or Role');
  }
  const found = candidates.find((candidate) => candidate.id === id);
  if (!found) {
    throw new EngineContextError(`role ${id} is not among the candidates`);
  }
  return found;
}

export function parseStorytellerAnswer(
  question: StorytellerQuestion,
  answer: unknown,
  registry: CharacterRegistry,
): unknown {
  switch (question.type) {
    case 'choosePlayer': {
      const targets = parsePlayerChoices(answer, question.candidates, question.count);
      if (question.atLeastOneOf && !targets.some(p => question.atLeastOneOf!.includes(p.seat)))
        throw new EngineContextError('required group not represented');
      return targets;
    }
    case 'chooseAlignment':
      if (answer === 'good' || answer === 'evil') {
        return answer;
      }
      throw new EngineContextError(`alignment answer must be good or evil`);
    case 'chooseRole':
      return canonicalRole(answer, question.candidates);
    case 'registerPlayer':
      return parseRegistration(answer, question.allowed, registry);
    case 'freeform':
      return question.schema.parse(answer);
  }
}

export function parseRegistration(
  answer: unknown,
  allowed: readonly RegistrationOption[],
  registry: CharacterRegistry,
): RegistrationOption {
  if (typeof answer !== 'object' || answer === null || Array.isArray(answer)) {
    throw new EngineContextError('registration answer must be an object');
  }
  const raw = answer as Record<string, unknown>;
  const option: {
    role?: RoleId;
    team?: Team;
    alignment?: Alignment;
  } = {};

  for (const key of Object.keys(raw)) {
    if (key !== 'role' && key !== 'team' && key !== 'alignment') {
      throw new EngineContextError(`registration answer has an unexpected field "${key}"`);
    }
  }
  if ('role' in raw) {
    if (typeof raw.role !== 'string' || !registry.has(raw.role)) {
      throw new EngineContextError('registration answer has an unknown role');
    }
    option.role = raw.role;
  }
  if ('team' in raw) {
    if (typeof raw.team !== 'string' || !TEAMS.includes(raw.team as Team)) {
      throw new EngineContextError('registration answer has an unknown team');
    }
    option.team = raw.team as Team;
  }
  if ('alignment' in raw) {
    if (raw.alignment !== 'good' && raw.alignment !== 'evil') {
      throw new EngineContextError('registration answer has an unknown alignment');
    }
    option.alignment = raw.alignment;
  }

  if (allowed.length > 0) {
    if (Object.keys(option).length === 0) {
      throw new EngineContextError(
        'registration answer must pick at least one of role/team/alignment',
      );
    }
    if (!allowed.some((candidate) => matchesOption(option, candidate))) {
      throw new EngineContextError('registration answer is not among the allowed options');
    }
  }
  return option;
}

/**
 * 答案必须是某条允许选项的逐维子集：答案里出现的每个维度都要在那条选项里
 * 出现且相等，选项没写的维度答案不得自行补上 —— 说书人只能在插件给出的
 * 登记菜单里挑，不能替插件发明它没允许的登记结果。
 */
export function matchesOption(answer: RegistrationOption, allowed: RegistrationOption): boolean {
  if (answer.role !== undefined && answer.role !== allowed.role) {
    return false;
  }
  if (answer.team !== undefined && answer.team !== allowed.team) {
    return false;
  }
  if (answer.alignment !== undefined && answer.alignment !== allowed.alignment) {
    return false;
  }
  return true;
}
