import type {
  CharacterRegistry, RandomSource, RoleId, SetupCandidateView, SetupChoices, SetupIssue, SetupRequirement,
  SetupSeat, SetupScript,
} from '@ticktale/core';
import { baseSetupComposition, expectedSetupComposition, SETUP_TEAMS, validateSetup } from '@ticktale/core';
import { DEFAULT_TIMES } from './timing.js';
import { RoomError } from './errors.js';
import type {
  Room, RoomConfigurationView, RoomPendingChoice, RoomRolePreset, RoomRolePresetView, RoomScript,
  RoomSetupView, RoomStartReadiness,
} from './room.js';

const MAX_TEXT_LENGTH = 64;
const UNSAFE_TEXT = /[\p{Cc}\p{Cf}\p{Cs}\p{Zl}\p{Zp}]/u;
/** 随机分发时座位分配与自动补齐的重试上限。 */
const RANDOM_SETUP_ATTEMPTS = 64;

/** 随机分发过程中的可变草稿；返回前不会泄漏到房间记录。 */
interface DraftPreset {
  readonly seat: number;
  readonly role: RoleId;
  choices?: Readonly<Record<string, RoleId>>;
}

function normalizeText(value: unknown, field: string): string {
  const text = typeof value === 'string' ? value.trim() : '';
  if (!text || text !== value || [...text].length > MAX_TEXT_LENGTH || UNSAFE_TEXT.test(text)) {
    throw new RoomError('invalid-script', `script ${field} must be 1-64 visible characters`);
  }
  return text;
}

function normalizeRoleId(value: unknown): RoleId {
  const role = typeof value === 'string' ? value.trim() : '';
  if (!role || role !== value || [...role].length > MAX_TEXT_LENGTH || UNSAFE_TEXT.test(role)) {
    throw new RoomError('invalid-script', 'script roles must be non-empty trimmed role ids');
  }
  return role as RoleId;
}

/** 校验并复制剧本；角色允许尚未注册，开局时 core 只要求实际入座的角色已注册。 */
export function normalizeScript(input: RoomScript): RoomScript {
  if (!input || typeof input !== 'object' || !Array.isArray(input.roles) || input.roles.length === 0) {
    throw new RoomError('invalid-script', 'script must list at least one role');
  }
  const id = normalizeText(input.id, 'id');
  const name = normalizeText(input.name, 'name');
  const roles = input.roles.map(normalizeRoleId);
  if (new Set(roles).size !== roles.length) {
    throw new RoomError('invalid-script', 'script roles must be unique');
  }
  const { minPlayers, maxPlayers } = input;
  if (!Number.isSafeInteger(minPlayers) || !Number.isSafeInteger(maxPlayers)
    || minPlayers < 1 || maxPlayers > 20 || minPlayers > maxPlayers) {
    throw new RoomError('invalid-script', 'script player range must be integers with 1 <= min <= max <= 20');
  }
  return Object.freeze({ id, name, roles: Object.freeze(roles), minPlayers, maxPlayers });
}

export function sameScript(left: RoomScript | null, right: RoomScript | null): boolean {
  if (left === right) return true;
  if (!left || !right) return false;
  return left.id === right.id && left.name === right.name
    && left.minPlayers === right.minPlayers && left.maxPlayers === right.maxPlayers
    && left.roles.length === right.roles.length
    && left.roles.every((role, index) => role === right.roles[index]);
}

export function seatNumbers(room: Room): number[] {
  return Array.from({ length: room.seatCount }, (_, index) => index + 1);
}

function presetMap(room: Room): Map<number, RoleId> {
  return new Map(room.rolePresets.map((preset) => [preset.seat, preset.role]));
}

function sortedPresets(room: Room): readonly RoomRolePreset[] {
  return [...room.rolePresets].sort((left, right) => left.seat - right.seat);
}

/** 候选函数看到的当前配置；座位允许不完整。 */
export function setupCandidateView(
  room: Room,
  registry: CharacterRegistry,
): SetupCandidateView {
  return {
    scriptRoles: room.script?.roles ?? [],
    seats: sortedPresets(room).map(({ seat, role }) => ({ seat, role })),
    registry,
  };
}

/** 房间层的值选择 Map；即使为空也返回 Map，以启用内核的严格缺值检查。 */
export function setupChoices(room: Room): SetupChoices {
  const choices = new Map<number, Readonly<Record<string, RoleId>>>();
  for (const preset of room.rolePresets) {
    if (preset.choices && Object.keys(preset.choices).length > 0) {
      choices.set(preset.seat, preset.choices);
    }
  }
  return choices;
}

/**
 * 读取角色声明的准备期选择。注册表允许运行时注册，坏声明（`requirements`
 * 不是数组）不能让准备清单的读路径崩掉；`validateSetup` 会在同一角色上
 * 报 `invalid-character-contract`，这里只负责不炸。
 */
function requirementsOf(role: RoleId, registry: CharacterRegistry): readonly SetupRequirement[] {
  const declared: unknown = registry.get(role)?.setup?.requirements;
  return Array.isArray(declared) ? declared as readonly SetupRequirement[] : [];
}

/**
 * 插件候选函数的运行时护栏：调用抛错或返回值不是数组时按“无候选”处理。
 * 说书人面板因此仍能渲染；开局校验会把空候选报成
 * `unsatisfiable-setup-requirement` / `invalid-character-contract`。
 */
export function evaluateRequirementCandidates(
  requirement: SetupRequirement,
  view: SetupCandidateView,
): readonly RoleId[] {
  try {
    const candidates = requirement.candidates(view);
    return Array.isArray(candidates) ? candidates : [];
  } catch {
    return [];
  }
}

function pendingChoices(room: Room, registry: CharacterRegistry): RoomPendingChoice[] {
  return sortedPresets(room).flatMap((preset) =>
    requirementsOf(preset.role, registry)
      .filter((requirement) => preset.choices?.[requirement.id] === undefined)
      .map((requirement) => ({
        seat: preset.seat,
        requirementId: requirement.id,
        prompt: requirement.prompt,
      })),
  );
}

function occupiedSeats(room: Room): Set<number> {
  const seats = room.members.flatMap((member) => (member.seat === null ? [] : [member.seat]));
  return new Set(seats);
}

function toSetupScript(script: RoomScript): SetupScript {
  return { roles: script.roles, minPlayers: script.minPlayers, maxPlayers: script.maxPlayers };
}

function describeIssues(issues: readonly SetupIssue[]): string {
  const text = issues.slice(0, 3).map((issue) => issue.message).join('; ');
  return text.length > 240 ? `${text.slice(0, 237)}...` : text;
}

export function roomReadiness(room: Room, registry: CharacterRegistry): RoomStartReadiness {
  const script = room.script;
  const seats = seatNumbers(room);
  const occupied = occupiedSeats(room);
  const presets = presetMap(room);
  const scriptSelected = script !== null;
  const seatCountInRange = script !== null
    && room.seatCount >= script.minPlayers && room.seatCount <= script.maxPlayers;
  const allSeatsOccupied = seats.every((seat) => occupied.has(seat));
  const allSeatsPreset = seats.every((seat) => presets.has(seat));
  const complete = script !== null && seatCountInRange && allSeatsPreset;
  const assignment: SetupSeat[] = seats.map((seat) => ({ seat, role: presets.get(seat)! }));
  // 公开的 `assignmentValid` 只描述座位表本身；准备期选择是否齐全不进这个
  // 布尔值（选项候选会点名角色），但它必须参与 `canStart`，否则界面会
  // 允许一个 `startSeats` 必然拒绝的开局。
  const assignmentValid = script !== null && complete && validateSetup({
    script: toSetupScript(script),
    seats: assignment,
  }, { registry }).ok;
  const pending = pendingChoices(room, registry);
  const choicesSettled = script !== null && assignmentValid && pending.length === 0
    && validateSetup({
      script: toSetupScript(script),
      seats: assignment,
      setupChoices: setupChoices(room),
    }, { registry }).ok;
  return {
    scriptSelected,
    seatCountInRange,
    allSeatsOccupied,
    allSeatsPreset,
    assignmentValid,
    canStart: scriptSelected && seatCountInRange && allSeatsOccupied && allSeatsPreset
      && choicesSettled,
  };
}

export function roomSetupView(room: Room, registry: CharacterRegistry): RoomSetupView {
  return {
    times: { ...DEFAULT_TIMES, ...room.times },
    script: room.script ? { ...room.script, roles: [...room.script.roles] } : null,
    seatCount: room.seatCount,
    readiness: roomReadiness(room, registry),
  };
}

export function roomConfigurationView(room: Room, registry: CharacterRegistry): RoomConfigurationView {
  const view = setupCandidateView(room, registry);
  const rolePresets: RoomRolePresetView[] = sortedPresets(room).map((preset) => ({
    seat: preset.seat,
    role: preset.role,
    ...(preset.choices ? { choices: { ...preset.choices } } : {}),
    requirements: requirementsOf(preset.role, registry).map((requirement) => {
      const value = preset.choices?.[requirement.id];
      return {
        id: requirement.id,
        prompt: requirement.prompt,
        candidates: evaluateRequirementCandidates(requirement, view),
        ...(value !== undefined ? { value } : {}),
      };
    }),
  }));
  const current = { townsfolk: 0, outsider: 0, minion: 0, demon: 0 };
  for (const preset of rolePresets) {
    const team = registry.get(preset.role)?.team;
    if (team && team in current) current[team as keyof typeof current]++;
  }
  const target = expectedSetupComposition(room.seatCount, rolePresets.map(preset => preset.role), registry);
  const setupIssues = room.script && rolePresets.length === room.seatCount
    ? validateSetup({ script: toSetupScript(room.script), seats: rolePresets, setupChoices: setupChoices(room) }, { registry }).issues
    : [];
  // Candidates are evaluated against the prospective preset, including setup
  // modifiers such as Baron. A modifier remains selectable even when it means
  // other seats need to be changed afterwards.
  const presetCandidates = seatNumbers(room).map(seat => ({ seat, roles: (room.script?.roles ?? []).filter(role => {
    const character = registry.get(role);
    if (!character || !SETUP_TEAMS.includes(character.team as typeof SETUP_TEAMS[number])) return false;
    const other = rolePresets.filter(preset => preset.seat !== seat);
    if (other.some(preset => preset.role === role)) return false;
    const expected = expectedSetupComposition(room.seatCount, [...other.map(preset => preset.role), role], registry);
    return !expected || other.filter(preset => registry.get(preset.role)?.team === character.team).length < expected[character.team as keyof typeof expected];
  }) }));
  return {
    ...roomSetupView(room, registry),
    distribution: { current, target }, setupIssues, presetCandidates,
    rolePresets,
    pendingChoices: pendingChoices(room, registry),
  };
}

/**
 * 清理失效的准备期选择：未声明的键、以及已不在当前候选里的值。只删除、
 * 不替换 —— 说书人需要重新选择，而不是被悄悄换成一个相近答案。
 */
export function pruneRoleChoices(room: Room, registry: CharacterRegistry): void {
  const view = setupCandidateView(room, registry);
  room.rolePresets = room.rolePresets.map((preset) => {
    const requirements = requirementsOf(preset.role, registry);
    const choices: Record<string, RoleId> = {};
    for (const requirement of requirements) {
      const value = preset.choices?.[requirement.id];
      if (value !== undefined && evaluateRequirementCandidates(requirement, view).includes(value)) {
        choices[requirement.id] = value;
      }
    }
    return Object.keys(choices).length > 0
      ? { seat: preset.seat, role: preset.role, choices }
      : { seat: preset.seat, role: preset.role };
  });
}

/**
 * 按当前座位数抽取基础配比，并随机分给每个座位。
 *
 * 只从剧本里已注册的镇民/外来者/爪牙/恶魔中取角（旅行者与传奇不进开局座位），
 * 每个角色最多一次。方括号设置能力若会让最终配比失衡，由末尾的开局校验
 * 直接拒绝，而不是悄悄产出不可开局的预设。
 */
export function randomRolePresets(
  room: Room,
  registry: CharacterRegistry,
  random: RandomSource,
): RoomRolePreset[] {
  const script = room.script;
  if (!script) throw new RoomError('invalid-game-setup', 'select a script before distributing roles');
  if (room.seatCount < script.minPlayers || room.seatCount > script.maxPlayers) {
    throw new RoomError('invalid-player-count', `seat count ${room.seatCount} is outside the script range ${script.minPlayers}-${script.maxPlayers}`);
  }
  const composition = baseSetupComposition(room.seatCount);
  if (!composition) {
    throw new RoomError('invalid-player-count', `no base composition is defined for ${room.seatCount} players`);
  }

  const pools: Record<(typeof SETUP_TEAMS)[number], RoleId[]> = {
    townsfolk: [], outsider: [], minion: [], demon: [],
  };
  for (const role of script.roles) {
    const plugin = registry.get(role);
    if (!plugin) continue;
    const team = plugin.team;
    if (team === 'traveler' || team === 'fabled') continue;
    pools[team].push(role);
  }

  const picked: RoleId[] = [];
  for (const team of SETUP_TEAMS) {
    const candidates = random.shuffle(pools[team]);
    const required = composition[team];
    if (candidates.length < required) {
      throw new RoomError(
        'invalid-game-setup',
        `script lists ${candidates.length} registered ${team} role(s), but ${required} are required`,
      );
    }
    picked.push(...candidates.slice(0, required));
  }

  let lastIssues: readonly SetupIssue[] = [];
  for (let attempt = 0; attempt < RANDOM_SETUP_ATTEMPTS; attempt += 1) {
    const presets: DraftPreset[] = random.shuffle(picked)
      .map((role, index) => ({ seat: index + 1, role }));
    const choices = fillRandomChoices(presets, toSetupScript(script), registry, random);
    const validation = validateSetup({
      script: toSetupScript(script),
      seats: presets,
      setupChoices: choices,
    }, { registry });
    if (validation.ok) return presets;
    lastIssues = validation.issues;
  }
  throw new RoomError('invalid-game-setup', describeIssues(lastIssues));
}

/**
 * 按当前座位表为每个 requirement 随机选一个候选。候选为空时不填，
 * 交给开局校验报 `unsatisfiable-setup-requirement` 并触发下一次重试。
 */
function fillRandomChoices(
  presets: DraftPreset[],
  script: SetupScript,
  registry: CharacterRegistry,
  random: RandomSource,
): SetupChoices {
  const view: SetupCandidateView = {
    scriptRoles: script.roles,
    seats: presets.map(({ seat, role }) => ({ seat, role })),
    registry,
  };
  const choices = new Map<number, Readonly<Record<string, RoleId>>>();
  for (const preset of presets) {
    const picked: Record<string, RoleId> = {};
    for (const requirement of requirementsOf(preset.role, registry)) {
      const candidates = evaluateRequirementCandidates(requirement, view);
      if (candidates.length === 0) continue;
      picked[requirement.id] = random.pick(candidates);
    }
    if (Object.keys(picked).length > 0) {
      preset.choices = picked;
      choices.set(preset.seat, picked);
    }
  }
  return choices;
}

/**
 * 开局前的最后一道配置检查，按 UI 清单顺序给出可区分的错误码：
 * 未选剧本 / 人数越界 / 空座位 / 缺预设 / 比例不合法。
 */
export function startSeats(
  room: Room,
  registry: CharacterRegistry,
): { readonly script: RoomScript; readonly seats: SetupSeat[]; readonly setupChoices: SetupChoices } {
  const script = room.script;
  if (!script) throw new RoomError('invalid-game-setup', 'select a script before starting');
  if (room.seatCount < script.minPlayers || room.seatCount > script.maxPlayers) {
    throw new RoomError('invalid-player-count', `seat count ${room.seatCount} is outside the script range ${script.minPlayers}-${script.maxPlayers}`);
  }

  const seats = seatNumbers(room);
  const occupied = occupiedSeats(room);
  const empty = seats.filter((seat) => !occupied.has(seat));
  if (empty.length > 0) {
    throw new RoomError('unfilled-seats', `seats ${empty.join(', ')} are not occupied`);
  }

  const presets = presetMap(room);
  const unassigned = seats.filter((seat) => !presets.has(seat));
  if (unassigned.length > 0) {
    throw new RoomError('invalid-role-assignment', `seats ${unassigned.join(', ')} have no role preset`);
  }

  const assignment: SetupSeat[] = seats.map((seat) => ({ seat, role: presets.get(seat)! }));
  const choices = setupChoices(room);
  const validation = validateSetup({
    script: toSetupScript(script),
    seats: assignment,
    setupChoices: choices,
  }, { registry });
  if (!validation.ok) {
    throw new RoomError('invalid-game-setup', describeIssues(validation.issues));
  }
  return { script, seats: assignment, setupChoices: choices };
}
