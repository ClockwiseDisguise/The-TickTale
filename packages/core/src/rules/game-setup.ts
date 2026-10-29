import type { Alignment } from '../domain/alignment.js';
import type { RoleId } from '../domain/role.js';
import type { CharacterRegistry } from '../plugin/plugin-registry.js';
import { validateCharacterContract } from '../plugin/contract.js';
import { evaluateSetupRules } from './setup-character-rules.js';
import type { SetupParticipant } from './setup-character-rules.js';
import { baseSetupComposition } from './setup-composition.js';
import type { SetupComposition } from './setup-composition.js';

export interface SetupPlayer {
  readonly seat: number;
  readonly role: RoleId;
  readonly alignment: Alignment;
}

export interface GameSetupInput {
  readonly players: readonly SetupPlayer[];
  readonly scriptRoles: readonly RoleId[];
  /** 按角色拥有者的座位保存，例如教父显式选择 -1 或 +1 外来者。 */
  readonly outsiderChoices?: ReadonlyMap<number, number>;
}

export type SetupDistribution = SetupComposition;

export type GameSetupIssueCode =
  | 'invalid-player-count' | 'invalid-seat' | 'duplicate-seat' | 'unknown-role'
  | 'role-not-in-script' | 'duplicate-role' | 'unknown-script-role' | 'duplicate-script-role'
  | 'unseatable-role' | 'invalid-character-contract' | 'invalid-starting-alignment'
  | 'missing-extra-role' | 'unknown-extra-role' | 'setup-choice-required' | 'invalid-setup-choice'
  | 'composition-mismatch' | 'impossible-composition' | 'conflicting-setup-rules'
  | 'evil-townsfolk-count' | 'demon-neighbor-required' | 'replacement-role-required'
  | 'majority-role-required';

export interface GameSetupIssue {
  readonly code: GameSetupIssueCode;
  readonly path: string;
  readonly message: string;
  readonly role?: RoleId;
  readonly requiredBy?: RoleId;
}

export interface GameSetupValidation {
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
    if (character.team === 'fabled' || (character.team === 'traveler' && policy.allowTravelers === false)) {
      report('unseatable-role', `${path}.role`, 'role type cannot occupy a setup seat under this policy');
    }
    if (character.team !== 'traveler' && character.team !== 'fabled') actual[character.team]++;
    participants.push({ player, character });
  }
  participants.sort((a, b) => a.player.seat - b.player.seat);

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
      required.add(role);
      allowed.add(role);
      const target = registry.get(role);
      if (!target || !validateCharacterContract(target).ok) {
        report('unknown-extra-role', `setup[${owner.player.seat}].extraRoles`, 'required role is not registered with a valid contract', { role, requiredBy: owner.player.role });
        continue;
      }
      const present = participants.find(({ player }) => player.role === role);
      if (present) queue.push(present);
      else report('missing-extra-role', `setup[${owner.player.seat}].extraRoles`, `required role ${role} is absent`, { role, requiredBy: owner.player.role });
    }
  }
  for (const { player } of participants) {
    if (!allowed.has(player.role)) report('role-not-in-script', `players[seat=${player.seat}].role`, 'role is outside the script and its active required roles');
  }

  const count = actual.townsfolk + actual.outsider + actual.minion + actual.demon;
  const base = baseSetupComposition(count) ?? undefined;
  if (!base) report('invalid-player-count', 'players', 'setup requires 5–15 non-traveler players');
  const expected = evaluateSetupRules({ participants, active, required, actual, base, choices: input.outsiderChoices, registry, report, checkAlignments: policy.checkAlignments });
  if (base && expected.length === 0) report('impossible-composition', 'players', 'setup modifiers leave no nonnegative seat-conserving composition');
  if (expected.length > 0 && !expected.some((target) =>
    target.townsfolk === actual.townsfolk && target.outsider === actual.outsider &&
    target.minion === actual.minion && target.demon === actual.demon
  )) report('composition-mismatch', 'players', 'assigned categories do not match the permitted setup composition');
  return { ok: issues.length === 0, issues, actual, expected };
}

export function assertGameSetup(input: GameSetupInput, registry: CharacterRegistry): void {
  const result = validateGameSetup(input, registry);
  if (!result.ok) throw new GameSetupError(result.issues);
}
