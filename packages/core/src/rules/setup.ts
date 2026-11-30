import type { Team } from '../domain/alignment.js';
import type { RoleId } from '../domain/role.js';
import type { CharacterRegistry } from '../plugin/plugin-registry.js';
import { validateCharacterContract } from '../plugin/contract.js';
import { validateSetupKernel } from './game-setup.js';
import type { GameSetupIssue, GameSetupIssueCode, SetupChoices } from './game-setup.js';
import { setupDistributions } from './setup-character-rules.js';
import type { SetupParticipant } from './setup-character-rules.js';
import { baseSetupComposition, SETUP_TEAMS } from './setup-composition.js';
import type { SetupComposition } from './setup-composition.js';

export { baseSetupComposition, SETUP_TEAMS } from './setup-composition.js';
export type { SetupComposition, SetupTeam } from './setup-composition.js';
export { assertGameSetup, GameSetupError, validateGameSetup } from './game-setup.js';
export type {
  GameSetupInput, GameSetupIssue, GameSetupIssueCode, GameSetupValidation, SetupChoices, SetupDistribution, SetupPlayer,
} from './game-setup.js';

export interface SetupScript {
  readonly roles: readonly RoleId[];
  readonly minPlayers: number;
  readonly maxPlayers: number;
}

/** 结构入口不要求真实 alignment；严格最终指派使用 validateGameSetup。 */
export interface SetupSeat {
  readonly seat: number;
  readonly role: RoleId;
}

/** An explicit numeric choice belonging to the setup modifier on this seat. */
export interface SetupSeatWithOutsiderAdjustment extends SetupSeat {
  readonly outsiderAdjustment?: number;
}

export function outsiderAdjustmentAlternatives(role: RoleId, registry: CharacterRegistry): readonly number[] | undefined {
  const delta = registry.get(role)?.setup?.outsiderDelta;
  return Array.isArray(delta) ? delta : undefined;
}

export function outsiderChoicesFromPresets(presets: readonly SetupSeatWithOutsiderAdjustment[]): ReadonlyMap<number, number> {
  const choices = new Map<number, number>();
  for (const { seat, outsiderAdjustment } of presets) {
    if (outsiderAdjustment !== undefined) choices.set(seat, outsiderAdjustment);
  }
  return choices;
}

export interface SetupRequest {
  readonly script: SetupScript;
  readonly seats: readonly SetupSeat[];
  readonly outsiderChoices?: ReadonlyMap<number, number>;
  /** 角色准备期选择（酒鬼伪装等）；省略时跳过校验。 */
  readonly setupChoices?: SetupChoices;
}

export interface SetupDeps {
  readonly registry: CharacterRegistry;
}

export type SetupIssueCode = GameSetupIssueCode | 'invalid-script' | 'player-count-out-of-range'
  | 'unsupported-player-count' | 'unsupported-role-team' | 'invalid-composition' | 'team-count-mismatch';

export interface SetupIssue extends Omit<GameSetupIssue, 'code' | 'path'> {
  readonly code: SetupIssueCode;
  readonly path?: string;
  readonly seat?: number;
  readonly team?: Team;
  readonly expected?: number;
  readonly actual?: number;
}

export interface SetupValidation {
  readonly ok: boolean;
  readonly issues: readonly SetupIssue[];
  /** 保留旧的单配比字段；无法唯一决定或无法计算时为 null。 */
  readonly expected: SetupComposition | null;
  /** 完整候选；有 issues 时不得开局。 */
  readonly expectedOptions: readonly SetupComposition[];
  readonly actual: SetupComposition;
}

export class SetupError extends Error {
  readonly issues: readonly SetupIssue[];
  constructor(issues: readonly SetupIssue[]) {
    super('invalid setup: ' + issues.map((issue) => issue.message).join('; '));
    this.name = 'SetupError';
    this.issues = [...issues];
  }
}

/**
 * 保留已发布的配比查询，与校验共享数学内核。未选教父参数、任意外来者、
 * 军团等无法仅凭人数与角色集合唯一决定配比时返回 null，不猜默认答案。
 */
export function expectedSetupComposition(
  playerCount: number, inPlayRoles: Iterable<RoleId>, registry: CharacterRegistry,
): SetupComposition | null {
  return expectedSetupCompositionForSeats(playerCount,
    [...new Set(inPlayRoles)].map((role, index) => ({ seat: index + 1, role })), registry);
}

/** Uses numbered presets, including any explicit outsider adjustment already chosen. */
export function expectedSetupCompositionForSeats(
  playerCount: number, presets: readonly SetupSeatWithOutsiderAdjustment[], registry: CharacterRegistry,
): SetupComposition | null {
  const base = baseSetupComposition(playerCount);
  if (!base) return null;
  const active: SetupParticipant[] = [];
  const required = new Set<RoleId>();
  const seen = new Set<RoleId>();
  for (const { seat, role } of presets) {
    if (seen.has(role)) continue;
    seen.add(role);
    const character = registry.get(role);
    if (!character || !validateCharacterContract(character).ok) return null;
    active.push({ player: { seat, role, alignment: 'good' }, character });
    for (const extra of character.setup?.extraRoles ?? []) {
      const target = registry.get(extra);
      if (!target || !validateCharacterContract(target).ok) return null;
      required.add(extra);
    }
  }
  const issues: GameSetupIssue[] = [];
  const options = setupDistributions({
    count: playerCount, active, required, base, choices: outsiderChoicesFromPresets(presets), registry,
    participants: active,
    report: (code, path, message) => { issues.push({ code, path, message }); },
  });
  return issues.length === 0 && options.length === 1 ? options[0]! : null;
}

/**
 * 兼容 StartGameRequest 的一次性结构/配比入口：保留剧本人数范围、未选的
 * 未实现候选及不检查 alignment 的边界，当前不允许旅行者/传奇开局。
 * 配比、依赖、插件契约与座位规则复用同一内核。
 */
export function validateSetup(request: SetupRequest, { registry }: SetupDeps): SetupValidation {
  const issues: SetupIssue[] = [];
  if (request.script.roles.length === 0) issues.push({ code: 'invalid-script', message: 'script must list at least one role' });
  for (const role of request.script.roles) {
    if (typeof role !== 'string' || role.length === 0 || role !== role.trim()) {
      issues.push({ code: 'invalid-script', message: 'script roles must be non-empty trimmed role ids' });
    }
  }
  const { minPlayers, maxPlayers } = request.script;
  const validRange = Number.isSafeInteger(minPlayers) && Number.isSafeInteger(maxPlayers) && minPlayers >= 1 && minPlayers <= maxPlayers;
  if (!validRange) issues.push({ code: 'invalid-script', message: 'script player range must contain positive integers with minPlayers <= maxPlayers' });
  const withinRange = validRange && request.seats.length >= minPlayers && request.seats.length <= maxPlayers;
  if (validRange && !withinRange) issues.push({ code: 'player-count-out-of-range', message: 'player count is outside the script range' });

  const result = validateSetupKernel({
    players: request.seats.map(({ seat, role }) => ({
      seat, role,
      alignment: registry.get(role)?.team === 'minion' || registry.get(role)?.team === 'demon' ? 'evil' : 'good',
    })),
    scriptRoles: request.script.roles,
    outsiderChoices: request.outsiderChoices,
    setupChoices: request.setupChoices,
  }, registry, { checkAlignments: false, allowUnregisteredScriptRoles: true, allowTravelers: false });

  for (const current of result.issues) {
    if (current.code === 'invalid-player-count') {
      if (withinRange && !baseSetupComposition(request.seats.length)) {
        issues.push({ code: 'unsupported-player-count', message: 'no base composition is defined for this player count' });
      }
      continue;
    }
    if (current.code === 'composition-mismatch') {
      const target = result.expected.length === 1 ? result.expected[0] : undefined;
      if (target) {
        for (const team of SETUP_TEAMS) {
          if (target[team] !== result.actual[team]) issues.push({
            code: 'team-count-mismatch', message: team + ' count does not match the expected composition',
            team, expected: target[team], actual: result.actual[team],
          });
        }
      } else issues.push({ ...current, code: 'team-count-mismatch' });
      continue;
    }
    const code: SetupIssueCode = current.code === 'duplicate-script-role' ? 'invalid-script'
      : current.code === 'unseatable-role' ? 'unsupported-role-team'
      : current.code === 'impossible-composition' ? 'invalid-composition'
      : current.code === 'unknown-extra-role' ? 'unknown-role' : current.code;
    const index = /^players\[(\d+)\]/.exec(current.path);
    const seatMatch = /^(?:players\[seat=|setup\[|outsiderChoices\[)(\d+)\]/.exec(current.path);
    const entry = index ? request.seats[Number(index[1])]
      : seatMatch ? request.seats.find((seat) => seat.seat === Number(seatMatch[1])) : undefined;
    issues.push({
      ...current, code,
      ...(entry ? { seat: entry.seat, role: current.role ?? entry.role, team: registry.get(current.role ?? entry.role)?.team } : {}),
    });
  }
  return {
    ok: issues.length === 0, issues, actual: result.actual,
    expected: result.expected.length === 1 ? result.expected[0]! : null,
    expectedOptions: result.expected,
  };
}

export function assertValidSetup(request: SetupRequest, deps: SetupDeps): SetupValidation {
  const validation = validateSetup(request, deps);
  if (!validation.ok) throw new SetupError(validation.issues);
  return validation;
}
