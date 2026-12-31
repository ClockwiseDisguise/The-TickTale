import type {
  CharacterRegistry, RandomSource, RoleId, SetupCandidateView, SetupChoices, SetupIssue, SetupRequirement,
  SetupSeat, SetupScript, StartGameSeat,
} from '@ticktale/core';
import { canReserveMinion, setupRequirements, expectedSetupCompositionForSeats, feasibleSetupRoles, outsiderAdjustmentAlternatives, outsiderChoicesFromPresets, randomSetupPresets, scriptPlayerLimit, validateSetup } from '@ticktale/core';
import { copyAiSpeechConfig } from './ai-speech.js';
import { DEFAULT_TIMES } from './timing.js';
import { RoomError } from './errors.js';
import type {
  Room, RoomConfigurationView, RoomPendingChoice, RoomRolePreset, RoomRolePresetView, RoomScript,
  RoomSetupView, RoomStartReadiness,
} from './room.js';

const MAX_TEXT_LENGTH = 64;
const UNSAFE_TEXT = /[\p{Cc}\p{Cf}\p{Cs}\p{Zl}\p{Zp}]/u;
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
export function normalizeScript(input: RoomScript, registry: CharacterRegistry): RoomScript {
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
  const limit = minPlayers >= 5 && maxPlayers <= 15 ? scriptPlayerLimit(input, registry) : maxPlayers;
  if (limit === null) throw new RoomError('invalid-script', '当前剧本无法组成可开局的角色配置');
  return Object.freeze({ id, name, roles: Object.freeze(roles), minPlayers, maxPlayers: limit });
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
  const view = setupCandidateView(room, registry);
  return sortedPresets(room).flatMap((preset) => {
    const pending = setupRequirements(preset.role, view)
      .filter((requirement) => !requirement.optional && preset.choices?.[requirement.id] === undefined)
      .map((requirement) => ({
        seat: preset.seat,
        requirementId: requirement.id,
        prompt: requirement.prompt,
      }));
    if (preset.outsiderAdjustment === undefined && outsiderAdjustmentAlternatives(preset.role, registry, view, preset.choices)) {
      pending.push({ seat: preset.seat, requirementId: 'outsider-adjustment', prompt: '调整外来者数量' });
    }
    return pending;
  });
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
  if (room.storyteller.kind === 'ai') return {
    scriptSelected, seatCountInRange, allSeatsOccupied, allSeatsPreset: true, assignmentValid: true,
    canStart: scriptSelected && seatCountInRange && allSeatsOccupied,
  };
  const allSeatsPreset = seats.every((seat) => presets.has(seat));
  const complete = script !== null && seatCountInRange && allSeatsPreset;
  const assignment: SetupSeat[] = seats.map((seat) => ({ seat, role: presets.get(seat)! }));
  // 已选设置参与配比校验；尚未填写的必选项只阻止开局，不使座位表失效。
  const validation = complete && validateSetup({ fabled: room.table?.fabled,
    script: toSetupScript(script),
    seats: assignment,
    reservedMinion: room.reservedMinion,
    setupChoices: setupChoices(room),
    outsiderChoices: outsiderChoicesFromPresets(room.rolePresets),
  }, { registry });
  const assignmentValid = validation && validation.issues.every(issue => issue.code === 'setup-choice-required');
  const pending = pendingChoices(room, registry);
  const choicesSettled = validation && validation.ok && pending.length === 0;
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
    deliveryDelay: { ...room.deliveryDelay },
    aiSpeech: copyAiSpeechConfig(room.aiSpeech),
    script: room.script ? { ...room.script, roles: [...room.script.roles] } : null,
    seatCount: room.seatCount,
    readiness: roomReadiness(room, registry),
  };
}

export function roomConfigurationView(room: Room, registry: CharacterRegistry): RoomConfigurationView {
  const view = setupCandidateView(room, registry);
  const rolePresets: RoomRolePresetView[] = sortedPresets(room).map((preset) => {
    const options = outsiderAdjustmentAlternatives(preset.role, registry, view, preset.choices);
    return {
      seat: preset.seat,
      role: preset.role,
      ...(preset.choices ? { choices: { ...preset.choices } } : {}),
      ...(preset.outsiderAdjustment === undefined ? {} : { outsiderAdjustment: preset.outsiderAdjustment }),
      ...(options ? { outsiderAdjustmentOptions: [...options] } : {}),
      requirements: setupRequirements(preset.role, view).map((requirement) => {
        const value = preset.choices?.[requirement.id];
        return {
          id: requirement.id,
          ...(requirement.optional ? { optional: true as const } : {}),
          ...(requirement.kind === 'seat' ? { kind: 'seat' as const } : {}),
          prompt: requirement.prompt,
          candidates: evaluateRequirementCandidates(requirement, view),
          ...(value !== undefined ? { value } : {}),
        };
      }),
    };
  });
  const current = { townsfolk: 0, outsider: 0, minion: 0, demon: 0 };
  for (const preset of rolePresets) {
    const team = registry.get(preset.role)?.team;
    if (team && team in current) current[team as keyof typeof current]++;
  }
  const { reservedMinion } = room;
  const canReserveMarionette = reservedMinion === 'marionette'
    || !!room.script && canReserveMinion(room.script, room.seatCount, rolePresets, registry, 'marionette');
  const target = expectedSetupCompositionForSeats(room.seatCount, rolePresets, registry, room.script?.roles, reservedMinion, room.table?.fabled);
  const setupIssues = room.script && rolePresets.length === room.seatCount
    ? validateSetup({ fabled: room.table?.fabled, script: toSetupScript(room.script), seats: rolePresets, reservedMinion, setupChoices: setupChoices(room),
      outsiderChoices: outsiderChoicesFromPresets(rolePresets),
    }, { registry }).issues
    : [];
  const presetCandidates = seatNumbers(room).map(seat => ({ seat, roles: room.script
    ? [...feasibleSetupRoles(room.script, room.seatCount, registry, { seat, presets: rolePresets, reservedMinion, fabled: room.table?.fabled })] : [] }));
  return {
    ...roomSetupView(room, registry),
    confirmRoutineActions: room.confirmRoutineActions ?? true,
    ...(reservedMinion ? { reservedMinion } : {}),
    ...(canReserveMarionette ? { canReserveMarionette } : {}),
    distribution: { current, target }, setupIssues, presetCandidates,
    rolePresets,
    pendingChoices: pendingChoices(room, registry),
  };
}

/** Generates the complete server-owned setup for AI hosting. */
export function randomRolePresets(room: Room, registry: CharacterRegistry, random: RandomSource): RoomRolePreset[] {
  if (!room.script) throw new RoomError('invalid-game-setup', 'select a script before distributing roles');
  if (room.seatCount < room.script.minPlayers || room.seatCount > room.script.maxPlayers) {
    throw new RoomError('invalid-player-count', 'seat count is outside the script range');
  }
  const presets = randomSetupPresets(room.script, room.seatCount, registry, random, room.reservedMinion, room.table?.fabled);
  if (!presets) throw new RoomError('invalid-game-setup', '当前已实现角色无法组成此人数的有效配置');
  return presets;
}

/** 旧版赏金猎人在发牌时已指定阵营。只转换这个选择，避免首夜多出一道问题，导致后续决策错位。 */
function restoreEvilTownsfolk(room: Room, registry: CharacterRegistry): number | undefined {
  const index = room.rolePresets.findIndex(p => registry.get(p.role)?.setup?.rules?.includes('one-evil-townsfolk'));
  const owner = room.rolePresets[index];
  if (!owner?.choices?.evilTownsfolk) return;
  const { evilTownsfolk, ...choices } = owner.choices;
  const target = room.rolePresets.find(p => String(p.seat) === evilTownsfolk);
  const character = target && registry.get(target.role);
  if (!target || character?.team !== 'townsfolk' || character.setup?.rules?.includes('replace-good-with-self')
    || room.rolePresets.some(p => registry.get(p.role)?.setup?.deferredMinionSetup)) {
    throw new RoomError('invalid-game-setup', '存档中的邪恶镇民座位不符合原发牌规则');
  }
  // room 是开局事务的副本，保留存档原始步骤，以便回退和再次恢复。
  room.rolePresets[index] = { ...owner, choices };
  return target.seat;
}

/**
 * 开局前的最后一道配置检查，按 UI 清单顺序给出可区分的错误码：
 * 未选剧本 / 人数越界 / 空座位 / 缺预设 / 比例不合法。
 */
export function startSeats(
  room: Room,
  registry: CharacterRegistry,
  restoring = false,
): { readonly script: RoomScript; readonly seats: StartGameSeat[]; readonly setupChoices: SetupChoices; readonly outsiderChoices: ReadonlyMap<number, number> } {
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

  const evilSeat = restoring ? restoreEvilTownsfolk(room, registry) : undefined;
  const assignment: StartGameSeat[] = seats.map((seat) => ({
    seat, role: presets.get(seat)!, ...(seat === evilSeat && { alignment: 'evil' as const }),
  }));
  const choices = setupChoices(room);
  const outsiderChoices = outsiderChoicesFromPresets(room.rolePresets);
  const validation = validateSetup({ fabled: room.table?.fabled,
    script: toSetupScript(script),
    seats: assignment,
    reservedMinion: room.reservedMinion,
    setupChoices: choices,
    outsiderChoices,
  }, { registry });
  if (!validation.ok) {
    throw new RoomError('invalid-game-setup', describeIssues(validation.issues));
  }
  return { script, seats: assignment, setupChoices: choices, outsiderChoices };
}
