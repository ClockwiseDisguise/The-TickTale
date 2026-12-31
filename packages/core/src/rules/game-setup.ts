import { setupCompositions } from '../table/participants.js';
import type { Alignment } from '../domain/alignment.js';
import type { RoleId } from '../domain/role.js';
import { setupRequirements, type SetupCandidateView } from '../plugin/character-plugin.js';
import type { CharacterRegistry } from '../plugin/plugin-registry.js';
import { validateCharacterContract } from '../plugin/contract.js';
import { deferredMinionCapacity, evaluateSetupRules, isReservableMinion, matchingVirtualSetups, resolveSetupParticipant } from './setup-character-rules.js';
import type { SetupParticipant } from './setup-character-rules.js';
import { baseSetupComposition } from './setup-composition.js';
import type { SetupComposition } from './setup-composition.js';

export interface SetupPlayer {
  readonly seat: number;
  readonly role: RoleId;
  readonly alignment: Alignment;
}

/** 按座位保存的准备期值选择；未提供 Map 时不校验，供 CLI 手玩回退现场提问。 */
export type SetupChoices = ReadonlyMap<number, Readonly<Record<string, RoleId>>>;

export interface GameSetupInput {
  readonly fabled?: readonly string[];
  readonly players: readonly SetupPlayer[];
  readonly scriptRoles: readonly RoleId[];
  /** 无初始恶魔时预留的爪牙，尚未指定座位。 */
  readonly reservedMinion?: RoleId;
  /** 按角色拥有者的座位保存，例如教父显式选择 -1 或 +1 外来者。 */
  readonly outsiderChoices?: ReadonlyMap<number, number>;
  /** 角色 `setup.requirements` 的值；提供（哪怕为空 Map）即强制检查缺值。 */
  readonly setupChoices?: SetupChoices;
}

export type SetupDistribution = SetupComposition;

export type GameSetupIssueCode =
  | 'invalid-player-count' | 'invalid-seat' | 'duplicate-seat' | 'unknown-role'
  | 'role-not-in-script' | 'duplicate-role' | 'unknown-script-role' | 'duplicate-script-role'
  | 'unseatable-role' | 'invalid-character-contract' | 'invalid-starting-alignment'
  | 'missing-extra-role' | 'unknown-extra-role' | 'setup-choice-required' | 'invalid-setup-choice'
  | 'unsatisfiable-setup-requirement'
  | 'composition-mismatch' | 'impossible-composition' | 'conflicting-setup-rules'
  | 'evil-townsfolk-count' | 'demon-neighbor-required' | 'replacement-role-required'
  | 'majority-role-required' | 'seat-topology' | 'setup-interaction-conflict';

export interface GameSetupIssue {
  readonly code: GameSetupIssueCode;
  readonly path: string;
  readonly message: string;
  readonly role?: RoleId;
  readonly requiredBy?: RoleId;
}

export interface GameSetupValidation {
  readonly virtualRoles?: readonly RoleId[];
  readonly ok: boolean;
  readonly issues: readonly GameSetupIssue[];
  readonly actual: SetupDistribution;
  readonly expected: readonly SetupDistribution[];
}

export type SetupIssueReporter = (
  code: GameSetupIssueCode, path: string, message: string,
  details?: Pick<GameSetupIssue, 'role' | 'requiredBy'>,
) => void;

export class GameSetupError extends Error {
  constructor(readonly issues: readonly GameSetupIssue[]) {
    super(issues.map((issue) => `${issue.path}: ${issue.message}`).join('; '));
    this.name = 'GameSetupError';
  }
}

/** 仅供同包结构适配器使用，不从包出口公开。 */
interface SetupKernelPolicy {
  readonly checkAlignments?: boolean;
  readonly allowUnregisteredScriptRoles?: boolean;
  readonly allowTravelers?: boolean;
}

/**
 * 纯开局校验。输入是宿主已经选好的真实角色/阵营，不抽取角色、不分发信息，
 * 不调用插件钩子。结果含真相细节，仅供服务端与说书人使用。
 */
export function validateGameSetup(input: GameSetupInput, registry: CharacterRegistry): GameSetupValidation {
  return validateSetupKernel(input, registry);
}

export function validateSetupKernel(
  input: GameSetupInput, registry: CharacterRegistry, policy: SetupKernelPolicy = {},
): GameSetupValidation {
  const issues: GameSetupIssue[] = [];
  const report: SetupIssueReporter = (code, path, message, details) => { issues.push({ code, path, message, ...details }); };
  const script = new Set<RoleId>();
  for (const [index, role] of input.scriptRoles.entries()) {
    if (script.has(role)) report('duplicate-script-role', `scriptRoles[${index}]`, 'script role is repeated');
    script.add(role);
    if (!policy.allowUnregisteredScriptRoles && !registry.has(role)) report('unknown-script-role', `scriptRoles[${index}]`, 'script role is not registered');
  }

  const actual = { townsfolk: 0, outsider: 0, minion: 0, demon: 0 };
  const participants: SetupParticipant[] = [];
  const seats = new Set<number>();
  for (const [index, player] of input.players.entries()) {
    const path = `players[${index}]`;
    if (!Number.isSafeInteger(player.seat) || player.seat <= 0) report('invalid-seat', `${path}.seat`, 'seat must be a positive safe integer');
    if (seats.has(player.seat)) report('duplicate-seat', `${path}.seat`, 'seat is already occupied');
    seats.add(player.seat);
    const character = registry.get(player.role);
    if (!character) {
      report('unknown-role', `${path}.role`, 'assigned role is not registered');
      continue;
    }
    if (!validateCharacterContract(character).ok) {
      report('invalid-character-contract', `${path}.role`, 'assigned character has an invalid declaration');
      continue;
    }
    if (character.setup?.virtual || character.team === 'fabled' || (character.team === 'traveler' && policy.allowTravelers === false)) {
      report('unseatable-role', `${path}.role`, 'role type cannot occupy a setup seat under this policy');
    }
    if (character.team !== 'traveler' && character.team !== 'fabled') actual[character.team]++;
    participants.push({ player, character });
  }
  participants.sort((a, b) => a.player.seat - b.player.seat);
  const { reservedMinion } = input;
  if (reservedMinion !== undefined) {
    if (!isReservableMinion(reservedMinion, input.scriptRoles, registry)) {
      report('invalid-setup-choice', 'reservedMinion', 'only a Demon-neighbor Minion on the script can be reserved');
    } else if (participants.some(({ player }) => player.role === reservedMinion)) {
      report('duplicate-role', 'reservedMinion', 'reserved Minion already occupies a seat', { role: reservedMinion });
    }
  }
  validateSetupChoices(input, participants, registry, report);
  const deferred = participants.some(p => p.character.setup?.deferredMinionSetup);
  const view: SetupCandidateView = { scriptRoles: input.scriptRoles, seats: participants.map(p => p.player), registry };
  for (const interaction of registry.interactions?.all() ?? []) {
    if (interaction.hooks.setupAllowed?.(view) === false) report('setup-interaction-conflict', 'players', interaction.publicText);
  }
  for (let index = 0; index < participants.length; index++) {
    const owner = participants[index]!;
    try { participants[index] = resolveSetupParticipant(owner, view, input.setupChoices?.get(owner.player.seat)); }
    catch { report('invalid-character-contract', `setup[${owner.player.seat}].dynamic`, 'dynamic setup modifier threw'); }
  }

  // 必带角色只能从已选中的剧本角色向外引入；非法的场外角色不能互相担保。
  const required = new Set<RoleId>();
  const allowed = new Set(script);
  const active: SetupParticipant[] = [];
  const visited = new Set<RoleId>();
  const queue = participants.filter(({ player }) => script.has(player.role));
  for (let index = 0; index < queue.length; index++) {
    const owner = queue[index]!;
    if (visited.has(owner.player.role)) continue;
    visited.add(owner.player.role);
    active.push(owner);
    for (const role of owner.character.setup?.extraRoles ?? []) {
      if (!deferred) required.add(role);
      allowed.add(role);
      const target = registry.get(role);
      if (!target || !validateCharacterContract(target).ok) {
        report('unknown-extra-role', `setup[${owner.player.seat}].extraRoles`, 'required role is not registered with a valid contract', { role, requiredBy: owner.player.role });
        continue;
      }
      const present = participants.find(({ player }) => player.role === role);
      if (present) queue.push(present);
      else if (!deferred) report('missing-extra-role', `setup[${owner.player.seat}].extraRoles`, `required role ${role} is absent`, { role, requiredBy: owner.player.role });
    }
  }
  for (const { player } of participants) {
    if (!allowed.has(player.role)) report('role-not-in-script', `players[seat=${player.seat}].role`, 'role is outside the script and its active required roles');
  }

  const count = actual.townsfolk + actual.outsider + actual.minion + actual.demon;
  const base = baseSetupComposition(count) ?? undefined;
  if (deferred && base && deferredMinionCapacity(script, registry) < base.minion) {
    report('impossible-composition', 'scriptRoles', 'the script needs enough distinct minions for the deferred allocation');
  }
  if (!base) report('invalid-player-count', 'players', 'setup requires 5–15 non-traveler players');
  const context = {actual, participants, active, required, base, choices: input.outsiderChoices, registry, report, reservedMinion};
  const virtual = matchingVirtualSetups({count, ...context}, input.scriptRoles);
  if (virtual.length > 1) report('conflicting-setup-rules', 'scriptRoles', 'multiple virtual abilities match the selected setup');
  if (virtual.length === 1) active.push(virtual[0]!);
  const expected = setupCompositions(evaluateSetupRules({ ...context, checkAlignments: policy.checkAlignments }), input.fabled);
  if (base && expected.length === 0) report('impossible-composition', 'players', 'setup modifiers leave no nonnegative seat-conserving composition');
  if (expected.length > 0 && !expected.some((target) =>
    target.townsfolk === actual.townsfolk && target.outsider === actual.outsider &&
    target.minion === actual.minion && target.demon === actual.demon
  )) report('composition-mismatch', 'players', 'assigned categories do not match the permitted setup composition');
  return { ok: issues.length === 0, issues, actual, expected, ...(virtual.length === 1 ? {virtualRoles:[virtual[0]!.player.role]} : {}) };
}

/**
 * 准备期值选择的整除校验：缺值、越界、未声明键与空候选。
 *
 * `setupChoices` 不提供时整段跳过 —— CLI 手玩仍在发牌阶段向说书人提问；
 * 房间层始终提供（哪怕空 Map），因此缺值会在这里直接拦住开局。
 */
function validateSetupChoices(
  input: GameSetupInput,
  participants: readonly SetupParticipant[],
  registry: CharacterRegistry,
  report: SetupIssueReporter,
): void {
  const choicesBySeat = input.setupChoices;
  if (choicesBySeat === undefined) return;

  const view: SetupCandidateView = {
    scriptRoles: input.scriptRoles,
    seats: participants.map(({ player }) => ({ seat: player.seat, role: player.role })),
    registry,
  };
  const seatsWithRoles = new Set<number>();

  for (const { player } of participants) {
    seatsWithRoles.add(player.seat);
    const requirements = setupRequirements(player.role, view, 'validate');
    const declared = new Set(requirements.map((requirement) => requirement.id));
    const chosen = choicesBySeat.get(player.seat);

    for (const requirement of requirements) {
      if (requirement.optional && chosen?.[requirement.id] === undefined) continue;
      const path = `setup[${player.seat}].choices.${requirement.id}`;
      let candidates: readonly RoleId[];
      try {
        candidates = requirement.candidates(view);
      } catch {
        report('invalid-character-contract', path, `requirement ${requirement.id} candidates threw`, { requiredBy: player.role });
        continue;
      }
      if (!Array.isArray(candidates)) {
        report('invalid-character-contract', path, `requirement ${requirement.id} candidates must return an array`, { requiredBy: player.role });
        continue;
      }
      if (candidates.length === 0) {
        report('unsatisfiable-setup-requirement', path, `requirement ${requirement.id} has no candidate`, { requiredBy: player.role });
        continue;
      }
      const value = chosen?.[requirement.id];
      if (value === undefined) {
        report('setup-choice-required', path, `requirement ${requirement.id} needs an explicit choice`, { requiredBy: player.role });
      } else if (!candidates.includes(value)) {
        report('invalid-setup-choice', path, 'choice is outside the declared candidates', { requiredBy: player.role });
      }
    }

    for (const key of Object.keys(chosen ?? {})) {
      if (declared.has(key)) continue;
      report(
        'invalid-setup-choice', `setup[${player.seat}].choices.${key}`,
        `requirement ${key} is not declared by the assigned role`, { requiredBy: player.role },
      );
    }
  }

  for (const seat of choicesBySeat.keys()) {
    if (seatsWithRoles.has(seat)) continue;
    report('invalid-setup-choice', `setup[${seat}].choices`, 'seat has no assigned role');
  }
}

export function assertGameSetup(input: GameSetupInput, registry: CharacterRegistry): void {
  const result = validateGameSetup(input, registry);
  if (!result.ok) throw new GameSetupError(result.issues);
}
