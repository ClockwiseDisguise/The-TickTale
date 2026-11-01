import type {
  CharacterRegistry, RandomSource, RoleId, SetupIssue, SetupSeat, SetupScript,
} from '@ticktale/core';
import { baseSetupComposition, SETUP_TEAMS, validateSetup } from '@ticktale/core';
import { RoomError } from './errors.js';
import type {
  Room, RoomConfigurationView, RoomRolePreset, RoomScript, RoomSetupView, RoomStartReadiness,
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
  const assignmentValid = script !== null && seatCountInRange && allSeatsPreset
    && validateSetup({
      script: toSetupScript(script),
      seats: seats.map((seat) => ({ seat, role: presets.get(seat)! })),
    }, { registry }).ok;
  return {
    scriptSelected,
    seatCountInRange,
    allSeatsOccupied,
    allSeatsPreset,
    assignmentValid,
    canStart: scriptSelected && seatCountInRange && allSeatsOccupied && allSeatsPreset && assignmentValid,
  };
}

export function roomSetupView(room: Room, registry: CharacterRegistry): RoomSetupView {
  return {
    script: room.script ? { ...room.script, roles: [...room.script.roles] } : null,
    seatCount: room.seatCount,
    readiness: roomReadiness(room, registry),
  };
}

export function roomConfigurationView(room: Room, registry: CharacterRegistry): RoomConfigurationView {
  return {
    ...roomSetupView(room, registry),
    rolePresets: [...room.rolePresets]
      .sort((left, right) => left.seat - right.seat)
      .map((preset) => ({ ...preset })),
  };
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

  const presets = random.shuffle(picked).map((role, index) => ({ seat: index + 1, role }));
  const validation = validateSetup({
    script: toSetupScript(script),
    seats: presets,
  }, { registry });
  if (!validation.ok) {
    throw new RoomError('invalid-game-setup', describeIssues(validation.issues));
  }
  return presets;
}

/**
 * 开局前的最后一道配置检查，按 UI 清单顺序给出可区分的错误码：
 * 未选剧本 / 人数越界 / 空座位 / 缺预设 / 比例不合法。
 */
export function startSeats(
  room: Room,
  registry: CharacterRegistry,
): { readonly script: RoomScript; readonly seats: SetupSeat[] } {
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
  const validation = validateSetup({ script: toSetupScript(script), seats: assignment }, { registry });
  if (!validation.ok) {
    throw new RoomError('invalid-game-setup', describeIssues(validation.issues));
  }
  return { script, seats: assignment };
}
