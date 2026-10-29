import type { Team } from '../domain/alignment.js';
import type { RoleId } from '../domain/role.js';
import type { CharacterPlugin } from '../plugin/character-plugin.js';
import type { CharacterRegistry } from '../plugin/plugin-registry.js';

/** 开局配比里的四个阵营；旅行者与传奇角色不占开局座位。 */
export const SETUP_TEAMS = ['townsfolk', 'outsider', 'minion', 'demon'] as const;

export type SetupTeam = (typeof SETUP_TEAMS)[number];

/** 一个开局里四个阵营各应有多少人。 */
export type SetupComposition = Readonly<Record<SetupTeam, number>>;

/**
 * 官方基础配比（DemandDesign/03 §4.2）。角色插件的设置调整在这个表上
 * 叠算，剧本不另存一份人数表。
 */
const BASE_COMPOSITION: Readonly<Record<number, SetupComposition>> = {
  5: { townsfolk: 3, outsider: 0, minion: 1, demon: 1 },
  6: { townsfolk: 3, outsider: 1, minion: 1, demon: 1 },
  7: { townsfolk: 5, outsider: 0, minion: 1, demon: 1 },
  8: { townsfolk: 5, outsider: 1, minion: 1, demon: 1 },
  9: { townsfolk: 5, outsider: 2, minion: 1, demon: 1 },
  10: { townsfolk: 7, outsider: 0, minion: 2, demon: 1 },
  11: { townsfolk: 7, outsider: 1, minion: 2, demon: 1 },
  12: { townsfolk: 7, outsider: 2, minion: 2, demon: 1 },
  13: { townsfolk: 9, outsider: 0, minion: 3, demon: 1 },
  14: { townsfolk: 9, outsider: 1, minion: 3, demon: 1 },
  15: { townsfolk: 9, outsider: 2, minion: 3, demon: 1 },
};

/** 基础配比；该人数没有基础行时返回 null（不参与设置调整）。 */
export function baseSetupComposition(playerCount: number): SetupComposition | null {
  return BASE_COMPOSITION[playerCount] ?? null;
}

/** 剧本在开局校验里需要提供的最小信息；随机分发归房间层。 */
export interface SetupScript {
  /** 剧本收录的角色 id。开局指派只能从中选，角色能力要求的额外角色除外。 */
  readonly roles: readonly RoleId[];
  readonly minPlayers: number;
  readonly maxPlayers: number;
}

/** 一个座位的角色指派，不带账号与阵营真相。 */
export interface SetupSeat {
  readonly seat: number;
  readonly role: RoleId;
}

export interface SetupRequest {
  readonly script: SetupScript;
  readonly seats: readonly SetupSeat[];
}

export interface SetupDeps {
  readonly registry: CharacterRegistry;
}

export type SetupIssueCode =
  | 'invalid-script'
  | 'invalid-seat'
  | 'duplicate-seat'
  | 'unknown-role'
  | 'role-not-in-script'
  | 'duplicate-role'
  | 'missing-extra-role'
  | 'player-count-out-of-range'
  | 'unsupported-player-count'
  | 'unsupported-role-team'
  | 'invalid-composition'
  | 'team-count-mismatch';

export interface SetupIssue {
  readonly code: SetupIssueCode;
  readonly message: string;
  readonly seat?: number;
  readonly role?: RoleId;
  readonly team?: Team;
  readonly requiredBy?: RoleId;
  readonly expected?: number;
  readonly actual?: number;
}

export interface SetupValidation {
  readonly ok: boolean;
  readonly issues: readonly SetupIssue[];
  /** 设置调整后的目标配比；人数不在基础表内时为 null。 */
  readonly expected: SetupComposition | null;
  /** 按座位实际指派统计出的配比。 */
  readonly actual: SetupComposition;
}

export class SetupError extends Error {
  readonly issues: readonly SetupIssue[];

  constructor(issues: readonly SetupIssue[]) {
    super(`invalid setup: ${issues.map((issue) => issue.message).join('; ')}`);
    this.name = 'SetupError';
    this.issues = [...issues];
  }
}

/**
 * 目标配比 = 基础表 + 在场角色的 `setup` 调整。
 *
 * `outsiderDelta` / `minionDelta` 从镇民里增减；`extraRoles` 里的每个角色
 * 按自己的阵营加一人、镇民减一人（额外角色仍然占一个座位）。重复调用
 * 设置调整只算一次：同一角色重复指派本来就是非法配置，由校验报出来。
 *
 * 只读注册表里已注册的角色；未注册的 id 跳过。人数不在基础表内时返回
 * null。结果可能为负（设置调整本身不合理），由调用方报 `invalid-composition`。
 */
export function expectedSetupComposition(
  playerCount: number,
  inPlayRoles: Iterable<RoleId>,
  registry: CharacterRegistry,
): SetupComposition | null {
  const base = baseSetupComposition(playerCount);
  if (!base) {
    return null;
  }

  const plugins = new Map<RoleId, CharacterPlugin>();
  const extraRoles = new Set<RoleId>();

  for (const role of inPlayRoles) {
    const plugin = registry.get(role);
    if (!plugin) {
      continue;
    }
    plugins.set(plugin.id, plugin);
    for (const extra of plugin.setup?.extraRoles ?? []) {
      if (registry.has(extra)) {
        extraRoles.add(extra);
      }
    }
  }

  const expected: Record<SetupTeam, number> = { ...base };

  for (const plugin of plugins.values()) {
    const outsiderDelta = plugin.setup?.outsiderDelta ?? 0;
    const minionDelta = plugin.setup?.minionDelta ?? 0;
    expected.outsider += outsiderDelta;
    expected.minion += minionDelta;
    expected.townsfolk -= outsiderDelta + minionDelta;
  }

  for (const extra of extraRoles) {
    const plugin = registry.get(extra);
    if (!plugin || !isSetupTeam(plugin.team)) {
      continue;
    }
    expected[plugin.team] += 1;
    expected.townsfolk -= 1;
  }

  return expected;
}

/**
 * 开局请求的一次性校验（Architecture.md §3「开局校验」）。
 *
 * 前端在提交开局时才把座位表、每座角色与剧本一起送来，房间层不逐项
 * 预校验，所以这里是唯一能把配置错误挡在开局之前的地方。只校验结构、
 * 角色来源与阵营配比：
 *
 * - 每个座位都有已注册的角色，同一角色不重复出场；
 * - 角色来自剧本，或来自在场角色 `setup.extraRoles` 要求的额外角色；
 * - 人数在剧本范围内且有基础配比；
 * - 实际阵营人数与「基础表 + 设置调整」一致。
 *
 * 刻意不校验 `Player.alignment` 与角色阵营是否一致：赏金猎人一类能力
 * 会在开局把镇民转为邪恶，阵营是独立的真相字段（`domain/player.ts`）。
 * 也不校验座位号连续 —— 座位表归房间层，core 只按送来的座位号校验。
 */
export function validateSetup(request: SetupRequest, deps: SetupDeps): SetupValidation {
  const issues: SetupIssue[] = [];
  const registry = deps.registry;

  const scriptRoles = new Set<RoleId>();
  if (request.script.roles.length === 0) {
    issues.push(issue('invalid-script', 'script must list at least one role'));
  }
  for (const role of request.script.roles) {
    if (!isRoleId(role)) {
      issues.push(
        issue(
          'invalid-script',
          `script role must be a non-empty role id, received ${JSON.stringify(role)}`,
        ),
      );
      continue;
    }
    if (scriptRoles.has(role)) {
      issues.push(
        issue('invalid-script', `script lists role ${JSON.stringify(role)} more than once`),
      );
      continue;
    }
    scriptRoles.add(role);
  }

  const { minPlayers, maxPlayers } = request.script;
  const validRange =
    Number.isSafeInteger(minPlayers) &&
    Number.isSafeInteger(maxPlayers) &&
    minPlayers >= 1 &&
    minPlayers <= maxPlayers;
  if (!validRange) {
    issues.push(
      issue(
        'invalid-script',
        'script player range must be positive integers with minPlayers <= maxPlayers',
      ),
    );
  }

  const occupiedSeats = new Set<number>();
  const firstSeatByRole = new Map<RoleId, number>();
  const assignedRoles = new Set<RoleId>();
  /** 按座位序的有效指派，用于实际阵营计数（重复角色按座位分别计数）。 */
  const assigned: CharacterPlugin[] = [];

  for (const entry of request.seats) {
    if (!Number.isSafeInteger(entry.seat) || entry.seat < 1) {
      issues.push(
        issue(
          'invalid-seat',
          `seat must be a positive integer, received ${JSON.stringify(entry.seat)}`,
        ),
      );
    } else if (occupiedSeats.has(entry.seat)) {
      issues.push(
        issue('duplicate-seat', `seat ${entry.seat} is listed more than once`, {
          seat: entry.seat,
        }),
      );
    } else {
      occupiedSeats.add(entry.seat);
    }

    if (!isRoleId(entry.role)) {
      issues.push(
        issue('unknown-role', 'seat role must be a non-empty role id', {
          seat: entry.seat,
        }),
      );
      continue;
    }

    const plugin = registry.get(entry.role);
    if (!plugin) {
      issues.push(
        issue('unknown-role', `role ${JSON.stringify(entry.role)} is not registered`, {
          seat: entry.seat,
          role: entry.role,
        }),
      );
      continue;
    }

    assigned.push(plugin);
    assignedRoles.add(plugin.id);

    const firstSeat = firstSeatByRole.get(plugin.id);
    if (firstSeat !== undefined) {
      issues.push(
        issue(
          'duplicate-role',
          `role ${JSON.stringify(plugin.id)} is assigned to seats ${firstSeat} and ${entry.seat}`,
          { seat: entry.seat, role: plugin.id },
        ),
      );
    } else {
      firstSeatByRole.set(plugin.id, entry.seat);
    }
  }

  // 额外角色由在场角色的能力点名，先收集再判断来源与是否真的在场。
  const requiredExtras = new Map<RoleId, RoleId>();
  for (const plugin of new Map(assigned.map((present) => [present.id, present])).values()) {
    for (const extra of plugin.setup?.extraRoles ?? []) {
      if (!registry.has(extra)) {
        issues.push(
          issue(
            'unknown-role',
            `role ${JSON.stringify(extra)} required by ${JSON.stringify(plugin.id)} is not registered`,
            { role: extra, requiredBy: plugin.id },
          ),
        );
        continue;
      }
      if (!requiredExtras.has(extra)) {
        requiredExtras.set(extra, plugin.id);
      }
    }
  }

  for (const entry of request.seats) {
    if (!isRoleId(entry.role) || !registry.has(entry.role)) {
      continue;
    }
    if (scriptRoles.has(entry.role) || requiredExtras.has(entry.role)) {
      continue;
    }
    issues.push(
      issue(
        'role-not-in-script',
        `role ${JSON.stringify(entry.role)} is not part of the selected script`,
        { seat: entry.seat, role: entry.role },
      ),
    );
  }

  for (const [extra, requiredBy] of requiredExtras) {
    if (assignedRoles.has(extra)) {
      continue;
    }
    issues.push(
      issue(
        'missing-extra-role',
        `role ${JSON.stringify(extra)} must be in play because ${JSON.stringify(requiredBy)} is in play`,
        { role: extra, requiredBy },
      ),
    );
  }

  const playerCount = request.seats.length;
  const withinRange = validRange && playerCount >= minPlayers && playerCount <= maxPlayers;
  if (validRange && !withinRange) {
    issues.push(
      issue(
        'player-count-out-of-range',
        `${playerCount} players is outside the script range ${minPlayers}-${maxPlayers}`,
      ),
    );
  }

  const expected = expectedSetupComposition(playerCount, assignedRoles, registry);
  if (!expected) {
    if (withinRange) {
      issues.push(
        issue('unsupported-player-count', `no base composition is defined for ${playerCount} players`),
      );
    }
  }

  const actual: Record<SetupTeam, number> = {
    townsfolk: 0,
    outsider: 0,
    minion: 0,
    demon: 0,
  };
  const unsupportedTeams = new Set<RoleId>();
  for (const plugin of assigned) {
    if (isSetupTeam(plugin.team)) {
      actual[plugin.team] += 1;
    } else if (!unsupportedTeams.has(plugin.id)) {
      unsupportedTeams.add(plugin.id);
      issues.push(
        issue(
          'unsupported-role-team',
          `role ${JSON.stringify(plugin.id)} belongs to team ${JSON.stringify(plugin.team)} and cannot sit in a setup seat`,
          { role: plugin.id, team: plugin.team },
        ),
      );
    }
  }

  if (expected && SETUP_TEAMS.every((team) => expected[team] >= 0)) {
    for (const team of SETUP_TEAMS) {
      if (actual[team] === expected[team]) {
        continue;
      }
      issues.push(
        issue(
          'team-count-mismatch',
          `${team} count is ${actual[team]}, expected ${expected[team]}`,
          { team, expected: expected[team], actual: actual[team] },
        ),
      );
    }
  } else if (expected) {
    const negative = SETUP_TEAMS.filter((team) => expected[team] < 0);
    issues.push(
      issue(
        'invalid-composition',
        `setup modifiers produce a negative ${negative.join(', ')} count`,
      ),
    );
  }

  return { ok: issues.length === 0, issues, expected, actual };
}

/** 校验失败时抛 `SetupError`，供 `GameEngine.start()` 一类入口直接使用。 */
export function assertValidSetup(
  request: SetupRequest,
  deps: SetupDeps,
): SetupValidation {
  const validation = validateSetup(request, deps);
  if (!validation.ok) {
    throw new SetupError(validation.issues);
  }
  return validation;
}

function issue(
  code: SetupIssueCode,
  message: string,
  details: Omit<SetupIssue, 'code' | 'message'> = {},
): SetupIssue {
  return { code, message, ...details };
}

function isRoleId(value: unknown): value is RoleId {
  return typeof value === 'string' && value.length > 0 && value === value.trim();
}

function isSetupTeam(team: Team): team is SetupTeam {
  return (SETUP_TEAMS as readonly Team[]).includes(team);
}
